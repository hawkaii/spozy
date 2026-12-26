import { afterEach, beforeEach, expect, test } from "bun:test"
import { entity, fakeSoloist, queueOf, settle, setup, until } from "./fakes"

let soloist: ReturnType<typeof fakeSoloist>
let ctx: ReturnType<typeof setup>

beforeEach(async () => {
  soloist = fakeSoloist()
  ctx = setup({ endpoints: () => [soloist.endpoint], addTimeoutMs: 1000 })
  ctx.player.start()
  await until(() => soloist.received.length === 2)
})
afterEach(async () => {
  ctx.player.stop()
  await soloist.stop()
})

const state = () => ctx.player.state

/** Emit, then an unused marker event to know it has been handled. */
let marker = 0
async function emit(...events: Record<string, unknown>[]) {
  for (const event of events) soloist.emit(event)
  const name = `device ${++marker}`
  soloist.emit({ type: "device_changed", device_name: name })
  await until(() => state().deviceName() === name)
}

async function sent(action: () => void, count: number) {
  soloist.received.length = 0
  action()
  await until(() => soloist.received.length >= count)
  await settle()
  return soloist.received.map(({ type, ...rest }) => rest)
}

const snapshot = () => ({
  type: "playback_state",
  status: "playing",
  audio_quality: { tier: "lossless", source_bit_depth: 24 },
  item: entity("a", {
    creators: [{ entity: { uri: "spotify:artist:x", decorations: { identity: { name: "Ada" } } } }],
    parent: { entity: { uri: "spotify:album:y", decorations: { identity: { name: "Album" } } } },
    visual_identity: { cover: [{ url: "s", size: "small" }, { url: "l", size: "large" }] },
  }),
  context: { uri: "spotify:album:y", entity_type: "album", decorations: { identity: { name: "Album" } } },
  position: { position_ms: 1000, timestamp_ms: ctx.clock.now(), speed: 1 },
  volume: 40,
  options: { shuffle: true, repeat: "context" },
})

test("reads a full snapshot", async () => {
  await emit({ type: "auth_state", logged_in: true, device_name: "spozy" }, snapshot())
  expect(state().loggedIn()).toBe(true)
  expect(state().track()).toEqual({
    kind: "track",
    uri: "spotify:track:a",
    name: "Song a",
    subtitle: "Ada",
    album: "Album",
    albumUri: "spotify:album:y",
    artistUri: "spotify:artist:x",
    artists: [{ name: "Ada", uri: "spotify:artist:x" }],
    durationMs: 200_000,
    coverUrl: "l",
  })
  expect(state().context()?.kind).toBe("album")
  expect([state().status(), state().volume(), state().shuffle(), state().repeat()]).toEqual([
    "playing",
    40,
    true,
    "context",
  ])
  expect(state().quality()).toBe("lossless 24-bit")
})

test("merges partial events", async () => {
  await emit(snapshot())
  await emit(
    { type: "volume_changed", volume: 70 },
    { type: "options_changed", options: { repeat: "track" } },
    { type: "playback_changed", status: "paused" },
    { type: "track_changed", item: { uri: "spotify:track:a" } },
  )
  expect(state().volume()).toBe(70)
  expect(state().shuffle()).toBe(true)
  expect(state().repeat()).toBe("track")
  expect(state().status()).toBe("paused")
  expect(state().track()?.subtitle).toBe("Ada")
  expect(state().quality()).toBe("lossless 24-bit")

  await emit({ type: "track_changed", item: entity("b") }, { type: "context_changed", context: null })
  expect(state().track()?.name).toBe("Song b")
  expect(state().quality()).toBeUndefined()
  expect(state().context()).toBeUndefined()
  expect(state().positionMs()).toBe(0)
})

test("interpolates and clamps the position, and freezes it on pause", async () => {
  await emit(snapshot())
  const now = ctx.clock.now()
  expect(state().positionMs(now + 500)).toBe(1500)
  expect(state().positionMs(now + 10_000_000)).toBe(200_000)
  await emit({ type: "position_sync", position: { position_ms: 5000, timestamp_ms: now, speed: 2 } })
  expect(state().positionMs(now + 1000)).toBe(7000)
  await emit({ type: "playback_changed", status: "paused" })
  expect(state().positionMs(now + 9000)).toBe(5000)
})

test("tracks errors and clears them on success", async () => {
  await emit({ type: "error", message: "nope" })
  expect(state().lastError()).toBe("nope")
  await emit({ type: "command_result", command: "pause" })
  expect(state().lastError()).toBeUndefined()
})

test("refreshes after login and empties the session on logout", async () => {
  await emit({ type: "auth_state", logged_in: false }, snapshot())
  soloist.received.length = 0
  await emit({ type: "auth_state", logged_in: true })
  await until(() => soloist.names().join() === "get_state,get_queue")
  await emit({ type: "auth_state", logged_in: false })
  expect(state().track()).toBeUndefined()
})

test("requests the full queue after a cut-off broadcast without looping", async () => {
  // Answer the connect-time request first.
  await emit({ type: "queue_changed", previous: [], upcoming: queueOf(3) })
  soloist.received.length = 0
  // The reply is exactly 10 long, which looks just like another broadcast.
  soloist.on((c) => {
    if (c.command === "get_queue") soloist.emit({ type: "queue_changed", previous: [], upcoming: queueOf(10) })
  })
  await emit({ type: "queue_changed", previous: [], upcoming: queueOf(10) })
  await Bun.sleep(50)
  expect(soloist.names()).toEqual(["get_queue"])

  soloist.on((c) => {
    if (c.command === "get_queue") soloist.emit({ type: "queue_changed", previous: [], upcoming: queueOf(25) })
  })
  soloist.emit({ type: "queue_changed", previous: [], upcoming: queueOf(10) })
  await until(() => state().upcoming().length === 25)
  await Bun.sleep(50)
  expect(soloist.names()).toEqual(["get_queue", "get_queue"])
})

test("does not re-request a short queue, and names bare entries", async () => {
  await emit({ type: "queue_changed", previous: [], upcoming: [] }, snapshot())
  soloist.received.length = 0
  await emit({
    type: "queue_changed",
    previous: [{ uid: "spotify:track:a", source: "queue", item: { uri: "spotify:track:a" } }],
    upcoming: [{ uid: "spotify:track:zz", source: "autoplay" }, { uid: "junk" }],
  })
  expect(state().previous()[0]?.media.name).toBe("Song a")
  expect(state().previous()[0]?.source).toBe("queue")
  expect(state().upcoming()).toEqual([
    {
      uid: "spotify:track:zz",
      source: "autoplay",
      media: { kind: "track", uri: "spotify:track:zz", name: "Unknown track", subtitle: "" },
    },
  ])
  expect(soloist.received).toHaveLength(0)
})

test("sends repeat commands in order", async () => {
  const pair = (track: boolean, context: boolean) => [
    { command: "set_repeat_track", enabled: track },
    { command: "set_repeat_context", enabled: context },
  ]
  expect(await sent(() => ctx.player.setRepeat("off"), 2)).toEqual(pair(false, false))
  expect(await sent(() => ctx.player.setRepeat("context"), 2)).toEqual(pair(false, true))
  expect(await sent(() => ctx.player.setRepeat("track"), 2)).toEqual(pair(true, false).reverse())
})

test("sends transport commands", async () => {
  await emit(snapshot())
  const p = ctx.player
  const commands = await sent(() => {
    p.toggle()
    p.play()
    p.play("spotify:album:y")
    p.next()
    p.prev()
    p.setShuffle(false)
    p.seekBy(5000)
    p.seekBy(5000)
    p.seekTo(-1)
    p.setVolume(140)
  }, 10)
  expect(commands).toEqual([
    { command: "pause" },
    { command: "play" },
    { command: "play", uri: "spotify:album:y" },
    { command: "skip_next" },
    { command: "skip_prev" },
    { command: "set_shuffle", enabled: false },
    { command: "seek", position_ms: 6000 },
    { command: "seek", position_ms: 11_000 },
    { command: "seek", position_ms: 0 },
    { command: "set_volume", volume: 100 },
  ])
  expect(state().volume()).toBe(100)
})

test("adds to the queue one at a time", async () => {
  soloist.received.length = 0
  const first = ctx.player.addToQueue("spotify:track:a")
  const second = ctx.player.addToQueue("spotify:track:b")
  await until(() => soloist.received.length === 1)
  await settle()
  expect(soloist.received).toHaveLength(1)
  soloist.emit({ type: "command_result", command: "add_to_queue" })
  expect(await first).toBe(true)
  await until(() => soloist.received.length === 2)
  soloist.emit({ type: "error", message: "rejected" })
  expect(await second).toBe(false)
  expect(await ctx.player.addToQueue("spotify:album:y")).toBe(false)
})

test("times out an add and ignores its late reply", async () => {
  soloist.received.length = 0
  const first = ctx.player.addToQueue("spotify:track:a")
  const second = ctx.player.addToQueue("spotify:track:b")
  await ctx.advance(1000)
  expect(await first).toBe(false)
  await emit({ type: "command_result", command: "add_to_queue" })
  await until(() => soloist.received.length === 2)
  await ctx.advance(1000)
  expect(await second).toBe(false)
})

test("a dropped connection fails pending adds", async () => {
  const pending = ctx.player.addToQueue("spotify:track:a")
  await soloist.stop()
  expect(await pending).toBe(false)
})

test("tracks whether Soloist is the active device", async () => {
  await emit({ type: "device_changed", is_active: false })
  expect(state().active()).toBe(false)
  await emit({ type: "auth_state", logged_in: true, is_active: true, device_name: "spozy" })
  expect(state().active()).toBe(true)
  await emit({ type: "device_changed", is_active: false })
  expect(state().active()).toBe(false)
  await emit({ ...snapshot(), is_active: true })
  expect(state().active()).toBe(true)
  await emit({ type: "auth_state", logged_in: false })
  expect(state().active()).toBe(false)
})

test("activate sends the command", async () => {
  expect(await sent(() => ctx.player.activate(), 1)).toEqual([{ command: "activate" }])
})

/**
 * spozy — a terminal music player for Spotify Soloist.
 *
 * Prototype: connects to a running Soloist daemon, renders now-playing
 * and playback controls with @zaly/tui.
 */
import { createRenderer, signal } from "@zaly/tui"
import { box } from "@zaly/tui/widgets/box"
import { text } from "@zaly/tui/widgets/text"
import { progress } from "@zaly/tui/widgets/progress"
import { discoverEndpoint, wsUrl, SoloistClient, type SoloistEvent } from "./soloist"

type Entity = {
  uri?: string
  entity_type?: string
  decorations?: {
    identity?: { name?: string }
    creators?: { entity?: { decorations?: { identity?: { name?: string } } } }[]
    parent?: { entity?: { decorations?: { identity?: { name?: string } } } }
    playback?: { duration_ms?: number }
  }
}

type PlaybackState = {
  status?: "idle" | "playing" | "paused" | "buffering"
  item?: Entity
  context?: Entity
  position?: { position_ms: number; timestamp_ms: number; speed: number }
  volume?: number
  is_active?: boolean
  options?: { shuffle?: boolean; repeat?: string }
}

function fmtTime(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) ms = 0
  const total = Math.floor(ms / 1000)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`
}

function trackName(item?: Entity): string {
  return item?.decorations?.identity?.name ?? "Nothing playing"
}

function trackArtist(item?: Entity): string {
  return (item?.decorations?.creators ?? [])
    .map((c) => c.entity?.decorations?.identity?.name)
    .filter((n): n is string => Boolean(n))
    .join(", ")
}

function trackAlbum(item?: Entity): string {
  return item?.decorations?.parent?.entity?.decorations?.identity?.name ?? ""
}

// -- state -----------------------------------------------------------------

const playback = signal<PlaybackState>({})
const nowTitle = signal<string>("Nothing playing")
const nowArtist = signal<string>("")
const nowAlbum = signal<string>("")
const fraction = signal<number>(0)
const durationMs = signal<number>(0)
const timeLabel = signal<string>("0:00 / 0:00")
const statusLine = signal<string>("connecting to soloist…")

const client = new SoloistClient()

function updateTrack(state: PlaybackState): void {
  nowTitle.set(trackName(state.item))
  nowArtist.set(trackArtist(state.item))
  nowAlbum.set(trackAlbum(state.item))
  durationMs.set(state.item?.decorations?.playback?.duration_ms ?? 0)
}

function applyEvent(event: SoloistEvent): void {
  switch (event.type) {
    case "auth_state":
      statusLine.set(
        event.logged_in
          ? `${event.device_name ?? "soloist"} · active: ${event.is_active ? "yes" : "no"}`
          : "not logged in — pair with Spotify Connect",
      )
      break
    case "playback_state": {
      const state = event as unknown as PlaybackState
      playback.set(state)
      updateTrack(state)
      break
    }
    case "track_changed": {
      const next = { ...playback.get(), item: event.item as Entity | undefined }
      playback.set(next)
      updateTrack(next)
      break
    }
    case "playback_changed":
      playback.set({ ...playback.get(), status: event.status as PlaybackState["status"] })
      break
    case "position_sync": {
      const pos = event.position as PlaybackState["position"] | undefined
      if (pos) playback.set({ ...playback.get(), position: pos })
      break
    }
    case "volume_changed":
      playback.set({ ...playback.get(), volume: event.volume as number })
      break
    case "options_changed":
      playback.set({ ...playback.get(), options: event.options as PlaybackState["options"] })
      break
    case "error":
      statusLine.set(`error: ${String(event.message ?? "unknown")}`)
      break
  }
}

async function main(): Promise<void> {
  const renderer = await createRenderer()
  client.on(applyEvent)

  renderer.ui.add(
    () =>
      box(
      { border: "rounded", padding: [0, 1], flexDirection: "column" },
      box(
        { flexDirection: "row", gap: 1 },
        text(() => `▶ ${nowTitle.get()}`),
        text(() => (nowArtist.get() ? `· ${nowArtist.get()}` : "")),
        text(() => (nowAlbum.get() ? `· ${nowAlbum.get()}` : "")),
      ),
      progress({ value: fraction.get, label: () => timeLabel.get(), width: "fill" }),
      text(
        () =>
          `⏮ ⏯ ⏭  vol ${playback.get().volume ?? 0}%  ` +
          `shuffle ${playback.get().options?.shuffle ? "on" : "off"}  ` +
          `repeat ${playback.get().options?.repeat ?? "off"}  ${statusLine.get()}`,
      ),
    ),
  )

  renderer.start()

  // Interpolate position from position_sync and update the bar.
  setInterval(() => {
    const state = playback.get()
    const pos = state.position
    const dur = durationMs.get()
    if (!pos || dur <= 0) {
      fraction.set(0)
      timeLabel.set("0:00 / 0:00")
      return
    }
    const current = Math.max(0, Math.min(dur, pos.position_ms + (Date.now() - pos.timestamp_ms) * pos.speed))
    fraction.set(current / dur)
    timeLabel.set(`${fmtTime(current)} / ${fmtTime(dur)}`)
  }, 250)

  renderer.bind({
    id: "spozy.toggle",
    keys: "space",
    fn: () => client.send(playback.get().status === "playing" ? "pause" : "play"),
  })
  renderer.bind({ id: "spozy.next", keys: "n", fn: () => client.send("skip_next") })
  renderer.bind({ id: "spozy.prev", keys: "p", fn: () => client.send("skip_prev") })

  const endpoint = discoverEndpoint()
  if (!endpoint) {
    statusLine.set("soloist ws not found — start it with --ws 127.0.0.1:9090")
    return
  }
  try {
    await client.connect(wsUrl(endpoint))
    statusLine.set(`connected to ${wsUrl(endpoint)}`)
    client.send("get_state")
  } catch {
    statusLine.set(`failed to connect to ${wsUrl(endpoint)}`)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})

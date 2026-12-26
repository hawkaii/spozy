/** Choosing a song from a list must play that song, whatever shuffle and Spotify do. */
import { expect, test } from "bun:test"
import { createMediaActions } from "../../src/views/media"
import { fakeApi, fakePlayer, tracks } from "./helpers"

function setup(shuffle: boolean, fail = false) {
  const player = fakePlayer()
  const log: string[] = []
  player.s.shuffle.set(shuffle)
  player.player.setShuffle = (on) => {
    log.push(`shuffle ${on}`)
    setTimeout(() => player.s.shuffle.set(on), 10)
  }
  const list = tracks(1, 5)
  const api = {
    ...fakeApi().api,
    playTracks: async ({ startUri }: { startUri?: string }) => {
      log.push(`play ${startUri} shuffled=${player.s.shuffle.get()}`)
      if (fail) throw new Error("no")
      setTimeout(() => player.s.track.set(list.find((t) => t.uri === startUri)), 30)
    },
  }
  const media = createMediaActions({ player: player.player, api, open() {}, toast() {} })
  return { log, list, media, player }
}

test("starts at the chosen song with shuffle on, then shuffles the rest", async () => {
  const { log, list, media, player } = setup(true)
  await media.playMedia(list[2]!, { tracks: list })
  expect(player.s.track.get()?.uri).toBe(list[2]!.uri)
  expect(log).toEqual(["shuffle false", `play ${list[2]!.uri} shuffled=false`, "shuffle true"])
})

test("leaves shuffle alone when it is off", async () => {
  const { log, list, media } = setup(false)
  await media.playMedia(list[0]!, { tracks: list })
  expect(log).toEqual([`play ${list[0]!.uri} shuffled=false`])
})

test("two quick choices play the last one and restore shuffle once", async () => {
  const { log, list, media, player } = setup(true)
  await Promise.all([media.playMedia(list[1]!, { tracks: list }), media.playMedia(list[3]!, { tracks: list })])
  await Bun.sleep(40)
  expect(player.s.track.get()?.uri).toBe(list[3]!.uri)
  expect(log.filter((l) => l === "shuffle true")).toHaveLength(1)
  expect(log.at(-1)).toBe("shuffle true")
  expect(player.s.shuffle.get()).toBe(true)
})

test("a failure still turns shuffle back on", async () => {
  const { log, list, media } = setup(true, true)
  await media.playMedia(list[1]!, { tracks: list })
  expect(log.at(-1)).toBe("shuffle true")
})

const gateway = () => Object.assign(new Error("Spotify 502: Bad gateway"), { kind: "other", status: 502 })

/** Each entry is one play request: does it fail, and does the music start? */
function flaky(replies: { fails: boolean; starts: boolean }[]) {
  const player = fakePlayer()
  const toasts: string[] = []
  const list = tracks(1, 5)
  let sent = 0
  const api = {
    ...fakeApi().api,
    playTracks: async ({ startUri }: { startUri?: string }) => {
      const reply = replies[sent++]!
      if (reply.starts) setTimeout(() => player.s.track.set(list.find((t) => t.uri === startUri)), 30)
      if (reply.fails) throw gateway()
    },
  }
  const media = createMediaActions({ player: player.player, api, open() {}, toast: (m) => void toasts.push(m) })
  const alone = () => player.calls.filter((c) => c.startsWith("play "))
  return { player, toasts, list, media, alone, sent: () => sent }
}

test("a 502 is ignored when the song starts anyway", async () => {
  const f = flaky([{ fails: true, starts: true }])
  await f.media.playMedia(f.list[1]!, { tracks: f.list })
  expect(f.toasts).toEqual(["Playing “Song 2”"])
  expect([f.sent(), f.alone()]).toEqual([1, []])
})

test("a 502 without music is tried once more", async () => {
  const f = flaky([{ fails: true, starts: false }, { fails: false, starts: true }])
  await f.media.playMedia(f.list[1]!, { tracks: f.list })
  expect(f.toasts).toEqual(["Playing “Song 2”"])
  expect([f.sent(), f.alone()]).toEqual([2, []])
})

test("after two 502s the song plays by itself, and says so", async () => {
  const f = flaky([{ fails: true, starts: false }, { fails: true, starts: false }])
  await f.media.playMedia(f.list[1]!, { tracks: f.list })
  expect(f.sent()).toBe(2)
  expect(f.alone()).toEqual([`play ${f.list[1]!.uri}`])
  expect(f.toasts[0]).toBe("Playing “Song 2” and similar songs. Spotify could not start your list")
})

test("a failing earlier choice never replaces a newer one", async () => {
  const f = flaky([{ fails: true, starts: false }, { fails: false, starts: true }])
  const first = f.media.playMedia(f.list[1]!, { tracks: f.list })
  await Bun.sleep(100)
  await f.media.playMedia(f.list[3]!, { tracks: f.list })
  await first
  await Bun.sleep(50)
  expect(f.player.s.track.get()?.uri).toBe(f.list[3]!.uri)
  expect(f.toasts).toEqual(["Playing “Song 4”"])
  expect([f.sent(), f.alone()]).toEqual([2, []])
})

test("an idle player is woken before the list is sent", async () => {
  const f = flaky([{ fails: false, starts: true }])
  f.player.s.active.set(false)
  f.player.player.activate = () => (f.player.calls.push("activate"), setTimeout(() => f.player.s.active.set(true), 40), undefined)
  const sending = f.media.playMedia(f.list[1]!, { tracks: f.list })
  await Bun.sleep(10)
  expect([f.player.calls, f.sent()]).toEqual([["activate"], 0])
  await sending
  expect([f.sent(), f.alone()]).toEqual([1, []])
})

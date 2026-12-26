/** Loading, empty and error states, redraws, covers, themes and quitting. */
import { expect, test } from "bun:test"
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import sharp from "sharp"
import { mount, track, tracks } from "./helpers"

const failure = (kind: string) => () => Promise.reject(Object.assign(new Error("boom"), { kind }))

test("a logged-out list says how to log in and retries on enter", async () => {
  const m = await mount({ before: ({ api }) => api.override.set("likedSongs", failure("login")) })
  await m.press(" ", "2")
  expect(m.text()).toContain("Not logged in to Spotify")
  expect(m.text()).toContain("bun run login")
  m.api.override.delete("likedSongs")
  await m.press("enter")
  expect(m.text()).toContain("Song 1")
  m.stop()
})

test("an empty playlist says what to do", async () => {
  const m = await mount({ data: { tracks: { "spotify:playlist:p1": [] } } })
  await m.press(" ", "4")
  expect(m.text()).toContain("This playlist is empty")
  m.stop()
})

test("a failed next page keeps what is there", async () => {
  const m = await mount({ data: { liked: tracks(1, 80), size: 50 } })
  await m.press(" ", "2")
  m.api.override.set("likedSongs", failure("network"))
  await m.press("G")
  expect(m.text()).toContain("Could not reach Spotify")
  expect(m.text()).toContain("Song 50")
  m.stop()
})

test.each([
  [{ status: "starting" }, "Starting Soloist…"],
  [{ status: "reconnecting", attempt: 3 }, "Reconnecting to Soloist…"],
  [{ status: "unavailable", reason: "no Soloist binary found" }, "no Soloist binary found"],
] as const)("connection %o", async (connection, words) => {
  const m = await mount({ before: ({ player }) => player.s.connection.set(connection) })
  expect(m.text()).toContain(words)
  await m.press("p")
  expect(m.popups.toasts.at(-1)).toContain("not connected")
  expect(m.player.calls).not.toContain("toggle")
  m.stop()
})

test("not paired, and nothing playing", async () => {
  const m = await mount({ before: ({ player }) => player.s.loggedIn.set(false) })
  expect(m.text()).toContain("Not paired yet")
  m.player.s.loggedIn.set(true)
  await m.settle()
  expect(m.text()).toContain("Nothing playing")
  m.stop()
})

test("nothing redraws while paused, and the clock moves while playing", async () => {
  const m = await mount({
    settings: { motion: { level: "full" } },
    before: ({ player }) => {
      player.s.track.set(track(1))
      player.s.status.set("paused")
    },
  })
  // The cover's opening shimmer comes first.
  await m.settle(400)
  const before = m.writes()
  await m.settle(2200)
  expect(m.writes()).toBe(before)
  m.player.at(0)
  m.player.s.status.set("playing")
  await m.settle(1200)
  expect(m.text()).toContain("0:01")
  expect(m.writes() - before).toBeLessThan(20)
  m.stop()
})

async function swatch(name: string, colour: string): Promise<string> {
  const path = join(process.env.XDG_CACHE_HOME!, `${name}.png`)
  mkdirSync(process.env.XDG_CACHE_HOME!, { recursive: true })
  await sharp({ create: { width: 32, height: 32, channels: 3, background: colour } }).png().toFile(path)
  return path
}

test("album-art colours follow the song, and a slow earlier cover never wins", async () => {
  const slow = new Map<string, (path: string) => void>()
  const m = await mount({
    settings: { theme: "album-art" },
    deps: { cacheCover: (url) => new Promise((resolve) => slow.set(url!, resolve)) },
  })
  const [red, blue] = await Promise.all([swatch("red", "#d02020"), swatch("blue", "#2040d0")])
  const primary = () => m.ctx.renderer.theme.primary as string
  const plain = primary()
  m.player.s.track.set(track(1, { coverUrl: "one" }))
  await m.settle()
  m.player.s.track.set(track(2, { coverUrl: "two" }))
  await m.settle()
  slow.get("two")!(blue)
  await m.settle(400)
  const shown = primary()
  expect(shown).not.toBe(plain)
  slow.get("one")!(red)
  await m.settle(400)
  expect(primary()).toBe(shown)

  // With motion on, the next song's accent glides rather than jumps.
  m.settings.preview({ motion: { level: "full" } })
  m.player.s.track.set(track(3, { coverUrl: "three" }))
  await m.settle()
  const seen = new Set<string>()
  slow.get("three")!(red)
  for (let i = 0; i < 40; i++) {
    await Bun.sleep(16)
    seen.add(primary())
  }
  expect(seen.size).toBeGreaterThan(3)
  m.stop()
})

test("lyrics follow the song", async () => {
  const synced = Array.from({ length: 60 }, (_, i) => ({ atMs: i * 1000, text: `line ${i}` }))
  const m = await mount({
    deps: { getLyrics: async () => ({ synced }) },
    before: ({ player, }) => player.s.track.set(track(1)),
  })
  m.player.at(30_000)
  await m.press(" ", "y")
  expect(m.text()).toContain("line 30")
  expect(m.text()).not.toContain("line 2 ")
  await m.press(" ", "y")
  expect(m.ctx.view().type).toBe("home")
  m.stop()
})

test("themes resolve from settings, and a preview is undone", async () => {
  const m = await mount()
  const before = m.ctx.renderer.theme
  m.settings.preview({ theme: "catppuccin-latte" })
  await m.settle(100)
  expect(m.ctx.renderer.theme.bg).not.toBe(before.bg)
  m.settings.preview({ background: "transparent" })
  await m.settle(100)
  expect(m.ctx.renderer.transparent).toBe(true)
  m.settings.cancelPreview()
  await m.settle(100)
  expect(m.ctx.renderer.theme.bg).toBe(before.bg)
  expect(m.ctx.renderer.transparent).toBe(false)
  m.stop()
})

test("quit restores the terminal and leaves Soloist alone", async () => {
  let ended = false
  const m = await mount({ deps: { onQuit: () => (ended = true) } })
  await m.press("q")
  await m.app.done
  expect(ended).toBe(true)
  expect(m.ctx.renderer.running).toBe(false)
  expect(m.player.calls.at(-1)).toBe("stop")
})

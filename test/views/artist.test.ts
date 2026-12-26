/** The artist page, and the keys that lead to it. */
import { expect, test } from "bun:test"
import type { Media } from "../../src/contracts"
import { mount } from "./helpers"

const band: Media = { kind: "artist", uri: "spotify:artist:x", name: "Band", subtitle: "artist", coverUrl: "photo" }

test.each([[160, 45], [80, 24], [50, 16]])("%ix%i: sections, years and counts", async (cols, rows) => {
  const m = await mount({ cols, rows })
  m.ctx.open({ type: "artist", media: band })
  await m.settle()
  const text = m.text()
  for (const part of ["Songs", "Song 301", "Albums", "First Record", "2019", "1 album · 1 single"]) expect(text).toContain(part)
  if (rows > 30) for (const part of ["P play artist", "Singles and EPs", "Loose Single", "2021"]) expect(text).toContain(part)
  expect(m.widest()).toBeLessThanOrEqual(cols)
  m.stop()
})

test("enter plays a song with the others after it, opens an album, and P plays the artist", async () => {
  const m = await mount()
  m.ctx.open({ type: "artist", media: band })
  await m.settle()
  await m.press("enter")
  expect(m.api.calls.at(-1)).toBe("playTracks spotify:track:301 2")
  await m.press("P")
  expect(m.api.calls.at(-1)).toBe("playContext spotify:artist:x spozy")
  await m.press("j", "j", "enter")
  expect(m.ctx.view()).toMatchObject({ type: "album" })
  // An album goes straight to Soloist.
  await m.press("P")
  expect(m.player.calls.at(-1)).toBe("play spotify:album:a1")
  m.stop()
})

test("o opens options for the highlighted song, space o for the playing one", async () => {
  const m = await mount()
  await m.press(" ", "2", "j", "o")
  expect(m.popups.opened.at(-1)).toBe("options Song 2")
  await m.press(" ", "o")
  expect(m.popups.toasts.at(-1)).toBe("Nothing is playing")
  m.player.s.track.set({ ...band, kind: "track", name: "Now" })
  await m.press(" ", "o")
  expect(m.popups.opened.at(-1)).toBe("options Now")
  m.stop()
})

test("the photo loads only while the page is open", async () => {
  const asked: (string | undefined)[] = []
  const n = await mount({ deps: { cacheCover: async (url) => (asked.push(url), undefined) } })
  n.api.override.set("artist", async () => ({ media: band, songs: [], albums: [] }))
  await n.settle(200)
  expect(asked).not.toContain("photo")
  n.ctx.open({ type: "artist", media: band })
  await n.settle(250)
  expect(asked).toContain("photo")
  expect(n.text()).toContain("No music found")
  n.stop()
})

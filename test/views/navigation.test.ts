/** Moving around, marks, paging and replies that arrive late. */
import { expect, test } from "bun:test"
import { hold, mount, playlist, track, tracks } from "./helpers"

const big = { data: { tracks: { "spotify:playlist:p1": tracks(1, 5000) }, size: 50 } }

test("open a playlist, go back, and the cursor is where it was", async () => {
  const m = await mount()
  await m.press(" ", "h", "j", "enter")
  expect(m.text()).toContain("─ Road Trip")
  expect(m.text()).toContain("Song 100")
  expect(m.text()).toContain("Alice · 5 songs")
  expect(m.ctx.focus()).toBe("main")
  await m.press("j", "j")
  expect(m.text()).toContain("3/5")
  await m.press(" ", "2")
  expect(m.text()).toContain("─ Liked Songs")
  await m.press("ctrl-o")
  expect(m.ctx.view()).toMatchObject({ type: "playlist" })
  expect(m.text()).toContain("3/5")
  await m.press("ctrl-o")
  expect(m.ctx.view().type).toBe("home")
  m.stop()
})

test("a long playlist pages in near the end and keeps the cursor visible", async () => {
  const m = await mount(big)
  await m.press(" ", "4")
  expect(m.text()).toContain("1/5000")
  expect(m.api.calls.filter((c) => c.startsWith("playlistTracks"))).toHaveLength(1)
  await m.press("G")
  await m.settle()
  expect(m.text()).toContain("Song 50")
  expect(m.api.calls.filter((c) => c.startsWith("playlistTracks")).length).toBeGreaterThanOrEqual(2)
  await m.press("g", "g")
  expect(m.text()).toContain("Song 1 ")
  for (let i = 0; i < 4; i++) await m.press("ctrl-d")
  expect(m.text()).toContain(`${m.app.model.page().list.cursor + 1}/5000`)
  expect(m.lines().some((l) => l.includes("▌"))).toBe(true)
  m.stop()
})

test("only the visible rows are formatted", async () => {
  const m = await mount()
  const list = m.app.model.page().list
  m.app.model.open({ type: "liked" })
  const liked = m.app.model.page().list
  liked.items = tracks(1, 5000)
  expect(liked.window(20)).toHaveLength(20)
  liked.to(4999)
  const rows = liked.window(20)
  expect(rows).toHaveLength(20)
  expect(rows.at(-1)).toEqual({ index: 4999 })
  expect(list).not.toBe(liked)
  m.stop()
})

test("marks are what song keys act on", async () => {
  const m = await mount()
  await m.press(" ", "2", "v", "v")
  expect(m.text()).toContain("2 marked")
  expect(m.text()).toContain("●")
  expect(m.ctx.selection().map((s) => s.name)).toEqual(["Song 1", "Song 2"])
  await m.press("A")
  expect(m.popups.opened).toContain("picker Song 1,Song 2")
  await m.press("a")
  expect(m.player.calls.filter((c) => c.startsWith("queue"))).toEqual(["queue spotify:track:1", "queue spotify:track:2"])
  expect(m.popups.toasts.at(-1)).toBe("Queued 2 songs")
  expect(m.text()).not.toContain("marked")
  m.stop()
})

test("a partly failed queue says what was left out and keeps its mark", async () => {
  const m = await mount()
  m.player.rejected.add("spotify:track:2")
  await m.press(" ", "2", "v", "v", "a")
  expect(m.popups.toasts.at(-1)).toContain("Queued 1 of 2. Not added: “Song 2”")
  expect(m.ctx.selection().map((s) => s.name)).toEqual(["Song 2"])
  await m.press("esc")
  expect(m.text()).not.toContain("marked")
  m.stop()
})

test("enter plays inside the playlist, or the list of liked songs", async () => {
  const m = await mount()
  await m.press(" ", "4", "j", "enter")
  expect(m.api.calls).toContain("playInContext spotify:playlist:p1 spotify:track:101 spozy")
  await m.press(" ", "2", "j", "enter")
  expect(m.api.calls).toContain("playTracks spotify:track:2 7")
  expect(m.popups.toasts.at(-1)).toBe("Playing “Song 2”")
  m.stop()
})

test("without permission the song plays alone and the toast says why", async () => {
  const m = await mount()
  m.api.override.set("playInContext", () => Promise.reject(Object.assign(new Error("403"), { kind: "permission" })))
  m.player.s.active.set(false)
  await m.press(" ", "4", "enter")
  expect(m.player.calls).toContain("activate")
  expect(m.player.calls).toContain("play spotify:track:100")
  expect(m.popups.toasts.at(-1)).toContain("and similar songs")
  expect(m.popups.toasts.at(-1)).toContain("spozy login")
  m.stop()
})

test("albums and artists open instead of playing", async () => {
  const m = await mount()
  await m.ctx.playMedia({ kind: "artist", uri: "spotify:artist:x", name: "Band", subtitle: "artist" })
  await m.settle()
  expect(m.text()).toContain("First Record")
  await m.press("j", "j", "enter")
  expect(m.text()).toContain("─ An Album")
  expect(m.text()).toContain("Song 200")
  expect(m.player.calls.some((c) => c.startsWith("play "))).toBe(false)
  m.stop()
})

test("a reply for a view that was left is ignored", async () => {
  const m = await mount()
  const release = hold(m.api, "playlistTracks")
  await m.press(" ", "4")
  expect(m.text()).toContain("Loading…")
  await m.press(" ", "2")
  release({ items: [track(999, { name: "Too Late" })] })
  await m.settle()
  expect(m.text()).toContain("─ Liked Songs")
  expect(m.text()).not.toContain("Too Late")
  m.stop()
})

test("the queue separates queued songs from what comes next", async () => {
  const m = await mount({
    before: ({ player }) => {
      player.s.context.set(playlist(1, "Road Trip"))
      player.s.upcoming.set([
        { uid: "c", source: "context", media: track(2) },
        { uid: "q", source: "queue", media: track(50) },
      ])
    },
  })
  // Only the queue pane: Home shows songs of its own.
  const rows = m.lines().map((line) => line.split("│").at(-2) ?? "")
  const at = (text: string) => rows.findIndex((r) => r.includes(text))
  expect(at("Queued")).toBeGreaterThan(-1)
  expect(at("Queued")).toBeLessThan(at("Song 50"))
  expect(at("Song 50")).toBeLessThan(at("Next from Road Trip"))
  expect(at("Next from Road Trip")).toBeLessThan(at("Song 2 "))
  await m.press("tab", "j", "enter")
  expect(m.api.calls).toContain("playInContext spotify:playlist:p1 spotify:track:2 spozy")
  m.stop()
})

test("the registry's actions reach popups and the player", async () => {
  const m = await mount()
  m.player.s.track.set(track(1))
  await m.press("/", "?", ":", " ", "t", " ", "s", " ", "a", " ", "A")
  expect(m.popups.opened).toEqual(["leader", "search", "help", "palette", "themes", "settings", "picker Song 1"])
  expect(m.player.calls).toContain("queue spotify:track:1")
  await m.press("p", "n", "N", "+", "s", "r", "l")
  expect(m.player.calls).toEqual(expect.arrayContaining(["toggle", "next", "prev", "volume 55", "shuffle true", "repeat context", "seekBy 10000"]))
  m.stop()
})

test("keys do nothing to the app while a popup is open", async () => {
  const m = await mount()
  m.popups.open.set(true)
  expect(m.ctx.focus()).toBeUndefined()
  m.popups.open.set(false)
  expect(m.ctx.focus()).toBe("main")
  m.stop()
})

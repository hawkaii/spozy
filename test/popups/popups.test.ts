import { expect, test } from "bun:test"
import type { Media } from "../../src/contracts"
import { compact, grid } from "../../src/views/popups/leader"
import { DOWN, ENTER, ESC, mount, playlist, track } from "./harness"

const two = [track("One"), track("Two")]

test.each([
  [120, 40],
  [40, 12],
])("%ix%i: playlist picker loads every page and creates a playlist once", async (cols, rows) => {
  const created: string[] = []
  const app = await mount({
    cols,
    rows,
    popups: { toastMs: 5 },
    api: {
      createPlaylist: async (name) => {
        await Bun.sleep(30)
        created.push(name)
        return playlist(name)
      },
      playlists: async (cursor) =>
        cursor ? { items: [playlist("Second page")] } : { items: [playlist("First"), playlist("Theirs", { editable: false })], next: "2" },
    },
  })
  app.popups.playlistPicker(two)
  await Bun.sleep(10)
  const screen = await app.screen()
  expect(screen).toContain("+ New playlist")
  expect(screen).toContain("First")
  expect(screen).toContain("Second page")
  expect(screen).not.toContain("Theirs")
  app.fits()

  await app.send("\x1b[A", ENTER)
  expect(await app.screen()).toContain("Playlist name")
  await app.send("Road a A", ENTER, ENTER)
  await Bun.sleep(60)
  expect(created).toEqual(["Road a A"])
  expect(app.log.filter((l) => !l.startsWith("toast"))).toEqual(["add 2 to spotify:playlist:Road a A"])
  expect(app.log).toContain("toast success Added 2 songs to Road a A")
  expect(app.popups.isOpen()).toBe(false)
  expect(app.focusedRoot()).toBe(true)

  // The last used playlist comes first and is preselected.
  app.popups.playlistPicker(two)
  await Bun.sleep(10)
  await app.send("first", ENTER)
  await Bun.sleep(10)
  app.popups.playlistPicker(two)
  await Bun.sleep(10)
  expect(await app.screen()).toMatch(/▸ . First {2}last used/)
  app.stop()
})

test("adding twice quickly adds once; a partial failure says how many", async () => {
  let calls = 0
  let fail!: (error: Error) => void
  const app = await mount({
    api: {
      playlists: async () => ({ items: [playlist("Mix")] }),
      addToPlaylist: () => (calls++, new Promise((_, reject) => (fail = reject))),
    },
  })
  app.popups.playlistPicker(two)
  await Bun.sleep(10)
  await app.send(DOWN, ENTER, ENTER, ENTER)
  expect(calls).toBe(1)
  expect(await app.screen()).toContain("Adding to Mix…")
  fail(Object.assign(new Error("rate limited"), { added: 1 }))
  await Bun.sleep(10)
  expect(app.log).toEqual(["toast error Added only 1 of 2 songs to Mix: rate limited"])
  expect(app.popups.isOpen()).toBe(false)
  app.stop()
})

test("a failure that added nothing keeps the picker for a retry", async () => {
  const app = await mount({
    api: {
      playlists: async () => ({ items: [playlist("Mix")] }),
      addToPlaylist: async () => Promise.reject(new Error("offline")),
    },
  })
  app.popups.playlistPicker(two)
  await Bun.sleep(10)
  await app.send(DOWN, ENTER)
  await Bun.sleep(10)
  expect(app.log).toEqual(["toast error offline"])
  expect(app.popups.isOpen()).toBe(true)
  app.stop()
})

test.each([
  [120, 40],
  [40, 12],
])("%ix%i: help scrolls and filters", async (cols, rows) => {
  const app = await mount({ cols, rows })
  await app.send("?")
  expect(await app.screen()).toContain("On a song")
  await app.send("G")
  expect(await app.screen()).toContain("Lyrics")
  app.fits()
  await app.send("g", "g", "/", "volume")
  const screen = await app.screen()
  expect(screen).toContain("Volume down")
  expect(screen).not.toContain("Play now")
  await app.send(ESC, ESC)
  expect(app.popups.isOpen()).toBe(false)
  expect(app.focusedRoot()).toBe(true)
  app.stop()
})

test("the palette closes before running the action", async () => {
  const app = await mount()
  await app.send(":", "help")
  expect(await app.screen()).toContain("▸ Help")
  await app.send(ENTER)
  const screen = await app.screen()
  expect(screen).toContain("Keys")
  expect(screen).not.toContain("Commands ─")
  expect(app.renderer.overlay.active.length).toBe(1)
  await app.send(ESC)
  expect(app.focusedRoot()).toBe(true)
  app.stop()
})

test.each([
  [120, 40],
  [40, 12],
])("%ix%i: toasts stack, refresh and expire without taking focus", async (cols, rows) => {
  const app = await mount({ cols, rows, popups: { toastMs: 80, errorToastMs: 80 } })
  app.ctx.toast("Added to queue", "success")
  app.ctx.toast("Added to queue", "success")
  app.ctx.toast("Something long went wrong with Spotify and it keeps going for a while longer", "error")
  const screen = await app.screen()
  expect(screen.match(/Added to queue/g)).toHaveLength(1)
  expect(screen).toContain("Something long")
  expect(app.popups.isOpen()).toBe(false)
  expect(app.focusedRoot()).toBe(true)
  app.fits()
  await Bun.sleep(150)
  expect(await app.screen()).not.toContain("Added to queue")
  expect(app.renderer.overlay.active.length).toBe(0)
  app.stop()
})

test("toasts slide in without leaving the screen", async () => {
  const app = await mount({ cols: 40, rows: 12, motion: "full" })
  app.ctx.toast("Sliding in from the right", "info")
  for (let i = 0; i < 6; i++) {
    await app.screen()
    app.fits()
    await Bun.sleep(30)
  }
  expect(await app.screen()).toContain("Sliding in from the right")
  app.stop()
})

test.each([
  [120, 40],
  [40, 12],
])("%ix%i: the leader menu follows pending keys and leaves focus alone", async (cols, rows) => {
  const app = await mount({ cols, rows })
  app.popups.mountLeaderMenu()
  app.popups.mountLeaderMenu()
  await app.send(" ")
  const screen = await app.screen()
  for (const title of ["Pane left", "View 1-9", "Themes", "Settings", "Lyrics"]) expect(screen).toContain(title)
  expect(app.popups.isOpen()).toBe(false)
  expect(app.focusedRoot()).toBe(true)
  expect(app.renderer.overlay.active.length).toBe(1)
  app.fits()

  await app.send("z")
  expect(app.log).toEqual(["zoom"])
  expect(await app.screen()).not.toContain("Pane left")

  await app.send(" ", "t")
  await Bun.sleep(10)
  expect(await app.screen()).toContain("Themes")
  expect(app.popups.isOpen()).toBe(true)
  await app.send(ESC)

  await app.send(" ", ESC)
  expect(app.renderer.overlay.active.length).toBe(0)
  app.stop()
})

test("leader grid keeps every key on screen when it can", () => {
  const entries = compact(Array.from({ length: 9 }, (_, i) => ({ key: `${i + 1}`, title: `View ${i + 1}` })))
  expect(entries).toEqual([{ key: "1-9", title: "View 1-9" }])
  const many = Array.from({ length: 18 }, (_, i) => ({ key: "x", title: `A rather long title ${i}` }))
  const { columns, rows, cell } = grid(many, 36, 9)
  expect(rows).toBeLessThanOrEqual(9)
  expect(columns * (cell + 2) - 2).toBeLessThanOrEqual(36)
})

test("stopping the renderer disposes open popups", async () => {
  const signals: AbortSignal[] = []
  const app = await mount({ api: { search: (_, signal) => (signals.push(signal!), new Promise<Media[]>(() => {})) } })
  app.popups.search()
  await app.send("q")
  await Bun.sleep(30)
  app.stop()
  expect(app.popups.isOpen()).toBe(false)
  expect(signals[0]!.aborted).toBe(true)
})

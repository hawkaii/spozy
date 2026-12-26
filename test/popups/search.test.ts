import { expect, test } from "bun:test"
import { join } from "node:path"
import type { Media } from "../../src/contracts"
import { DOWN, ENTER, ESC, mount, playlist, sandbox, TAB, track } from "./harness"

const songs = [track("Alpha"), track("Beta"), { kind: "album", uri: "a", name: "Gamma", subtitle: "Band" } as Media]
const found = (queries: string[] = []) => ({
  search: async (query: string) => (queries.push(query), songs),
})

const sizes = [
  [120, 40],
  [40, 12],
] as const

test.each(sizes)("%ix%i: typing keeps a, A, j and space; esc reaches the song keys", async (cols, rows) => {
  const queries: string[] = []
  const app = await mount({ cols, rows, api: found(queries) })
  await app.send("/")
  expect(app.popups.isOpen()).toBe(true)
  expect(await app.screen()).toContain("Type to find songs")

  await app.send("a", "A", " ", "j")
  await Bun.sleep(30)
  const typed = await app.screen()
  expect(typed).toContain("aA j")
  expect(typed).toContain("3 results")
  expect(typed).toMatch(/▸ .*Alpha/)
  expect(typed).toContain("esc results")
  expect(queries).toEqual(["aA j"])
  expect(app.log).toEqual([])
  app.fits()

  await app.send(ESC, "j", "a")
  const results = await app.screen()
  expect(results).toMatch(/▸ .*Beta/)
  expect(results).toContain("a queue")
  expect(app.log).toEqual(["queue Beta"])

  await app.send("g", "g", "v", "j", "v", "A")
  expect(app.log.at(-1)).toBe("pick Alpha,Beta")
  expect(await app.screen()).toContain("Add 2 songs to")
  app.fits()
  await app.send(ESC)

  // Still in the results, then back to typing.
  await app.send("i", "x")
  expect(await app.screen()).toContain("aA jx")
  await app.send(ESC, "/", "y")
  expect(await app.screen()).toContain("aA jxy")

  await app.send(ESC, ESC)
  expect(app.popups.isOpen()).toBe(false)
  expect(app.focusedRoot()).toBe(true)
  expect(await app.screen()).not.toContain("Search")
  app.stop()
})

test("enter plays the top result; albums open in the main view", async () => {
  const app = await mount({ api: found() })
  app.popups.search()
  app.popups.search()
  expect(app.renderer.overlay.active.length).toBe(1)
  await app.send("x")
  await Bun.sleep(30)
  await app.send(ENTER)
  expect(app.log).toEqual(["play Alpha"])
  expect(app.popups.isOpen()).toBe(false)
  expect(app.focusedRoot()).toBe(true)

  app.popups.search()
  await app.send("x")
  await Bun.sleep(30)
  await app.send(DOWN, DOWN, ENTER)
  expect(app.log.at(-1)).toBe("open album")
  app.stop()
})

test("enter before the search has run waits for the new results", async () => {
  const app = await mount({ api: found(), popups: { debounceMs: 5000 } })
  app.popups.search()
  await app.send("x", ENTER)
  await Bun.sleep(10)
  expect(app.log).toEqual(["play Alpha"])
  app.stop()
})

test("a slow older search never replaces a newer one, and is aborted", async () => {
  const signals: AbortSignal[] = []
  const pending = new Map<string, (items: Media[]) => void>()
  const app = await mount({
    api: {
      search: (query, signal) => {
        signals.push(signal!)
        return new Promise((done) => pending.set(query, done))
      },
    },
  })
  app.popups.search()
  await app.send("o")
  await Bun.sleep(30)
  expect(await app.screen()).toContain("Searching…")
  await app.send("k")
  await Bun.sleep(30)
  pending.get("ok")!([track("Newer")])
  pending.get("o")!([track("Older")])
  const screen = await app.screen()
  expect(screen).toContain("Newer")
  expect(screen).not.toContain("Older")
  expect(signals[0]!.aborted).toBe(true)

  await app.send("!")
  await Bun.sleep(30)
  await app.send(ESC, ESC)
  expect(signals.at(-1)!.aborted).toBe(true)
  app.stop()
})

test.each([
  [async () => [], "No results for “q”"],
  [async () => Promise.reject(Object.assign(new Error("no token"), { kind: "login" })), "Not logged in"],
  [async () => Promise.reject(Object.assign(new Error("Spotify is down"), { kind: "network" })), "Spotify is down"],
])("states: %#", async (search, expected) => {
  const app = await mount({ cols: 40, rows: 12, api: { search } })
  app.popups.search()
  await app.send("q")
  await Bun.sleep(30)
  expect(await app.screen()).toContain(expected)
  app.fits()
  app.stop()
})

test("user bindings apply inside search", async () => {
  const app = await mount({
    api: found(),
    settings: { keys: { "song.queue": "x", "list.down": ["ctrl-j"], "song.addToPlaylist": "ctrl-y" } },
  })
  app.popups.search()
  await app.send("t")
  await Bun.sleep(30)
  // A non-printable binding works while typing.
  await app.send("\x19")
  expect(app.log.at(-1)).toBe("pick Alpha")
  await app.send(ESC, ESC, "x")
  expect(app.log.at(-1)).toBe("queue Alpha")
  expect(await app.screen()).toContain("x queue")
  app.stop()
})

test("playlists and hostile names stay inside the frame", async () => {
  const nasty = track("bad\x1b[2J\nname 漢字漢字漢字漢字漢字漢字漢字漢字", { subtitle: "s\tub" })
  const app = await mount({ cols: 40, rows: 12, api: { search: async () => [nasty, playlist("Mix")] } })
  app.popups.search()
  await app.send("n")
  await Bun.sleep(30)
  const screen = await app.screen()
  expect(screen).toContain("bad [2J name")
  expect(screen).toContain("╰")
  app.fits()
  for (const row of screen.split("\n")) expect(Bun.stringWidth(row)).toBeLessThanOrEqual(40)
  app.stop()
})

test("the cover preview appears only when there is room", async () => {
  const png = join(sandbox, "cover.png")
  await Bun.write(png, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpvCwAAAABJRU5ErkJggg==", "base64"))
  const asked: string[] = []
  const cover = async (url: string) => (asked.push(url), png)
  for (const [cols, rows, shown] of [[120, 40, true], [40, 12, false]] as const) {
    const app = await mount({
      cols,
      rows,
      api: { search: async () => [track("A long enough title ".repeat(8), { coverUrl: "https://i/cover" })] },
      popups: { cover },
    })
    app.popups.search()
    await app.send("x")
    // Covers load only after a short rest on a result.
    await Bun.sleep(200)
    const screen = await app.screen()
    expect(screen).toContain("3:35")
    // The duration column moves left to make space for the picture.
    const row = screen.split("\n").find((l) => l.includes("3:35"))!
    const gap = row.lastIndexOf("│") - row.indexOf("3:35")
    expect(gap > 15).toBe(shown)
    app.fits()
    app.stop()
  }
  expect(asked[0]).toBe("https://i/cover")
})

test("resizing keeps an open popup inside the terminal", async () => {
  const app = await mount({ api: { search: async () => [track("Alpha")] } })
  app.popups.search()
  await app.send("a")
  await Bun.sleep(30)
  app.resize(40, 12)
  const screen = await app.screen()
  expect(screen).toContain("Alpha")
  expect(screen).toContain("╰")
  app.fits()
  app.stop()
})

const SHIFT_TAB = "\x1b[Z"
const mixed = [
  track("Alpha", { coverUrl: "one" }),
  track("Beta", { coverUrl: "two" }),
  { kind: "artist", uri: "ar", name: "Delta", subtitle: "" } as Media,
  { kind: "album", uri: "al", name: "Gamma", subtitle: "Band" } as Media,
]

test.each(sizes)("%ix%i: tab and shift-tab filter by kind without searching again", async (cols, rows) => {
  const queries: string[] = []
  const app = await mount({ cols, rows, api: { search: async (q) => (queries.push(q), mixed) } })
  app.popups.search()
  await app.send("x")
  await Bun.sleep(30)
  const tab = async (key: string, label: string, seen: string[], hidden: string[]) => {
    await app.send(key)
    const screen = await app.screen()
    expect(screen).toContain(cols > 60 ? `[${label}]` : `‹ ${label} ›`)
    for (const name of seen) expect(screen).toContain(name)
    for (const name of hidden) expect(screen).not.toContain(name)
    app.fits()
  }
  await tab(TAB, "Songs", ["Alpha", "Beta", "2 results"], ["Delta", "Gamma"])
  await tab(TAB, "Artists", ["Delta", "1 result"], ["Alpha", "Gamma"])
  await tab(TAB, "Albums", ["Gamma"], ["Alpha", "Delta"])
  await tab(TAB, "Playlists", ["No playlists for “x”"], ["Alpha", "Gamma"])
  // Nothing is listed, so enter has nothing to play.
  await app.send(ENTER)
  expect(app.popups.isOpen()).toBe(true)
  expect(app.log).toEqual([])
  await tab(TAB, "All", ["Alpha", "Delta", "Gamma", "4 results"], [])
  await tab(SHIFT_TAB, "Playlists", ["No playlists"], ["Alpha"])
  await tab(SHIFT_TAB, "Albums", ["Gamma"], ["Alpha"])
  expect(queries).toEqual(["x"])

  // The filter outlives a new query, and works from the results too.
  await app.send("y")
  await Bun.sleep(30)
  expect(await app.screen()).not.toContain("Alpha")
  expect(queries).toEqual(["x", "xy"])
  await app.send(ESC)
  await tab(SHIFT_TAB, "Artists", ["Delta"], ["Gamma"])
  await app.send(ENTER)
  expect(app.log).toEqual(["open artist"])

  // Opened again, it starts at All.
  app.popups.search()
  expect(await app.screen()).toContain(cols > 60 ? "[All]" : "‹ All ›")
  app.stop()
})

test("marked songs stay marked behind another filter", async () => {
  const app = await mount({ api: { search: async () => mixed } })
  app.popups.search()
  await app.send("x")
  await Bun.sleep(30)
  await app.send(ESC, "v", TAB, TAB)
  expect(await app.screen()).toContain("1 marked")
  await app.send("a")
  expect(app.log).toEqual(["queue Alpha"])
  app.stop()
})

test("enter pressed early plays the first result of the chosen kind", async () => {
  const app = await mount({ api: { search: async () => mixed }, popups: { debounceMs: 5000 } })
  app.popups.search()
  await app.send(TAB, TAB, TAB, "x", ENTER)
  await Bun.sleep(20)
  expect(app.log).toEqual(["open album"])
  app.stop()
})

test("only the result you stop on loads its cover, and nothing moves once it is there", async () => {
  const asked: string[] = []
  const waiting = new Map<string, (path?: string) => void>()
  const app = await mount({
    motion: "full",
    api: { search: async () => mixed },
    popups: { cover: (url) => (asked.push(url), new Promise((done) => waiting.set(url, done))) },
  })
  let paints = 0
  app.popups.search()
  await app.send("x")
  await Bun.sleep(30)
  await app.send(DOWN)
  await Bun.sleep(200)
  expect(asked).toEqual(["two"])
  app.renderer.overlay.on("render-node", () => void paints++)
  await Bun.sleep(150)
  expect(paints).toBeGreaterThan(0)
  waiting.get("two")!(undefined)
  await Bun.sleep(60)
  paints = 0
  await Bun.sleep(150)
  expect(paints).toBe(0)

  // Closing in the middle of loading stops it too.
  await app.send("\x1b[A")
  await Bun.sleep(60)
  await app.send(ESC, ESC)
  await Bun.sleep(60)
  paints = 0
  await Bun.sleep(200)
  expect(paints).toBe(0)
  app.stop()
})

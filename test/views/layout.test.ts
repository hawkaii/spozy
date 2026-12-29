/** Layout per size, live settings and nothing wider than the terminal. */
import { describe, expect, test } from "bun:test"
import { defaultSettings } from "../../src/config/settings"
import { computeLayout } from "../../src/views/layout"
import { mount, track, tracks, playlist, type MountOptions } from "./helpers"

const names = (cols: number, rows: number, focus: "library" | "main" | "queue" = "main") =>
  computeLayout({ cols, rows, settings: defaultSettings, focus }).panes.map((p) => p.name)

const playing: MountOptions["before"] = ({ player }) => {
  player.s.track.set(track(1, { name: "夜に駆ける 🎉 an exceedingly long song title that cannot possibly fit anywhere" }))
  player.s.status.set("paused")
  player.s.quality.set("lossless 24-bit")
  player.s.context.set(playlist(1, "Road Trip"))
  player.s.upcoming.set([
    { uid: "q", source: "queue", media: track(50, { name: "Queued One" }) },
    ...tracks(2, 5).map((t, i) => ({ uid: `c${i}`, source: "context" as const, media: t })),
  ])
}

describe("computeLayout", () => {
  test("drops the queue first, then the library", () => {
    expect(names(160, 45)).toEqual(["library", "main", "queue"])
    expect(names(100, 30)).toEqual(["library", "main"])
    expect(names(60, 20)).toEqual(["main"])
    expect(names(40, 12)).toEqual([])
  })

  test("keeps the focused pane on a narrow terminal", () => {
    expect(names(60, 20, "library")).toEqual(["library"])
    expect(names(100, 30, "queue")).toEqual(["main", "queue"])
  })

  test("pane widths fill the terminal", () => {
    for (const cols of [60, 100, 133, 160]) {
      const { panes } = computeLayout({ cols, rows: 30, settings: defaultSettings, focus: "main" })
      expect(panes.reduce((sum, p) => sum + p.width, 0)).toBe(cols)
    }
  })
})

describe("on screen", () => {
  const sizes = [
    [160, 45, { library: true, home: true, queue: true }],
    [100, 30, { library: true, home: true, queue: false }],
    [60, 20, { library: false, home: true, queue: false }],
    [40, 12, { library: false, home: false, queue: false }],
  ] as const

  test.each(sizes)("%ix%i", async (cols, rows, shown) => {
    const m = await mount({ cols, rows, before: playing })
    const screen = m.text()
    expect(screen.includes("─ Library")).toBe(shown.library)
    expect(screen.includes("─ Home")).toBe(shown.home)
    expect(screen.includes("─ Queue")).toBe(shown.queue)
    expect(screen).toContain("夜に駆ける")
    expect(screen).toContain("0:00")
    expect(m.widest()).toBeLessThanOrEqual(cols)
    // The player sits on the last row.
    expect(m.lines()[rows - 1]).toStartWith("╰")
    m.stop()
  })

  test("resizing re-lays out without overflow", async () => {
    const m = await mount({ before: playing })
    for (const [cols, rows] of [[60, 20], [40, 12], [120, 30]] as const) {
      await m.resize(cols, rows)
      expect(m.widest()).toBeLessThanOrEqual(cols)
      expect(m.lines()[rows - 1]).toStartWith("╰")
    }
    expect(m.text()).toContain("─ Library")
    m.stop()
  })

  test("settings apply live, including a preview", async () => {
    const m = await mount({ before: playing })
    m.settings.preview({ layout: { panes: ["queue", "main"], player: "top" }, look: { border: "double", icons: "ascii" } })
    await m.settle()
    expect(m.text()).not.toContain("Library")
    expect(m.lines()[0]).toStartWith("╔")
    expect(m.lines().find((l) => l.includes("Queue"))).toMatch(/^╔═ Queue/)
    expect(m.text()).toContain("- Queued One")
    expect(m.text()).not.toContain("♥")

    m.settings.cancelPreview()
    await m.settle()
    expect(m.text()).toContain("╭─ Library")
    expect(m.lines()[0]).toStartWith("╭─ Library")
    m.stop()
  })

  test("borderless and roomy stay inside the terminal", async () => {
    const m = await mount({
      cols: 110,
      rows: 26,
      settings: { look: { border: "none", artSize: "large" }, layout: { density: "roomy" } },
      before: playing,
    })
    // "╭" alone is also the cat's headphones in the logo
    expect(m.text()).not.toContain("╭─")
    expect(m.text()).toContain("Library")
    expect(m.text()).toContain("夜に駆ける")
    expect(m.widest()).toBeLessThanOrEqual(110)
    m.stop()
  })

  test("zoom shows one pane and zen only the song", async () => {
    const m = await mount({ before: playing })
    await m.press(" ", "z")
    expect(m.text()).toContain("─ Home")
    expect(m.text()).not.toContain("─ Queue")
    await m.press(" ", "z", " ", "Z")
    expect(m.text()).not.toContain("Home")
    expect(m.text()).not.toContain("╭")
    expect(m.text()).toContain("夜に駆ける")
    expect(m.widest()).toBeLessThanOrEqual(160)
    await m.press("esc")
    expect(m.text()).toContain("─ Queue")
    m.stop()
  })

  test("pane resizing saves the width", async () => {
    const m = await mount()
    await m.press(" ", "h", " ", "L", " ", "L")
    expect(m.ctx.focus()).toBe("library")
    expect(m.settings.current().layout.libraryWidth).toBe(32)
    expect(m.lines()[0]!.indexOf("╮")).toBe(31)
    m.stop()
  })

  test("mini mode is only the player", async () => {
    const m = await mount({ deps: { mini: true }, before: playing })
    expect(m.text()).not.toContain("Library")
    expect(m.text()).toContain("夜に駆ける")
    expect(m.lines().filter((l) => l.trim()).length).toBeLessThanOrEqual(6)
    m.stop()
  })
})

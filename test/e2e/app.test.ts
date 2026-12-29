/** The real app and player in demo mode, driven through a pseudo-terminal. */
import { describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { start, type App, type StartOptions } from "./harness"

const TIMEOUT = 40_000
const SIZE = [140, 36] as const

async function withApp(run: (app: App) => Promise<void>, flags: string[] = [], opts?: StartOptions): Promise<void> {
  const app = await start(...SIZE, flags, opts)
  try {
    await app.waitFor((s) => s.includes("Morning Kettle") && s.includes("Paper Satellites"), 15_000)
    await app.settle()
    await run(app)
  } finally {
    await app.stop()
  }
}

/** The text of the queue pane, the rightmost one. */
const queuePane = (screen: string) =>
  screen
    .split("\n")
    .map((line) => line.split("│").at(-2) ?? "")
    .join("\n")

/** "Queued" heading with this song right under it. */
const queued = (name: string) => (screen: string) => new RegExp(`Queued *\\n[^\\n]*${name}`).test(queuePane(screen))

async function openLiked(app: App): Promise<void> {
  // Home's first row is its own recommendation now, so open Liked Songs by view.
  await app.press("space", "2")
  await app.waitFor("╭─ Liked Songs")
  await app.waitFor("213 songs")
}

/** Every colour on screen, to tell one theme from another. */
function colours(app: App): string[] {
  const seen = new Set<string>()
  const buffer = app.term.buffer.active
  for (let y = 0; y < app.term.rows; y++) {
    const line = buffer.getLine(buffer.baseY + y)!
    for (let x = 0; x < app.term.cols; x++) {
      const cell = line.getCell(x)!
      seen.add(`${cell.getFgColor()}/${cell.getBgColor()}`)
    }
  }
  return [...seen].sort()
}

/** Pane and player borders must come in matching pairs, and nothing may spill. */
function broken(app: App): string[] {
  return app.lines().filter((line) => {
    const count = (char: string) => line.split(char).length - 1
    const sides = count("│")
    return (
      Bun.stringWidth(line) > app.term.cols ||
      count("╭") !== count("╮") ||
      count("╰") !== count("╯") ||
      (line.startsWith("│") && (!/[│╮╯]$/.test(line) || sides % 2 !== 0))
    )
  })
}

describe.concurrent("spozy demo", () => {
  test(
    "starts and shows the library",
    () =>
      withApp(async (app) => {
        const screen = app.screen()
        for (const text of ["╭─ Library", "╭─ Home", "╭─ Queue", "Liked Songs", "Desk Weather", "⏸ Paper Satellites"]) {
          expect(screen).toContain(text)
        }
        expect(app.term.buffer.active.type).toBe("alternate")
        expect(broken(app)).toEqual([])
      }),
    TIMEOUT,
  )

  test(
    "plays a song",
    () =>
      withApp(async (app) => {
        await openLiked(app)
        await app.press("j", "enter")
        await app.waitFor("▶ Slow Gravity")
        expect(app.calls()).toContainEqual(expect.objectContaining({ api: "playTracks", startUri: "spotify:track:t001" }))
      }),
    TIMEOUT,
  )

  test(
    "queues a song and shows it in the queue pane",
    () =>
      withApp(async (app) => {
        await openLiked(app)
        await app.press("j", "j", "j", "a")
        await app.waitFor(queued("Orbit Kitchen"))
      }),
    TIMEOUT,
  )

  test(
    "opens a playlist and goes back",
    () =>
      withApp(async (app) => {
        // The library pane's second row is the Morning Kettle playlist.
        await app.press("space", "h", "j", "enter")
        await app.waitFor("╭─ Morning Kettle")
        await app.waitFor("12 songs")
        await app.press("ctrl-o")
        await app.waitFor("╭─ Home")
        expect(app.screen()).not.toContain("12 songs")
      }),
    TIMEOUT,
  )

  test(
    "opens and cancels the leader menu",
    () =>
      withApp(async (app) => {
        await app.press("space")
        await app.waitFor((s) => s.includes("╭─ space") && s.includes("Themes"))
        await app.press("esc")
        await app.waitFor((s) => !s.includes("╭─ space"))
        expect(app.proc.exitCode).toBeNull()
      }),
    TIMEOUT,
  )

  test(
    "types a search, leaves the field with esc and queues with a",
    () =>
      withApp(async (app) => {
        await app.press("/")
        await app.waitFor("╭─ Search")
        await app.type("porch")
        await app.waitFor("1 result")
        // the letters went into the field, not to the player
        expect(app.calls().filter((c) => c.command === "play" || c.command === "pause")).toEqual([])
        await app.press("esc", "a")
        await app.press("esc")
        await app.waitFor((s) => !s.includes("╭─ Search"))
        await app.waitFor(queued("Porch Light"))
      }),
    TIMEOUT,
  )

  test(
    "adds a song to a playlist",
    () =>
      withApp(async (app) => {
        await openLiked(app)
        await app.press("A")
        await app.waitFor("Add Paper Satellites to")
        await app.type("desk")
        await app.waitFor("1 of 6 playlists")
        await app.press("enter")
        await app.waitFor("Added Paper Satellites to Desk Weather")
        expect(app.calls()).toContainEqual({ api: "addToPlaylist", playlist: "Desk Weather", uris: ["spotify:track:t000"] })
      }),
    TIMEOUT,
  )

  test(
    "keeps a theme change across a restart",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "spozy-e2e-theme-"))
      const calm = (app: App) => app.waitFor((s) => !s.includes("Theme:"), 8000)
      let before: string[] = []
      let after: string[] = []
      try {
        await withApp(
          async (app) => {
            before = colours(app)
            await app.press("space", "t")
            await app.waitFor("kanagawa-wave")
            await app.press("k", "enter")
            await app.waitFor("Theme: kanagawa-lotus")
            await calm(app)
            await app.settle(300)
            after = colours(app)
          },
          [],
          { dir },
        )
        expect(JSON.parse(readFileSync(join(dir, "config/spozy/config.json"), "utf8")).theme).toBe("kanagawa-lotus")
        expect(after).not.toEqual(before)
        await withApp(
          async (app) => {
            await app.settle(300)
            expect(colours(app)).toEqual(after)
          },
          [],
          { dir },
        )
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    },
    TIMEOUT,
  )

  test(
    "reconnects after Soloist drops, without a restart",
    () =>
      withApp(async (app) => {
        const pid = app.proc.pid
        app.proc.kill("SIGUSR2")
        await app.waitFor(/Starting Soloist|Reconnecting to Soloist/)
        await app.waitFor((s) => !/Soloist/.test(s) && s.includes("Paper Satellites"), 12_000)
        await app.press("p")
        await app.waitFor("▶ Paper Satellites")
        expect([app.proc.pid, app.proc.exitCode]).toEqual([pid, null])
      }),
    TIMEOUT,
  )

  test(
    "survives resizing down to 40x12 and back",
    () =>
      withApp(async (app) => {
        // the queue and the cover arrive after the song: without them "before" is half a screen
        await app.waitFor((s) => s.includes("Slow Gravity") && /♪ +⏸ Paper Satellites/.test(s))
        await app.settle()
        const original = app.screen()
        for (const [cols, rows] of [[160, 45], [100, 30], [80, 24], [60, 18], [40, 12], [90, 26], [160, 45]] as const) {
          await app.resize(cols, rows)
          await app.waitFor("Paper Satellites")
          expect({ size: `${cols}x${rows}`, broken: broken(app) }).toEqual({ size: `${cols}x${rows}`, broken: [] })
        }
        await app.resize(...SIZE)
        expect(app.screen()).toBe(original)
      }),
    TIMEOUT,
  )

  test(
    "quits with the terminal restored, exit code 0, within 2 seconds",
    () =>
      withApp(async (app) => {
        const from = performance.now()
        await app.press("q")
        const code = await Promise.race([app.proc.exited, Bun.sleep(3000).then(() => "still running")])
        expect(code).toBe(0)
        expect(performance.now() - from).toBeLessThan(2000)
        await app.settle()
        expect(app.term.buffer.active.type).toBe("normal")
        expect(app.term.modes).toMatchObject({ bracketedPasteMode: false, mouseTrackingMode: "none", sendFocusMode: false })
        expect(app.output().lastIndexOf("\x1b[?25h")).toBeGreaterThan(app.output().lastIndexOf("\x1b[?25l"))
        expect(app.pty.localFlags).toBe(app.cookedFlags)
      }, ["--playing"]),
    TIMEOUT,
  )

  test.each([
    ["--unavailable", "Soloist is not installed (demo)"],
    ["--unpaired", "Not paired yet"],
    ["--logged-out", "Not logged in to Spotify"],
    ["--rate-limited", "Spotify is limiting requests"],
  ])(
    "says what is wrong with %s",
    async (flag, expected) => {
      const app = await start(...SIZE, [flag])
      try {
        await app.waitFor(new RegExp(expected.replace(/[()]/g, "\\$&"), "i"), 10_000)
      } finally {
        await app.stop()
      }
    },
    TIMEOUT,
  )

  test(
    "shows loading on a slow network",
    async () => {
      const app = await start(...SIZE, ["--slow"])
      try {
        await app.waitFor("Loading", 10_000)
        await app.waitFor("Morning Kettle", 15_000)
      } finally {
        await app.stop()
      }
    },
    TIMEOUT,
  )
})

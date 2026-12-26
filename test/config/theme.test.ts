import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { loadTheme } from "@zaly/tui/themes"
import { wcagContrast } from "culori"
import sharp from "sharp"
import { readable } from "../../src/config/colour.ts"
import { listThemes, paletteFromCover, resolveTheme } from "../../src/config/theme.ts"

let root: string
let env: Record<string, string>
const covers: Record<string, string> = { black: "#050505", white: "#fafafa", grey: "#808080", red: "#c0392b", navy: "#101a4a" }
const cover = (name: string) => join(root, `${name}.jpg`)

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "spozy-theme-"))
  env = { XDG_CONFIG_HOME: root }
  for (const [name, background] of Object.entries(covers)) {
    await sharp({ create: { width: 64, height: 64, channels: 3, background } }).jpeg().toFile(cover(name))
  }
  const themes = join(root, "spozy", "themes")
  mkdirSync(themes, { recursive: true })
  const nord = await loadTheme("nord")
  writeFileSync(join(themes, "mine.json"), JSON.stringify({ ...nord, id: "mine", primary: "#ff00ff" }))
  writeFileSync(join(themes, "broken.json"), "{")
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

test("lists built-in and user themes, reporting broken ones", async () => {
  const { themes, issues } = await listThemes({ env })
  const names = themes.map((t) => t.name)
  expect(names).toEqual(expect.arrayContaining(["kanagawa-wave", "nord", "mine", "terminal", "album-art"]))
  expect(names).not.toContain("broken")
  expect(names).not.toContain("system")
  expect(issues).toHaveLength(1)
  expect(issues[0]!.path).toEndWith("broken.json")
})

test("loads named and file themes, falling back on broken or unknown ones", async () => {
  const mine = await resolveTheme({ theme: "mine", background: "solid" }, { env })
  expect(mine.theme.primary).toBe("#ff00ff")
  expect(mine).toMatchObject({ transparent: false, issues: [] })
  for (const theme of ["broken", "nope"]) {
    const r = await resolveTheme({ theme, background: "transparent" }, { env })
    expect(r.theme.id).toBe("kanagawa-wave")
    expect(r.transparent).toBe(true)
    expect(r.issues).toHaveLength(1)
  }
})

test("terminal theme keeps the terminal's colours", async () => {
  const r = await resolveTheme({ theme: "terminal", background: "album-art" }, { env, coverPath: cover("red") })
  expect(r.theme.id).toBe("system")
  expect(r.transparent).toBe(true)
  expect(r.theme.bg).toBe("inherit")
})

test("album art derives accents", async () => {
  const base = await loadTheme("kanagawa-wave")
  const r = await resolveTheme({ theme: "album-art", background: "solid" }, { env, coverPath: cover("red") })
  expect(r.theme.primary).not.toBe(base.primary)
  expect(r.theme.bg).toBe(base.bg)
})

test("derived text is readable on every cover", async () => {
  for (const base of ["kanagawa-wave", "kanagawa-lotus"]) {
    for (const name of Object.keys(covers)) {
      const r = await resolveTheme({ theme: "album-art", background: "album-art" }, { env, base, coverPath: cover(name) })
      expect(r.issues).toEqual([])
      for (const slot of ["fg", "primary", "accent", "success", "info", "warn", "error"] as const) {
        expect(wcagContrast(r.theme[slot], r.theme.bg)).toBeGreaterThanOrEqual(4.5)
      }
    }
  }
})

test("readable reaches 4.5 against any grey", () => {
  for (let v = 0; v < 256; v += 5) {
    const bg = `#${v.toString(16).padStart(2, "0").repeat(3)}` as const
    for (const fg of [bg, "#ff0000", "#0000ff"] as const) {
      expect(wcagContrast(readable(fg, bg), bg)).toBeGreaterThanOrEqual(4.5)
    }
  }
})

test("palettes are cached and a bad cover is reported", async () => {
  expect(paletteFromCover(cover("red"))).toBe(paletteFromCover(cover("red")))
  const r = await resolveTheme({ theme: "album-art", background: "solid" }, { env, coverPath: join(root, "missing.jpg") })
  expect(r.issues).toHaveLength(1)
  expect(r.theme.id).toBe("kanagawa-wave")
})

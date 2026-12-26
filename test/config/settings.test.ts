import { afterEach, beforeEach, expect, test } from "bun:test"
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { jsonSchema, schemaFile } from "../../src/config/schema.ts"
import { createSettings, defaultSettings, motionLevelChosen } from "../../src/config/settings.ts"

let root: string
let file: string
let env: Record<string, string>

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "spozy-settings-"))
  env = { XDG_CONFIG_HOME: root }
  file = join(root, "spozy", "config.json")
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const put = (content: unknown) => {
  mkdirSync(join(root, "spozy"), { recursive: true })
  writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content))
}
const disk = () => JSON.parse(readFileSync(file, "utf8"))

test("no file gives the defaults and creates nothing", () => {
  const store = createSettings({ env })
  expect(store.current()).toEqual(defaultSettings)
  expect(store.issues()).toEqual([])
  expect(readdirSync(root)).toEqual([])
  expect(defaultSettings).toMatchObject({
    theme: "kanagawa-wave",
    background: "solid",
    layout: { panes: ["library", "main", "queue"], player: "bottom" },
    look: { border: "rounded", icons: "unicode", progress: "line", artSize: "medium" },
    motion: { level: "full", speed: 1 },
    visualizer: false,
    lyrics: true,
    leader: "space",
    leaderTimeoutMs: 300,
  })
})

test("a bad value only loses itself", () => {
  put({ theme: "nord", lyrics: "yes", layout: { player: "left", queueWidth: 40 }, look: 3, keys: { next: "x", prev: 4 } })
  const store = createSettings({ env })
  const s = store.current()
  expect(s.theme).toBe("nord")
  expect(s.lyrics).toBe(true)
  expect(s.layout).toMatchObject({ player: "bottom", queueWidth: 40 })
  expect(s.look).toEqual(defaultSettings.look)
  expect(s.keys).toEqual({ next: ["x"] })
  expect(store.issues().map((i) => i.path).sort()).toEqual(["keys.prev", "layout.player", "look", "lyrics"])
})

test("the old format loads", () => {
  put({ theme: "dracula", keys: { toggle: "p", seekForward: ["l", "right"], quit: [] } })
  const store = createSettings({ env })
  expect(store.current().theme).toBe("dracula")
  expect(store.current().keys).toEqual({ toggle: ["p"], seekForward: ["l", "right"], quit: [] })
})

test("save merges and keeps unknown keys and permissions", async () => {
  put({ clientId: "abc", extra: { a: 1 }, layout: { player: "top", mine: true }, keys: { next: "x" } })
  chmodSync(file, 0o640)
  const store = createSettings({ env })
  await store.save({ layout: { density: "roomy" }, keys: { prev: ["y"] } })
  expect(disk()).toEqual({
    clientId: "abc",
    extra: { a: 1 },
    layout: { player: "top", mine: true, density: "roomy" },
    keys: { next: "x", prev: ["y"] },
  })
  expect(statSync(file).mode & 0o777).toBe(0o640)
  expect(readdirSync(join(root, "spozy"))).toEqual(["config.json"])
  expect(store.current().layout.density).toBe("roomy")
})

test("save creates the directory, and concurrent saves both land", async () => {
  const store = createSettings({ env })
  await Promise.all([store.save({ theme: "nord" }), store.save({ lyrics: false })])
  expect(disk()).toEqual({ theme: "nord", lyrics: false })
  expect(statSync(file).mode & 0o777).toBe(0o600)
})

test("save follows a symlink", async () => {
  const target = join(root, "dotfile.json")
  writeFileSync(target, `{"clientId":"abc"}`)
  mkdirSync(join(root, "spozy"))
  symlinkSync(target, file)
  await createSettings({ env }).save({ theme: "nord" })
  expect(lstatSync(file).isSymbolicLink()).toBe(true)
  expect(JSON.parse(readFileSync(target, "utf8"))).toEqual({ clientId: "abc", theme: "nord" })
})

test("save rejects an invalid patch", async () => {
  put({ theme: "nord" })
  const store = createSettings({ env })
  await expect(store.save({ motion: { speed: -1 } })).rejects.toThrow("motion.speed")
  expect(disk()).toEqual({ theme: "nord" })
})

test("broken JSON is never overwritten", async () => {
  put('{"clientId": "abc",')
  const store = createSettings({ env })
  expect(store.current()).toEqual(defaultSettings)
  expect(store.issues()).toHaveLength(1)
  await expect(store.save({ theme: "nord" })).rejects.toThrow("not saving")
  expect(readFileSync(file, "utf8")).toBe('{"clientId": "abc",')
  put({ clientId: "abc" })
  await store.save({ theme: "nord" })
  expect(disk()).toEqual({ clientId: "abc", theme: "nord" })
  expect(store.issues()).toEqual([])
})

test("preview changes current only", () => {
  put({ theme: "nord" })
  const store = createSettings({ env })
  store.preview({ theme: "dracula", layout: { player: "top" } })
  store.preview({ lyrics: false })
  store.preview({ motion: { speed: -5 } })
  expect(store.current()).toMatchObject({ theme: "dracula", lyrics: false, motion: { speed: 1 } })
  expect(store.current().layout.player).toBe("top")
  expect(disk()).toEqual({ theme: "nord" })
  store.cancelPreview()
  expect(store.current()).toMatchObject({ theme: "nord", lyrics: true })
})

test("remembers whether the motion level was chosen", () => {
  expect(motionLevelChosen(createSettings({ env }).current())).toBe(false)
  put({ motion: { level: "full" } })
  expect(motionLevelChosen(createSettings({ env }).current())).toBe(true)
})

test("the committed JSON schema is current", () => {
  expect(readFileSync(schemaFile, "utf8")).toBe(jsonSchema())
})

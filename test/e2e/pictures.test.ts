/** Cover art in terminals such as herdr, where a picture floats until it is deleted. */
import { afterEach, expect, test } from "bun:test"
import { start, type App } from "./harness"
import { floatingPictures, type Shown } from "./pictures"

let app: App | undefined
afterEach(async () => {
  await app?.stop()
  app = undefined
})

/** Pictures in a fixed order, so two sets can be compared. */
const sorted = (list: Shown[]) => [...list].sort((a, b) => `${a.row}/${a.col}/${a.width}/${a.height}`.localeCompare(`${b.row}/${b.col}/${b.width}/${b.height}`))

/** Wait until the set of pictures stops changing, then return it. */
async function settled(app: App, cols: number, rows: number): Promise<Shown[]> {
  const key = (list: Shown[]) => JSON.stringify(list)
  let last = ""
  let since = 0
  for (const until = performance.now() + 4000; performance.now() < until; await Bun.sleep(40)) {
    const now = await floatingPictures(app.output(), cols, rows)
    if (!now.length) continue
    const text = key(now)
    if (text !== last) {
      last = text
      since = performance.now()
    } else if (performance.now() - since >= 250) return sorted(now)
  }
  return sorted(await floatingPictures(app.output(), cols, rows))
}

/** Wait for the picture set to reach `wanted` entries. */
async function expectCount(app: App, cols: number, rows: number, wanted: number): Promise<Shown[]> {
  let now: Shown[] = []
  for (let i = 0; i < 80; i++) {
    now = await floatingPictures(app.output(), cols, rows)
    if (now.length === wanted) break
    await Bun.sleep(50)
  }
  await Bun.sleep(200)
  now = await floatingPictures(app.output(), cols, rows)
  expect(now).toHaveLength(wanted)
  return now
}

async function open(cols: number, rows: number, flags: string[] = []) {
  app = await start(cols, rows, ["--playing", ...flags], { floating: true })
  const pictures = () => floatingPictures(app!.output(), cols, rows)
  const rest = await settled(app, cols, rows)
  // The player's own cover: bottom left, 8x4.
  const cover = rest.find((p) => p.width === 8 && p.height === 4)!
  expect(cover).toBeDefined()
  return { app, pictures, rest, cover }
}

test("changing songs leaves only the newest cover on screen", async () => {
  const { app, pictures } = await open(120, 34)
  const shown = new Set<string>()
  for (let i = 0; i < 9; i++) {
    await app.press("n")
    await Bun.sleep(700)
    const now = await pictures()
    const covers = now.filter((p) => p.width === 8 && p.height === 4)
    expect(covers).toHaveLength(1)
    shown.add(covers[0]!.image)
  }
  expect(shown.size).toBeGreaterThan(1)
}, 20_000)

test("closing search takes its preview away", async () => {
  const { app, pictures, rest } = await open(140, 40)
  await app.press("/")
  await app.type("porch")
  await app.waitFor("Porch Light")
  await expectCount(app, 140, 40, 2)
  await app.press("esc", "esc")
  await Bun.sleep(500)
  expect(sorted(await pictures())).toEqual(rest)
}, 15_000)

test("a popup beside the cover does not move it", async () => {
  const { app, pictures, rest } = await open(160, 40)
  await app.press("space")
  await app.waitFor("Zen mode")
  await Bun.sleep(400)
  expect(sorted(await pictures())).toEqual(rest)
  await app.press("esc")
  await Bun.sleep(400)
  expect(sorted(await pictures())).toEqual(rest)
}, 15_000)

test("a popup over the cover hides it, and closing brings it back", async () => {
  const { app, pictures, rest } = await open(80, 24)
  await app.press("space")
  await app.waitFor("Zen mode")
  await expectCount(app, 80, 24, 0)
  await app.press("esc")
  await Bun.sleep(400)
  expect(sorted(await pictures())).toEqual(rest)
}, 15_000)

test("resizing keeps one cover, in its new place", async () => {
  const { app, cover } = await open(120, 34)
  await app.resize(120, 30)
  await Bun.sleep(500)
  const now = await floatingPictures(app.output(), 120, 34)
  // The player cover stays at the bottom left, four rows up; the details cover stays up top once.
  expect(now.filter((p) => p.width === 8 && p.height === 4)).toEqual([{ ...cover, row: cover.row - 4 }])
  expect(now.filter((p) => p.width !== 8)).toHaveLength(1)
}, 15_000)

test.each([
  [100, 30],
  [140, 40],
  [190, 50],
])("%ix%i: the search preview sits right of the results", async (cols, rows) => {
  const { app, pictures } = await open(cols, rows)
  await app.press("/")
  await app.type("porch")
  await app.waitFor("Porch Light")
  await Bun.sleep(500)
  // The preview is the 20x10 picture inside the popup, below its tabs; the details cover sits at row 2.
  const previews = (await pictures()).filter((p) => p.width === 20 && p.row > 2)
  expect(previews).toHaveLength(1)
  const preview = previews[0]!
  const lines = app.lines()
  const top = lines.findIndex((l) => l.includes(" Search "))
  const bottom = lines.findIndex((l, i) => i > top && l.includes("esc results"))
  const row = lines.find((l, i) => i > top && l.includes("▸") && l.includes("4:52"))!
  // Columns, not characters: names may hold wide emoji.
  const columnOf = (line: string, text: string) => Bun.stringWidth(line.slice(0, line.indexOf(text))) + 1
  expect(preview.col).toBeGreaterThan(columnOf(row, "4:52") + 4)
  expect(preview.col + preview.width - 1).toBeLessThan(columnOf(lines[top]!, "╮"))
  expect(preview.row).toBeGreaterThan(top + 2)
  expect(preview.row + preview.height - 1).toBeLessThanOrEqual(bottom)
}, 15_000)

test("the search preview follows a resize and goes when there is no room", async () => {
  const { app, pictures } = await open(140, 40)
  await app.press("/")
  await app.type("porch")
  await app.waitFor("Porch Light")
  await Bun.sleep(500)
  const previews = async () => (await pictures()).filter((p) => p.width === 20 && p.row > 2)
  const before = (await previews())[0]!
  expect(before).toBeDefined()
  await app.resize(120, 40)
  await Bun.sleep(600)
  expect(await previews()).toEqual([{ ...before, col: before.col - 10 }])
  await app.resize(70, 40)
  await Bun.sleep(600)
  expect(await previews()).toEqual([])
}, 15_000)

test("an artist's photo sits in the page header and leaves with the page", async () => {
  const { app, pictures, cover, rest } = await open(150, 40)
  await app.press("space", "o")
  await app.waitFor("View artist")
  await app.press("t")
  await app.waitFor("play artist")
  await Bun.sleep(500)
  // The player cover, the page's photo and the highlighted song's details cover.
  const photo = (await pictures()).find((p) => p.col !== cover.col && p.width === 8 && p.height === 4)!
  expect(photo).toBeDefined()
  const lines = app.lines()
  const row = lines.findIndex((l) => l.includes("play artist"))
  const text = lines[row]!
  expect(photo.col + photo.width).toBeLessThan(Bun.stringWidth(text.slice(0, text.indexOf("P play"))) + 1)
  expect(photo.row).toBe(row - 1)
  await app.press("ctrl-o")
  await Bun.sleep(500)
  expect(sorted(await pictures())).toEqual(rest)
}, 15_000)

test("the highlighted song's cover shows above the queue and follows the cursor", async () => {
  const { app, cover } = await open(140, 40)
  await app.press("space", "4")
  await app.waitFor("12 songs")
  await Bun.sleep(500)
  const details = async () => {
    const now = await floatingPictures(app.output(), 140, 40)
    expect(now.filter((p) => p.col !== cover.col)).toHaveLength(1)
    return now.find((p) => p.col !== cover.col)!
  }
  const first = await details()
  const title = app.lines().find((l) => l.includes("╭─ Details"))!
  expect(first.col).toBeGreaterThan(Bun.stringWidth(title.slice(0, title.indexOf("╭─ Details"))) + 1)
  expect(first.col + first.width).toBeLessThanOrEqual(140)
  await app.press("j", "j", "j")
  await Bun.sleep(700)
  const next = await details()
  expect(next.image).not.toBe(first.image)
  expect({ ...next, image: "" }).toEqual({ ...first, image: "" })
}, 15_000)

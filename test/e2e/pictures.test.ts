/** Cover art in terminals such as herdr, where a picture floats until it is deleted. */
import { afterEach, expect, test } from "bun:test"
import { start, type App } from "./harness"
import { floatingPictures } from "./pictures"

let app: App | undefined
afterEach(async () => {
  await app?.stop()
  app = undefined
})

async function open(cols: number, rows: number, flags: string[] = []) {
  app = await start(cols, rows, ["--playing", ...flags], { floating: true })
  const pictures = () => floatingPictures(app!.output(), cols, rows)
  /** Wait for a number of pictures, then report whatever is really there. */
  const count = async (wanted: number) => {
    for (let i = 0; i < 60 && (await pictures()).length !== wanted; i++) await Bun.sleep(50)
    await Bun.sleep(200)
    const now = await pictures()
    expect(now).toHaveLength(wanted)
    return now
  }
  const [cover] = await count(1)
  return { app, pictures, count, cover: cover! }
}

test("changing songs leaves only the newest cover on screen", async () => {
  const { app, pictures } = await open(120, 34)
  const shown = new Set<string>()
  for (let i = 0; i < 9; i++) {
    await app.press("n")
    await Bun.sleep(600)
    const now = await pictures()
    expect(now).toHaveLength(1)
    shown.add(now[0]!.image)
  }
  expect(shown.size).toBeGreaterThan(1)
}, 15_000)

test("closing search takes its preview away", async () => {
  const { app, count, cover } = await open(140, 40)
  await app.press("/")
  await app.type("porch")
  await app.waitFor("Porch Light")
  await count(2)
  await app.press("esc", "esc")
  expect(await count(1)).toEqual([cover])
}, 15_000)

test("a popup beside the cover does not move it", async () => {
  const { app, count, cover } = await open(160, 40)
  await app.press("space")
  await app.waitFor("Zen mode")
  expect(await count(1)).toEqual([cover])
  await app.press("esc")
  expect(await count(1)).toEqual([cover])
}, 15_000)

test("a popup over the cover hides it, and closing brings it back", async () => {
  const { app, count, cover } = await open(80, 24)
  await app.press("space")
  await app.waitFor("Zen mode")
  await count(0)
  await app.press("esc")
  expect(await count(1)).toEqual([cover])
}, 15_000)

test("resizing keeps one cover, in its new place", async () => {
  const { app, cover } = await open(120, 34)
  await app.resize(120, 30)
  await Bun.sleep(400)
  const now = await floatingPictures(app.output(), 120, 34)
  expect(now).toEqual([{ ...cover, row: cover.row - 4 }])
}, 15_000)

test.each([
  [100, 30],
  [140, 40],
  [190, 50],
])("%ix%i: the search preview sits right of the results", async (cols, rows) => {
  const { app, count, cover } = await open(cols, rows)
  await app.press("/")
  await app.type("porch")
  await app.waitFor("Porch Light")
  const preview = (await count(2)).find((p) => p.image !== cover.image)!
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
  const { app, count } = await open(140, 40)
  await app.press("/")
  await app.type("porch")
  await app.waitFor("Porch Light")
  await count(2)
  const before = (await floatingPictures(app.output(), 140, 40)).find((p) => p.width === 20)!
  await app.resize(120, 40)
  await Bun.sleep(300)
  const after = (await floatingPictures(app.output(), 140, 40)).filter((p) => p.width === 20)
  expect(after).toEqual([{ ...before, col: before.col - 10 }])
  await app.resize(70, 40)
  await Bun.sleep(300)
  expect((await floatingPictures(app.output(), 140, 40)).filter((p) => p.width === 20)).toEqual([])
}, 15_000)

test("an artist's photo sits in the page header and leaves with the page", async () => {
  const { app, count, cover } = await open(150, 40)
  await app.press("space", "o")
  await app.waitFor("View artist")
  await app.press("t")
  await app.waitFor("play artist")
  // The player, the page's photo and the highlighted song.
  const photo = (await count(3)).find((p) => p.col !== cover.col && p.width === 8)!
  const lines = app.lines()
  const row = lines.findIndex((l) => l.includes("play artist"))
  const text = lines[row]!
  expect(photo.col + photo.width).toBeLessThan(Bun.stringWidth(text.slice(0, text.indexOf("P play"))) + 1)
  expect(photo.row).toBe(row - 1)
  await app.press("ctrl-o")
  expect(await count(1)).toEqual([cover])
}, 15_000)

test("the highlighted song's cover shows above the queue and follows the cursor", async () => {
  const { app, count, cover } = await open(140, 40)
  await app.press("space", "4")
  await app.waitFor("12 songs")
  const first = (await count(2)).find((p) => p.col !== cover.col)!
  const title = app.lines().find((l) => l.includes("╭─ Details"))!
  expect(first.col).toBeGreaterThan(Bun.stringWidth(title.slice(0, title.indexOf("╭─ Details"))) + 1)
  expect(first.col + first.width).toBeLessThanOrEqual(140)
  await app.press("j", "j", "j")
  await Bun.sleep(400)
  const next = (await count(2)).find((p) => p.col !== cover.col)!
  expect(next.image).not.toBe(first.image)
  expect({ ...next, image: "" }).toEqual({ ...first, image: "" })
}, 15_000)

/** The box above the queue: the highlighted row, large. */
import { expect, test } from "bun:test"
import { defaultSettings } from "../../src/config/settings"
import { computeLayout } from "../../src/views/layout"
import { mount, track } from "./helpers"

const box = (text: string) => {
  const lines = text.split("\n").map((l) => l.slice(l.lastIndexOf("╭─ Details") >= 0 ? l.lastIndexOf("╭─ Details") : -32))
  return lines.slice(lines.findIndex((l) => l.includes("Details")), lines.findIndex((l) => l.includes("Queue"))).join("\n")
}

test("follows the cursor and the focused pane", async () => {
  const m = await mount({ data: { liked: [track(1, { album: "Record", year: "2011" }), track(2)] } })
  await m.press(" ", "2")
  for (const part of ["Song 1", "Artist 1", "Record", "2011"]) expect(box(m.text())).toContain(part)
  await m.press("j")
  expect(box(m.text())).toContain("Song 2")
  expect(box(m.text())).not.toContain("Song 1")
  await m.press(" ", "h", "j")
  expect(box(m.text())).toContain("Road Trip")
  m.stop()
})

test("only the row you stop on loads its cover", async () => {
  const asked: (string | undefined)[] = []
  const liked = [1, 2, 3, 4, 5].map((n) => track(n, { coverUrl: `cover${n}` }))
  const m = await mount({ data: { liked }, deps: { cacheCover: async (url) => (asked.push(url), undefined) } })
  await m.press(" ", "2")
  await m.settle(200)
  asked.length = 0
  await m.press("j", "j", "j")
  await m.settle(200)
  expect(asked).toEqual(["cover4"])
  m.stop()
})

test("can be turned off", async () => {
  const m = await mount({ settings: { layout: { details: false } } })
  expect(m.text()).toContain("Queue")
  expect(m.text()).not.toContain("Details")
  m.stop()
})

test("always leaves room for the queue, and drops the picture first", () => {
  const at = (rows: number, cols = 160) =>
    computeLayout({ cols, rows, settings: defaultSettings, focus: "main" })
  expect(at(45).details?.artHeight).toBe(10)
  expect(at(24).details).toMatchObject({ artHeight: 0 })
  expect(at(18).details).toBeUndefined()
  // No queue pane, no box.
  expect(at(45, 80).details).toBeUndefined()
  for (let rows = 12; rows < 70; rows++) {
    const { bodyHeight, details } = at(rows)
    if (details) expect(bodyHeight - details.height).toBeGreaterThanOrEqual(8)
  }
})

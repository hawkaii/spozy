import { expect, test } from "bun:test"
import { progressBar } from "../../src/motion/bar.ts"

const styles = ["line", "block", "dots"] as const

test("is always exactly N cells", () => {
  for (const style of styles) {
    for (const cells of [0, 1, 7, 40]) {
      for (let f = -0.1; f <= 1.1; f += 0.013) {
        const { filled, empty } = progressBar(f, cells, style)
        expect(Bun.stringWidth(filled + empty)).toBe(cells)
      }
    }
  }
})

test("has sub-cell precision", () => {
  expect(progressBar(0.375, 4, "line")).toEqual({ filled: "━╸", empty: "──" })
  expect(progressBar(0.5 + 1 / 32, 4, "block")).toEqual({ filled: "██▏", empty: "░" })
  expect(progressBar(0.125, 4, "dots")).toEqual({ filled: "⡇", empty: "⣀⣀⣀" })
})

test("clamps odd input", () => {
  expect(progressBar(NaN, 2)).toEqual({ filled: "", empty: "──" })
  expect(progressBar(9, 2)).toEqual({ filled: "━━", empty: "" })
  expect(progressBar(0.5, -3)).toEqual({ filled: "", empty: "" })
})

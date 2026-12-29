import { expect, test } from "bun:test"
import { LOGO, logo, logoHeader } from "../src/logo"

test("colour changes nothing but the colour", () => {
  expect(logo(true)).toContain("\x1b[38;2;")
  expect(Bun.stripANSI(logo(true))).toBe(logo(false))
})

test("every character is one cell wide", () => {
  for (const row of LOGO) expect(Bun.stringWidth(row)).toBe(row.length)
})

test("piped output has no logo", () => {
  expect(logoHeader(false)).toBe("")
  expect(Bun.stripANSI(logoHeader(true))).toContain(LOGO[1]!)
})

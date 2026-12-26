/** A soft band of light gliding across the cover's place while the picture loads. */
import type { Theme } from "@zaly/tui"
import { formatHex, interpolate } from "culori"
import { isHex } from "../config/colour"
import type { StyleBuilder } from "./style"

const SWEEP_MS = 1400
/** Width of the band, as a share of the sweep. */
const BAND = 0.45
const STEPS = 24

/** Brightness 0..1 of one cell. Rows count double, since cells are twice as tall as wide. */
export function glow(x: number, y: number, width: number, height: number, ms: number): number {
  const at = (x + y * 2) / Math.max(1, width + height * 2 - 3)
  // The band starts and ends outside the box, so the loop has no visible jump.
  const centre = ((ms % SWEEP_MS) / SWEEP_MS) * (1 + BAND * 2) - BAND
  const distance = Math.abs(at - centre) / BAND
  return distance >= 1 ? 0 : (1 + Math.cos(Math.PI * distance)) / 2
}

/** `undefined` when the theme has no exact colours to blend, as with the terminal's own. */
export function shimmer(style: StyleBuilder, theme: Theme, width: number, height: number, ms: number): string | undefined {
  const { bg, fg } = theme
  if (!isHex(bg) || !isHex(fg)) return undefined
  const mix = interpolate([bg, fg], "oklab")
  const rows = Array.from({ length: height }, (_, y) => {
    let row = ""
    let from = 0
    const level = (x: number) => Math.round(glow(x, y, width, height, ms) * STEPS)
    for (let x = 1; x <= width; x++) {
      if (x < width && level(x) === level(from)) continue
      const colour = formatHex(mix(0.07 + (level(from) / STEPS) * 0.16)) as `#${string}`
      row += style.bg(colour)(" ".repeat(x - from))
      from = x
    }
    return row
  })
  return rows.join("\n")
}

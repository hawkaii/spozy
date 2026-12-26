/** Contrast-safe colour helpers. */
import { clampChroma, converter, formatHex, wcagContrast } from "culori"

export const MIN_CONTRAST = 4.5
export const oklch = converter("oklch")

export const isHex = (v: unknown): v is `#${string}` => typeof v === "string" && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v)

export function hexOf(l: number, c: number, h: number | undefined): `#${string}` {
  return formatHex(clampChroma({ mode: "oklch", l, c, h: h ?? 0 }, "oklch")) as `#${string}`
}

/** Move lightness just far enough from `bg` to reach `min` contrast. */
export function readable(colour: `#${string}`, bg: `#${string}`, min = MIN_CONTRAST): `#${string}` {
  if (wcagContrast(colour, bg) >= min) return colour
  const { l, c, h } = oklch(colour)!
  // Whichever of white or black is further from bg always reaches 4.5.
  const end = wcagContrast("#fff", bg) >= wcagContrast("#000", bg) ? 1 : 0
  let low = 0
  let high = 1
  let best: `#${string}` = end === 1 ? "#ffffff" : "#000000"
  for (let i = 0; i < 16; i++) {
    const mid = (low + high) / 2
    const next = hexOf(l + (end - l) * mid, c, h)
    if (wcagContrast(next, bg) >= min) {
      best = next
      high = mid
    } else low = mid
  }
  return best
}

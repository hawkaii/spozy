/** Progress bar text with sub-cell precision. */
import type { Settings } from "../contracts.ts"

export type BarStyle = Settings["look"]["progress"]
export type Bar = { filled: string; empty: string }

/** `parts` are the partial cells, smallest first. */
const GLYPHS: Record<BarStyle, { full: string; parts: string[]; empty: string }> = {
  line: { full: "━", parts: ["╸"], empty: "─" },
  block: { full: "█", parts: ["▏", "▎", "▍", "▌", "▋", "▊", "▉"], empty: "░" },
  dots: { full: "⣿", parts: ["⡀", "⡄", "⡆", "⡇", "⣇", "⣧", "⣷"], empty: "⣀" },
}

export function progressBar(fraction: number, cells: number, style: BarStyle = "line"): Bar {
  const width = Number.isFinite(cells) ? Math.max(0, Math.floor(cells)) : 0
  const ratio = Number.isNaN(fraction) ? 0 : Math.min(1, Math.max(0, fraction))
  const { full, parts, empty } = GLYPHS[style]
  const perCell = parts.length + 1
  const steps = Math.round(ratio * width * perCell)
  const whole = Math.floor(steps / perCell)
  const partial = parts[(steps % perCell) - 1] ?? ""
  return {
    filled: full.repeat(whole) + partial,
    empty: empty.repeat(width - whole - (partial ? 1 : 0)),
  }
}

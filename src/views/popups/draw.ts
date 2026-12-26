/** Plain-text layout: everything is clipped before it is styled, so no line overflows. */
import type { RenderCtx } from "@zaly/tui"
import type { Settings } from "../../contracts"

export type Style = RenderCtx["style"]
export type Paint = (text: string) => string
export type Seg = string | [text: string, paint: Paint]

/** The default text colour; `style.fg` is a colour setter, not a slot. */
export const plain: Paint = (text) => text

/** Names come from Spotify: control bytes must not reach the terminal. */
export const clean = (text: string) => text.replace(/[\x00-\x1f\x7f-\x9f]+/g, " ")

export const widthOf = (text: string) => Bun.stringWidth(text)

const graphemes = new Intl.Segmenter()

function take(text: string, width: number): string {
  let out = ""
  let used = 0
  for (const { segment } of graphemes.segment(text)) {
    used += widthOf(segment)
    if (used > width) break
    out += segment
  }
  return out
}

export function clip(text: string, width: number): string {
  if (widthOf(text) <= width) return text
  return width <= 0 ? "" : `${take(text, width - 1)}…`
}

export function pad(text: string, width: number): string {
  const cut = clip(text, width)
  return cut + " ".repeat(Math.max(0, width - widthOf(cut)))
}

/** One row of exactly `width` cells. */
export function line(width: number, ...segs: Seg[]): string {
  let left = Math.max(0, width)
  let out = ""
  for (const seg of segs) {
    if (!left) break
    const [text, paint] = typeof seg === "string" ? [seg, undefined] : seg
    const cut = clip(clean(text), left)
    if (!cut) continue
    left -= widthOf(cut)
    out += paint ? paint(cut) : cut
  }
  return out + " ".repeat(left)
}

export function wrap(text: string, width: number, max: number): string[] {
  const rows: string[] = []
  let row = ""
  for (const word of clean(text).split(" ").filter(Boolean)) {
    const next = row ? `${row} ${word}` : word
    if (widthOf(next) <= width || !row) row = next
    else {
      rows.push(row)
      row = word
    }
  }
  if (row) rows.push(row)
  if (rows.length > max) rows.splice(max - 1, rows.length, rows.slice(max - 1).join(" "))
  return rows.map((r) => clip(r, width))
}

export function duration(ms: number | undefined): string {
  if (!ms) return ""
  const total = Math.floor(ms / 1000)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`
}

export type Border = { tl: string; tr: string; bl: string; br: string; h: string; v: string }

const BORDERS: Record<Settings["look"]["border"], Border> = {
  rounded: { tl: "╭", tr: "╮", bl: "╰", br: "╯", h: "─", v: "│" },
  single: { tl: "┌", tr: "┐", bl: "└", br: "┘", h: "─", v: "│" },
  double: { tl: "╔", tr: "╗", bl: "╚", br: "╝", h: "═", v: "║" },
  heavy: { tl: "┏", tr: "┓", bl: "┗", br: "┛", h: "━", v: "┃" },
  none: { tl: " ", tr: " ", bl: " ", br: " ", h: " ", v: " " },
}

export const borderOf = (settings: Settings) => BORDERS[settings.look.border]

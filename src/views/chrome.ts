/** Borders and pane frames, drawn as rows so every width is exact. */
import type { StyleBuilder } from "./style"
import type { Settings } from "../contracts"
import { pad, truncate, width } from "./text"

export type Border = { h: string; v: string; tl: string; tr: string; bl: string; br: string }

export const BORDERS: Record<Settings["look"]["border"], Border | undefined> = {
  rounded: { h: "─", v: "│", tl: "╭", tr: "╮", bl: "╰", br: "╯" },
  single: { h: "─", v: "│", tl: "┌", tr: "┐", bl: "└", br: "┘" },
  double: { h: "═", v: "║", tl: "╔", tr: "╗", bl: "╚", br: "╝" },
  heavy: { h: "━", v: "┃", tl: "┏", tr: "┓", bl: "┗", br: "┛" },
  none: undefined,
}

export type FrameOptions = {
  width: number
  height: number
  title: string
  focused: boolean
  settings: Settings
  style: StyleBuilder
}

/** Cells left for content inside a pane frame. */
export function innerSize(w: number, h: number, settings: Settings) {
  const roomy = settings.layout.density === "roomy"
  const border = BORDERS[settings.look.border] !== undefined
  const side = (border ? 1 : 0) + (roomy ? 1 : 0)
  return {
    width: Math.max(0, w - side * 2 - (border ? 0 : 1)),
    height: Math.max(0, h - (border ? 2 : 1) - (roomy ? 1 : 0)),
    padding: roomy ? 1 : 0,
  }
}

/** `rows` are already at most the inner width. Returns exactly `height` rows of `width`. */
export function frame(rows: string[], opts: FrameOptions): string[] {
  const { width: w, height, settings, style, focused } = opts
  const inner = innerSize(w, height, settings)
  const chars = BORDERS[settings.look.border]
  const blank = " ".repeat(inner.padding)
  const content = Array.from({ length: inner.height }, (_, i) => blank + pad(rows[i] ?? "", inner.width) + blank)
  if (inner.padding) content.unshift(" ".repeat(inner.width + inner.padding * 2))
  const paint = focused ? style.primary : style.border
  const title = truncate(opts.title, Math.max(0, w - 5))
  const heading = focused ? style.primary.bold(title) : style.muted(title)
  if (!chars) return [pad(blank + heading, w), ...content.map((row) => pad(row, w))].slice(0, height)
  const rest = Math.max(0, w - 3 - (title ? width(title) + 2 : 0))
  const top = title
    ? `${paint(chars.tl + chars.h)} ${heading} ${paint(chars.h.repeat(rest) + chars.tr)}`
    : paint(chars.tl + chars.h.repeat(Math.max(0, w - 2)) + chars.tr)
  const side = paint(chars.v)
  return [
    top,
    ...content.map((row) => side + row + side),
    paint(chars.bl + chars.h.repeat(Math.max(0, w - 2)) + chars.br),
  ].slice(0, height)
}

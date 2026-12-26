/** Who gets which cells. Pure, so keys and drawing always agree. */
import type { PaneName, Settings } from "../contracts"
import { innerSize } from "./chrome"

export const MAIN_MIN = 44
const ART = { off: [0, 0], small: [6, 3], medium: [8, 4], large: [12, 6] } as const

export type Pane = { name: PaneName; width: number }

export type Layout = {
  cols: number
  rows: number
  panes: Pane[]
  bodyHeight: number
  bar: { height: number; lines: number; artWidth: number; artHeight: number }
  /** The box above the queue; no art means text only. */
  details?: { height: number; artWidth: number; artHeight: number }
}

export type LayoutInput = {
  cols: number
  rows: number
  settings: Settings
  focus: PaneName
  zoom?: boolean
  mini?: boolean
}

const sideWidth = (name: PaneName, settings: Settings) =>
  name === "library" ? settings.layout.libraryWidth : name === "queue" ? settings.layout.queueWidth : MAIN_MIN

/** Drop the queue first, then the library, never the pane in use. */
function fit(names: PaneName[], input: LayoutInput): PaneName[] {
  let kept = [...names]
  for (const victim of ["queue", "library", "main"] as const) {
    const need = kept.reduce((sum, name) => sum + sideWidth(name, input.settings), 0)
    if (need <= input.cols || kept.length === 1) break
    if (victim !== input.focus) kept = kept.filter((name) => name !== victim)
  }
  return kept
}

function panes(input: LayoutInput): Pane[] {
  const { settings, cols, focus } = input
  const all = settings.layout.panes
  const names = input.zoom ? [all.includes(focus) ? focus : all[0]!] : fit(all, input)
  const flex = names.includes("main") ? "main" : names[names.length - 1]!
  const taken = names.reduce((sum, name) => (name === flex ? sum : sum + sideWidth(name, settings)), 0)
  return names.map((name) => ({ name, width: name === flex ? Math.max(0, cols - taken) : sideWidth(name, settings) }))
}

/** Rows of text in the details box: a name of two lines, artist, album, length. */
export const DETAIL_ROWS = 5
const DETAIL_ART_MAX = 10
const DETAIL_ART_MIN = 4
const QUEUE_MIN_HEIGHT = 8

function details(width: number, bodyHeight: number, settings: Settings): Layout["details"] {
  const inner = innerSize(width, bodyHeight, settings)
  const text = bodyHeight - inner.height + DETAIL_ROWS
  if (inner.width < 16 || bodyHeight - text < QUEUE_MIN_HEIGHT) return undefined
  // One empty row between the picture and the text.
  const room = Math.min(DETAIL_ART_MAX, Math.floor(inner.width / 2), bodyHeight - text - 1 - QUEUE_MIN_HEIGHT)
  const art = settings.look.artSize === "off" || room < DETAIL_ART_MIN ? 0 : room
  return { height: text + (art ? art + 1 : 0), artWidth: art * 2, artHeight: art }
}

export function computeLayout(input: LayoutInput): Layout {
  const { cols, rows, settings } = input
  const tiny = cols < 50 || rows < 14
  const short = tiny || rows < 18
  const size = cols < 46 || rows < 14 ? "off" : short && settings.look.artSize !== "off" ? "small" : settings.look.artSize
  const [artWidth, artHeight] = ART[size]
  const roomy = settings.layout.density === "roomy"
  const lines = short ? 3 : Math.max(artHeight, roomy ? 5 : 4)
  const chrome = settings.look.border === "none" ? 1 : 2
  const height = Math.min(rows, lines + chrome)
  const bodyHeight = input.mini ? 0 : rows - height
  const shown = tiny || input.mini ? [] : panes(input)
  const queue = shown.find((pane) => pane.name === "queue")
  return {
    cols,
    rows,
    panes: shown,
    details: queue && settings.layout.details ? details(queue.width, bodyHeight, settings) : undefined,
    bodyHeight,
    bar: { height, lines, artWidth, artHeight },
  }
}

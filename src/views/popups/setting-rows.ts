/** One row per setting: how to read, change and describe it. */
import type { DeepPartial, PaneName, Settings } from "../../contracts"

export type Patch = DeepPartial<Settings>

type Base = { group: string; path: string; label: string; help: string }

export type Field = Base &
  (
    | { type: "choice"; options(): readonly string[] }
    | { type: "toggle" }
    | { type: "number"; min: number; max: number; step: number }
    | { type: "key" }
    | { type: "binding"; id: string }
  )

export type Value = string | number | boolean | string[]

const PANES: PaneName[] = ["library", "main", "queue"]

/** Every non-empty arrangement, so both order and visibility can be chosen. */
const LAYOUTS = (function arrange(used: PaneName[]): string[] {
  return PANES.filter((p) => !used.includes(p)).flatMap((p) => [[...used, p].join(" "), ...arrange([...used, p])])
})([]).sort((a, b) => b.split(" ").length - a.split(" ").length)

export function settingFields(themes: () => readonly string[]): Field[] {
  const choice = (group: string, path: string, label: string, help: string, ...options: string[]): Field => ({
    group, path, label, help, type: "choice", options: () => options,
  })
  const toggle = (group: string, path: string, label: string, help: string): Field => ({ group, path, label, help, type: "toggle" })
  const number = (group: string, path: string, label: string, help: string, min: number, max: number, step: number): Field => ({
    group, path, label, help, type: "number", min, max, step,
  })
  return [
    { group: "Appearance", path: "theme", label: "Theme", help: "Colours", type: "choice", options: themes },
    choice("Appearance", "background", "Background", "What is behind the text", "solid", "transparent", "album-art"),
    choice("Appearance", "look.border", "Borders", "Frame around panes", "rounded", "single", "double", "heavy", "none"),
    choice("Appearance", "look.icons", "Icons", "nerd needs a Nerd Font", "unicode", "nerd", "ascii"),
    choice("Appearance", "look.progress", "Progress bar", "Shape of the song position", "line", "block", "dots"),
    choice("Appearance", "look.artSize", "Art size", "Size of album covers", "small", "medium", "large", "off"),
    choice("Layout", "layout.panes", "Panes", "Left to right; left out is hidden", ...LAYOUTS),
    number("Layout", "layout.libraryWidth", "Library width", "Columns", 12, 120, 1),
    number("Layout", "layout.queueWidth", "Queue width", "Columns", 12, 120, 1),
    choice("Layout", "layout.player", "Player", "Where the player sits", "bottom", "top"),
    choice("Layout", "layout.density", "Density", "Space between rows", "compact", "roomy"),
    toggle("Layout", "layout.details", "Details", "Cover of the highlighted row, above the queue"),
    choice("Motion", "motion.level", "Animation", "How much moves", "full", "reduced", "off"),
    number("Motion", "motion.speed", "Speed", "2 is twice as fast", 0.1, 10, 0.1),
    toggle("Features", "lyrics", "Lyrics", "Fetch and show lyrics"),
    { group: "Keys", path: "leader", label: "Leader key", help: "Starts key sequences", type: "key" },
    number("Keys", "leaderTimeoutMs", "Key timeout", "Milliseconds to finish a sequence", 0, 10_000, 50),
  ]
}

export function read(settings: Settings, path: string): Value {
  const value = path.split(".").reduce<unknown>((at, key) => (at as Record<string, unknown>)[key], settings)
  return value as Value
}

export function patchFor(path: string, value: Value): Patch {
  const stored = path === "layout.panes" ? String(value).split(" ") : value
  return path.split(".").reduceRight<unknown>((inner, key) => ({ [key]: inner }), stored) as Patch
}

export const shownValue = (value: Value) =>
  typeof value === "boolean" ? (value ? "on" : "off") : Array.isArray(value) ? value.join(" ") : String(value)

export function stepNumber(field: Extract<Field, { type: "number" }>, value: number, direction: 1 | -1): number {
  const next = Math.round((value + direction * field.step) * 1000) / 1000
  return Math.max(field.min, Math.min(field.max, next))
}

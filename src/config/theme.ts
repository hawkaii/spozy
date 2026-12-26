/** Named, file, terminal and album-art themes, plus what the renderer needs. */
import { readdirSync } from "node:fs"
import { join } from "node:path"
import type { RendererOptions, Theme } from "@zaly/tui"
import { loadTheme, themeRegistry } from "@zaly/tui/themes"
import { differenceEuclidean } from "culori"
import type { Settings, SettingsIssue } from "../contracts.ts"
import { hexOf, isHex, oklch, readable } from "./colour.ts"
import { paletteFromCover, type Palette } from "./palette.ts"
import { configDir, type Env } from "./paths.ts"

export { paletteFromCover, type Palette } from "./palette.ts"

const FALLBACK = "kanagawa-wave"

export type ThemeInfo = { name: string; source: "builtin" | "user" | "terminal" | "album-art" }

export type ResolvedTheme = {
  /** Assign to `renderer.theme`. */
  theme: Theme
  /** Assign to `renderer.transparent`. */
  transparent: boolean
  /** Pass to `createRenderer`; slot names follow later theme swaps. */
  defaultStyle: NonNullable<RendererOptions["defaultStyle"]>
  issues: SettingsIssue[]
}

export type ThemeOptions = {
  env?: Env
  /** Local image of the playing track, for album art theme and tint. */
  coverPath?: string
  /** Theme under "album-art". */
  base?: string
}

export const themesDir = (env?: Env) => join(configDir(env), "themes")

function userThemes(env?: Env): Map<string, string> {
  const dir = themesDir(env)
  try {
    const files = readdirSync(dir).filter((f) => f.endsWith(".json"))
    return new Map(files.sort().map((f) => [f.slice(0, -5), join(dir, f)]))
  } catch {
    return new Map()
  }
}

const problem = (path: string, error: unknown): SettingsIssue => ({ path, message: (error as Error).message })

export async function listThemes(opts: { env?: Env } = {}): Promise<{ themes: ThemeInfo[]; issues: SettingsIssue[] }> {
  const issues: SettingsIssue[] = []
  const themes = new Map<string, ThemeInfo["source"]>()
  for (const name of themeRegistry.keys()) if (name !== "system") themes.set(name, "builtin")
  for (const [name, path] of userThemes(opts.env)) {
    if (name === "terminal" || name === "album-art") {
      issues.push({ path, message: `"${name}" is a reserved theme name` })
      continue
    }
    try {
      await loadTheme({ path })
      themes.set(name, "user")
    } catch (error) {
      issues.push(problem(path, error))
    }
  }
  themes.set("terminal", "terminal").set("album-art", "album-art")
  return { themes: [...themes].map(([name, source]) => ({ name, source })), issues }
}

async function named(name: string, env: Env | undefined, issues: SettingsIssue[]): Promise<Theme> {
  if (name === "terminal") return loadTheme("system")
  const path = userThemes(env).get(name)
  try {
    return await (path ? loadTheme({ path }) : loadTheme(name))
  } catch (error) {
    issues.push(problem(path ?? "theme", error))
    return loadTheme(FALLBACK)
  }
}

/** Accent and primary from the cover; a colourless cover keeps the base ones. */
function accents(theme: Theme, palette: Palette): Theme {
  const vivid = palette.colours.filter((c) => oklch(c)!.c >= 0.04)
  const primary = vivid[0]
  if (!primary) return theme
  const apart = differenceEuclidean("oklab")
  const accent = vivid.find((c) => apart(c, primary) > 0.1)
  return { ...theme, primary, accent: accent ?? theme.accent }
}

/** Base lightness with the cover's hue, so dark stays dark. */
function tint(theme: Theme, palette: Palette): Theme {
  if (!isHex(theme.bg)) return theme
  const { c, h } = oklch(palette.dominant)!
  return { ...theme, bg: hexOf(oklch(theme.bg)!.l, Math.min(c * 0.5, 0.045), h) }
}

const TEXT = ["fg", "primary", "accent", "success", "info", "warn", "error"] as const
const QUIET = ["muted", "quiet", "comment"] as const

function legible(theme: Theme): Theme {
  const bg = theme.bg
  if (!isHex(bg)) return theme
  const out: Record<string, unknown> = { ...theme }
  for (const slot of TEXT) {
    const value = theme[slot]
    if (isHex(value)) out[slot] = readable(value, bg)
  }
  for (const slot of QUIET) {
    const value = theme[slot]
    if (isHex(value)) out[slot] = readable(value, bg)
    else if (typeof value === "object" && isHex(value.fg)) out[slot] = { ...value, fg: readable(value.fg, bg) }
  }
  return out as Theme
}

export async function resolveTheme(
  settings: Pick<Settings, "theme" | "background">,
  opts: ThemeOptions = {},
): Promise<ResolvedTheme> {
  const issues: SettingsIssue[] = []
  const art = settings.theme === "album-art"
  let base = art ? (opts.base ?? FALLBACK) : settings.theme
  if (base === "album-art") base = FALLBACK
  let theme = await named(base, opts.env, issues)
  const terminal = theme.id === "system"
  const tinted = settings.background === "album-art"

  if (!terminal && opts.coverPath && (art || tinted)) {
    try {
      const palette = await paletteFromCover(opts.coverPath)
      if (art) theme = accents(theme, palette)
      if (tinted) theme = tint(theme, palette)
      theme = legible(theme)
    } catch (error) {
      issues.push(problem("cover", error))
    }
  }

  return {
    theme,
    transparent: terminal || settings.background === "transparent",
    defaultStyle: { fg: "fg", bg: "bg" },
    issues,
  }
}

/**
 * User config: ~/.config/spozy/config.json
 *
 * {
 *   "theme": "kanagawa-wave",
 *   "keys": { "seekBackward": ["h"], "seekForward": ["l"], ... }
 * }
 */
import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

export interface SpozyConfig {
  theme?: string
  keys?: Record<string, string[] | string>
}

export function configDir(): string {
  const xdg = process.env.XDG_CONFIG_HOME
  return join(xdg && xdg.length > 0 ? xdg : join(homedir(), ".config"), "spozy")
}

export function loadConfig(): SpozyConfig {
  const file = join(configDir(), "config.json")
  if (!existsSync(file)) return {}
  try {
    return JSON.parse(readFileSync(file, "utf8")) as SpozyConfig
  } catch {
    return {}
  }
}

/** Default, vim-inspired bindings. A user `keys` entry replaces the default. */
export const DEFAULT_KEYS: Record<string, string[]> = {
  search: ["/"],
  toggle: ["space", "p"],
  next: ["n"],
  prev: ["N"],
  seekForward: ["l", "right"],
  seekBackward: ["h", "left"],
  volumeUp: ["+"],
  volumeDown: ["-"],
  shuffle: ["s"],
  repeat: ["r"],
  quit: ["q"],
  help: ["?"],
  listDown: ["j", "down"],
  listUp: ["k", "up"],
  listTop: ["g g", "home"],
  listBottom: ["G", "end"],
}

export function keymap(config: SpozyConfig): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const [name, keys] of Object.entries(DEFAULT_KEYS)) out[name] = [...keys]
  for (const [name, keys] of Object.entries(config.keys ?? {})) {
    if (typeof keys === "string") out[name] = [keys]
    else if (Array.isArray(keys)) out[name] = keys
  }
  return out
}

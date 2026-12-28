import { homedir } from "node:os"
import { join } from "node:path"

export type Env = Record<string, string | undefined>

export function configDir(env: Env = process.env): string {
  const xdg = env.XDG_CONFIG_HOME
  return join(xdg ? xdg : join(env.HOME || homedir(), ".config"), "spozy")
}

/** What spozy remembers between runs: the resume point and recently played playlists. */
export function stateDir(env: Env = process.env): string {
  const xdg = env.XDG_STATE_HOME
  return join(xdg ? xdg : join(env.HOME || homedir(), ".local", "state"), "spozy")
}

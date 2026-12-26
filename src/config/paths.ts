import { homedir } from "node:os"
import { join } from "node:path"

export type Env = Record<string, string | undefined>

export function configDir(env: Env = process.env): string {
  const xdg = env.XDG_CONFIG_HOME
  return join(xdg ? xdg : join(env.HOME || homedir(), ".config"), "spozy")
}

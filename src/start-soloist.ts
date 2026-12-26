/**
 * Start Spotify Soloist with its WebSocket API enabled, using the API key
 * stored at ~/.config/spozy/soloist-key (or $SPOZY_SOLOIST_KEY).
 *
 * Usage: bun run start-soloist   (or used by the player to auto-start)
 */
import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { defaultDataDir } from "./soloist"
import { soloistBinary } from "./soloist-bin"

export function soloistKey(): string | undefined {
  if (process.env.SPOZY_SOLOIST_KEY) return process.env.SPOZY_SOLOIST_KEY
  const xdg = process.env.XDG_CONFIG_HOME
  const config = xdg && xdg.length > 0 ? xdg : join(homedir(), ".config")
  const file = join(config, "spozy", "soloist-key")
  if (!existsSync(file)) return undefined
  return readFileSync(file, "utf8").trim() || undefined
}

export interface StartOptions {
  wsAddr?: string
  wsPort?: number
  deviceName?: string
  dataDir?: string
  cacheDir?: string
}

export type SoloistProcess = {
  pid: number
  /** Resolves with the exit code. Does not keep the event loop alive. */
  exited: Promise<number>
}

export type StartResult = SoloistProcess | { missing: string }

/** Spawn Soloist detached with --ws, or say what is missing. */
export function spawnSoloist(opts: StartOptions = {}): StartResult {
  const bin = soloistBinary()
  if (!bin) return { missing: "no Soloist binary found (install one with Spotifast, or put `soloist` on PATH)" }
  const key = soloistKey()
  if (!key) return { missing: "no Soloist API key (~/.config/spozy/soloist-key or $SPOZY_SOLOIST_KEY)" }

  const addr = opts.wsAddr ?? "127.0.0.1"
  const port = opts.wsPort ?? 9090
  const dataDir = opts.dataDir ?? process.env.SOLOIST_DATA_DIR ?? defaultDataDir()

  const args = [
    "--device-name",
    opts.deviceName ?? "spozy",
    "--api-key",
    key,
    "--ws",
    `${addr}:${port}`,
    "--data-dir",
    dataDir,
    "--cache-dir",
    opts.cacheDir ?? join(dataDir, "cache"),
  ]

  const proc = Bun.spawn([bin, ...args], {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
    detached: true,
  })
  proc.unref()
  return { pid: proc.pid, exited: proc.exited }
}

/** Spawn Soloist detached. Returns the child pid, or undefined. */
export function startSoloist(opts: StartOptions = {}): number | undefined {
  const result = spawnSoloist(opts)
  return "pid" in result ? result.pid : undefined
}

// Direct invocation: `bun run src/start-soloist.ts`
if (import.meta.main) {
  const result = spawnSoloist()
  if ("pid" in result) {
    console.log(`soloist started (pid ${result.pid}) on ws://127.0.0.1:9090`)
  } else {
    console.error(`could not start soloist: ${result.missing}`)
    process.exit(1)
  }
}

/**
 * Start Spotify Soloist with its WebSocket API enabled, using the API key
 * stored at ~/.config/spozy/soloist-key (or $SPOZY_SOLOIST_KEY).
 *
 * Usage: bun run start-soloist   (or imported by app.ts to auto-start)
 */
import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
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

/** Spawn Soloist detached with --ws. Returns the child pid, or undefined. */
export function startSoloist(opts: StartOptions = {}): number | undefined {
  const bin = soloistBinary()
  const key = soloistKey()
  if (!bin || !key) return undefined

  const addr = opts.wsAddr ?? "127.0.0.1"
  const port = opts.wsPort ?? 9090
  const xdgData = process.env.XDG_DATA_HOME
  const dataDir =
    opts.dataDir ??
    (xdgData && xdgData.length > 0 ? join(xdgData, "soloist") : join(homedir(), ".local", "share", "soloist"))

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
  return proc.pid
}

// Direct invocation: `bun run src/start-soloist.ts`
if (import.meta.main) {
  const pid = startSoloist()
  if (pid) {
    console.log(`soloist started (pid ${pid}) on ws://127.0.0.1:9090`)
  } else {
    console.error("could not start soloist: missing binary or key (~/.config/spozy/soloist-key)")
    process.exit(1)
  }
}

/**
 * Locate the Soloist binary installed by Spotifast (the newest build under
 * ~/.local/state/spotifast/soloist/builds) or a `soloist` on PATH.
 */
import { existsSync, readdirSync, statSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

export function soloistBinary(): string | undefined {
  const xdg = process.env.XDG_STATE_HOME
  const state = xdg && xdg.length > 0 ? xdg : join(homedir(), ".local", "state")
  const builds = join(state, "spotifast", "soloist", "builds")

  // Prefer current.json digest
  const current = join(builds, "current.json")
  if (existsSync(current)) {
    try {
      const { digest } = JSON.parse(readFileSync(current, "utf8")) as { digest?: string }
      if (digest) {
        const bin = join(builds, digest, "soloist")
        if (existsSync(bin)) return bin
      }
    } catch {}
  }
  if (existsSync(builds)) {
    const dirs = readdirSync(builds).filter((d) => {
      try { return statSync(join(builds, d, "soloist")).isFile() } catch { return false }
    })
    const first = dirs[0]
    if (first) return join(builds, first, "soloist")
  }

  for (const dir of (process.env.PATH ?? "").split(":")) {
    const bin = join(dir, "soloist")
    if (existsSync(bin)) return bin
  }
  return undefined
}

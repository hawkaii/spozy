/**
 * Locate Soloist binaries: builds spozy downloaded, builds installed by
 * Spotifast (~/.local/state/spotifast/soloist/builds) and `soloist` on PATH.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

/** Soloist builds stop working this long after their build date. */
export const BUILD_LIFETIME_DAYS = 90
export const DAY_MS = 86_400_000

/** `current.json` in a builds folder. `built` is in unix seconds. */
export type BuildPointer = { digest: string; version?: string; built?: number; checked?: number }

function stateHome(): string {
  const xdg = process.env.XDG_STATE_HOME
  return xdg && xdg.length > 0 ? xdg : join(homedir(), ".local", "state")
}

export function spozyBuildsDir(): string {
  return join(stateHome(), "spozy", "soloist", "builds")
}

export function buildsDirs(): string[] {
  return [spozyBuildsDir(), join(stateHome(), "spotifast", "soloist", "builds")]
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

export function readPointer(builds: string): BuildPointer | undefined {
  try {
    const data = JSON.parse(readFileSync(join(builds, "current.json"), "utf8")) as BuildPointer
    return typeof data?.digest === "string" && /^[\w-]+$/.test(data.digest) ? data : undefined
  } catch {
    return undefined
  }
}

/** Every binary in a builds folder, the one `current.json` names first. */
export function binariesIn(builds: string): string[] {
  if (!existsSync(builds)) return []
  const current = readPointer(builds)?.digest
  const names = readdirSync(builds)
    .filter((name) => !name.startsWith("."))
    .sort((a, b) => Number(b === current) - Number(a === current))
  return names.map((name) => join(builds, name, "soloist")).filter(isFile)
}

export function pathBinaries(): string[] {
  return (process.env.PATH ?? "")
    .split(":")
    .filter(Boolean)
    .map((dir) => join(dir, "soloist"))
    .filter(isFile)
}

/** Build date of a binary as recorded by its folder's pointer, in ms. */
export function recordedBuiltMs(bin: string): number | undefined {
  for (const builds of buildsDirs()) {
    const pointer = readPointer(builds)
    if (pointer?.built && join(builds, pointer.digest, "soloist") === bin) return pointer.built * 1000
  }
  return undefined
}

function expired(builtMs: number | undefined, now: number): boolean {
  return builtMs !== undefined && now >= builtMs + BUILD_LIFETIME_DAYS * DAY_MS
}

export function soloistBinary(now: number = Date.now()): string | undefined {
  const installed = buildsDirs().flatMap(binariesIn)
  const all = [...installed, ...pathBinaries()]
  const dated = installed
    .map((bin) => ({ bin, built: recordedBuiltMs(bin) }))
    .filter((c) => c.built !== undefined && !expired(c.built, now))
    .sort((a, b) => b.built! - a.built!)
  // An expired build is still returned as a last resort, so its exit code can explain the failure.
  return dated[0]?.bin ?? all.find((bin) => !expired(recordedBuiltMs(bin), now)) ?? all[0]
}

/**
 * Soloist builds stop working 90 days after their build date. Report the age
 * of what is installed, find the newest local build, and fetch a new one from
 * the URLs on Spotify's "Downloads and updates" page:
 * https://developer.spotify.com/personal/documentation/soloist/reference/downloads-and-updates
 */
import { createHash } from "node:crypto"
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  BUILD_LIFETIME_DAYS,
  buildsDirs,
  binariesIn,
  DAY_MS,
  pathBinaries,
  recordedBuiltMs,
  soloistBinary,
  spozyBuildsDir,
} from "../soloist-bin"
import { extractSoloist } from "./archive"

export type VersionInfo = { version?: string; builtAtMs: number }

export type BuildStatus = {
  path: string
  version?: string
  /** The rest is undefined when the build date cannot be determined. */
  builtAtMs?: number
  ageDays?: number
  expiresAtMs?: number
  daysLeft?: number
  expired?: boolean
}

export type ProbeOptions = {
  now?: number
  /** Output of `<bin> --version`. */
  version?: (bin: string) => Promise<string | undefined>
}

async function runVersion(bin: string): Promise<string | undefined> {
  try {
    const proc = Bun.spawn([bin, "--version"], { stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: 5000 })
    const output = await new Response(proc.stdout).text()
    return (await proc.exited) === 0 ? output : undefined
  } catch {
    return undefined
  }
}

/** `soloist <version> … build <unix seconds> …` */
export function parseVersion(output: string): VersionInfo | undefined {
  const words = output.trim().split(/\s+/)
  const at = words.indexOf("build")
  const built = Number(at < 0 ? undefined : words[at + 1])
  if (words[0] !== "soloist" || !Number.isInteger(built) || built <= 0) return undefined
  return { version: words[1], builtAtMs: built * 1000 }
}

function statusFrom(path: string, info: Partial<VersionInfo>, now: number): BuildStatus {
  const { version, builtAtMs } = info
  if (builtAtMs === undefined) return { path, version }
  const expiresAtMs = builtAtMs + BUILD_LIFETIME_DAYS * DAY_MS
  return {
    path,
    version,
    builtAtMs,
    ageDays: Math.floor((now - builtAtMs) / DAY_MS),
    expiresAtMs,
    daysLeft: Math.max(0, Math.floor((expiresAtMs - now) / DAY_MS)),
    expired: now >= expiresAtMs,
  }
}

async function probe(bin: string, opts: ProbeOptions): Promise<BuildStatus> {
  const recorded = recordedBuiltMs(bin)
  const output = await (opts.version ?? runVersion)(bin)
  const info = (output ? parseVersion(output) : undefined) ?? { builtAtMs: recorded }
  return statusFrom(bin, info, opts.now ?? Date.now())
}

/** Status of the build spozy would start, or undefined when none is installed. */
export async function buildStatus(opts: ProbeOptions = {}): Promise<BuildStatus | undefined> {
  const bin = soloistBinary(opts.now)
  return bin ? probe(bin, opts) : undefined
}

/** Newest by build date across spozy's and Spotifast's builds and PATH. */
export async function findNewestBuild(opts: ProbeOptions = {}): Promise<BuildStatus | undefined> {
  const bins = [...new Set([...buildsDirs().flatMap(binariesIn), ...pathBinaries()])]
  const builds = await Promise.all(bins.map((bin) => probe(bin, opts)))
  return builds.sort((a, b) => (b.builtAtMs ?? 0) - (a.builtAtMs ?? 0))[0]
}

const CDN = "https://soloist-builds.spotifycdn.com"
const ARCHIVE_LIMIT = 80 * 1024 * 1024
const ARCHIVES: Record<string, string> = {
  "linux-x64": "soloist_release_x86_64.tar.gz",
  "linux-arm64": "soloist_release_arm64.tar.gz",
  "linux-arm": "soloist_release_arm32.tar.gz",
  "darwin-arm64": "soloist_release_osx_arm64.tar.gz",
}

/** Undefined on platforms without a `.tar.gz` build (Windows ships a zip). */
export function downloadUrl(platform: string = process.platform, arch: string = process.arch): string | undefined {
  const file = ARCHIVES[`${platform}-${arch}`]
  return file && `${CDN}/${file}`
}

export type DownloadOptions = ProbeOptions & {
  fetch?: (url: string, init: RequestInit) => Promise<Response>
  url?: string
}

async function fetchArchive(url: string, get: NonNullable<DownloadOptions["fetch"]>): Promise<Uint8Array> {
  if (!url.startsWith("https://")) throw new Error("Soloist must be downloaded over HTTPS")
  const response = await get(url, { redirect: "error", signal: AbortSignal.timeout(300_000) })
  if (!response.ok || !response.body) throw new Error(`download failed: HTTP ${response.status}`)
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > ARCHIVE_LIMIT) throw new Error("download is larger than expected")
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

/**
 * Download the current build into spozy's builds folder and make it current.
 * The running Soloist is untouched: each build has its own directory.
 */
export async function downloadBuild(opts: DownloadOptions = {}): Promise<BuildStatus> {
  const url = opts.url ?? downloadUrl()
  if (!url) throw new Error("no Soloist download for this platform")
  const archive = await fetchArchive(url, opts.fetch ?? fetch)
  const builds = spozyBuildsDir()
  mkdirSync(builds, { recursive: true, mode: 0o700 })
  const staging = mkdtempSync(join(builds, ".staging-"))
  try {
    extractSoloist(archive, staging)
    return await install(builds, staging, opts)
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

async function install(builds: string, staging: string, opts: ProbeOptions): Promise<BuildStatus> {
  const now = opts.now ?? Date.now()
  const output = await (opts.version ?? runVersion)(join(staging, "soloist"))
  const info = output ? parseVersion(output) : undefined
  if (!info) throw new Error("the downloaded Soloist did not report a version")
  if (statusFrom("", info, now).expired) throw new Error("the downloaded Soloist build has already expired")

  const digest = createHash("sha256").update(readFileSync(join(staging, "soloist"))).digest("hex")
  const target = join(builds, digest)
  try {
    renameSync(staging, target)
  } catch (error) {
    // Same digest already installed: keep it.
    if (!binariesIn(builds).includes(join(target, "soloist"))) throw error
  }
  const pointer = { digest, version: info.version, built: info.builtAtMs / 1000, checked: Math.floor(now / 1000) }
  const temp = join(builds, ".current.json.tmp")
  writeFileSync(temp, JSON.stringify(pointer), { mode: 0o600 })
  renameSync(temp, join(builds, "current.json"))
  return statusFrom(join(target, "soloist"), info, now)
}

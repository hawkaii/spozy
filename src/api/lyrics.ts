/**
 * Lyrics from LRCLIB (https://lrclib.net/docs), cached on disk. Only the song
 * title, artist, album and duration leave the machine.
 */
import { createHash } from "node:crypto"
import { mkdirSync, renameSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import type { FetchLike } from "../auth"
import type { LyricLine, Lyrics, Media } from "../contracts"

const API = "https://lrclib.net/api"
const TIMEOUT_MS = 10_000
const MISS_TTL_MS = 24 * 60 * 60_000
/** LRCLIB's own tolerance when matching by duration, in seconds. */
const DURATION_SLACK = 2

export function lyricsDir(): string {
  const xdg = process.env.XDG_CACHE_HOME
  return join(xdg && xdg.length > 0 ? xdg : join(homedir(), ".cache"), "spozy", "lyrics")
}

const STAMP = /^\s*\[(\d+):([0-5]?\d)(?:[.:](\d{1,3}))?\]/

/** Timed lines of an LRC file, in order. Untimed lines and metadata are dropped. */
export function parseLrc(text: string): LyricLine[] {
  // a positive offset makes lyrics appear sooner
  const offset = Number(/\[offset:\s*([+-]?\d+)\s*\]/i.exec(text)?.[1] ?? 0)
  const lines: LyricLine[] = []
  for (const raw of text.split(/\r?\n/)) {
    let rest = raw
    const stamps: number[] = []
    for (let m = STAMP.exec(rest); m; m = STAMP.exec(rest)) {
      const millis = Number((m[3] ?? "").padEnd(3, "0"))
      stamps.push(Number(m[1]) * 60_000 + Number(m[2]) * 1000 + millis)
      rest = rest.slice(m[0].length)
    }
    // word-level <mm:ss.xx> marks are not used
    const words = rest.replace(/<\d+:\d+(?:[.:]\d+)?>/g, "").trim()
    for (const at of stamps) lines.push({ atMs: Math.max(0, at - offset), text: words })
  }
  return lines.sort((a, b) => a.atMs - b.atMs)
}

type LrclibRecord = {
  duration?: number
  instrumental?: boolean
  plainLyrics?: string | null
  syncedLyrics?: string | null
}

type Cached = { at: number; lyrics: Lyrics | null }

export type LyricsOptions = { fetch?: FetchLike; now?: () => number }

function cachePath(media: Media, seconds: number | undefined): string {
  const signature = JSON.stringify([media.name, media.subtitle, media.album ?? "", seconds ?? 0])
  return join(lyricsDir(), `${createHash("sha1").update(signature).digest("hex")}.json`)
}

async function readCache(path: string, now: number): Promise<Cached | undefined> {
  try {
    const cached = (await Bun.file(path).json()) as Cached
    if (cached.lyrics === null) return now - cached.at < MISS_TTL_MS ? cached : undefined
    return Array.isArray(cached.lyrics?.synced) ? cached : undefined
  } catch {
    return undefined
  }
}

async function writeCache(path: string, cached: Cached): Promise<void> {
  try {
    mkdirSync(lyricsDir(), { recursive: true })
    const tmp = `${path}.${process.pid}.tmp`
    await Bun.write(tmp, JSON.stringify(cached))
    renameSync(tmp, path)
  } catch {
    // the cache is only an optimisation
  }
}

/** Parsed body, or undefined on 404. Throws on anything that may pass. */
async function ask<T>(
  endpoint: "get" | "search",
  params: Record<string, string>,
  fetchFn: FetchLike,
  signal?: AbortSignal,
): Promise<T | undefined> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS)
  const res = await fetchFn(`${API}/${endpoint}?${new URLSearchParams(params)}`, {
    headers: { "User-Agent": "spozy" },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  })
  if (res.status === 404) return undefined
  if (!res.ok) throw new Error(`lrclib: ${res.status}`)
  return (await res.json()) as T
}

function hasWords(record: LrclibRecord): boolean {
  return Boolean(record.syncedLyrics || record.plainLyrics)
}

async function lookUp(
  media: Media,
  seconds: number | undefined,
  fetchFn: FetchLike,
  signal?: AbortSignal,
): Promise<LrclibRecord | undefined> {
  const artists = [media.subtitle]
  // LRCLIB often files a collaboration under the first artist only
  const first = media.subtitle.split(", ")[0]
  if (first && first !== media.subtitle) artists.push(first)

  for (const artist of artists) {
    const params: Record<string, string> = { track_name: media.name, artist_name: artist }
    if (media.album) params.album_name = media.album
    if (seconds) params.duration = String(seconds)
    const found = await ask<LrclibRecord>("get", params, fetchFn, signal)
    if (found) return found
  }

  // the album name is the usual mismatch, so search without it and check the length
  if (!seconds) return undefined
  const params = { track_name: media.name, artist_name: artists[artists.length - 1]! }
  const results = (await ask<LrclibRecord[]>("search", params, fetchFn, signal)) ?? []
  const close = results.filter((r) => Math.abs((r.duration ?? 0) - seconds) <= DURATION_SLACK && hasWords(r))
  return close.find((r) => r.syncedLyrics) ?? close[0]
}

function toLyrics(record: LrclibRecord | undefined): Lyrics | undefined {
  if (!record || record.instrumental || !hasWords(record)) return undefined
  return { synced: parseLrc(record.syncedLyrics ?? ""), plain: record.plainLyrics ?? undefined }
}

/** Never throws: undefined means no lyrics, offline or aborted. */
export async function getLyrics(media: Media, signal?: AbortSignal, opts: LyricsOptions = {}): Promise<Lyrics | undefined> {
  if (media.kind !== "track" || !media.name || !media.subtitle) return undefined
  const now = opts.now ?? Date.now
  const rounded = Math.round((media.durationMs ?? 0) / 1000)
  const seconds = rounded >= 1 && rounded <= 3600 ? rounded : undefined
  const path = cachePath(media, seconds)

  const cached = await readCache(path, now())
  if (cached) return cached.lyrics ?? undefined
  if (signal?.aborted) return undefined
  try {
    const lyrics = toLyrics(await lookUp(media, seconds, opts.fetch ?? fetch, signal))
    await writeCache(path, { at: now(), lyrics: lyrics ?? null })
    return lyrics
  } catch {
    // not cached, so the next request tries again
    return undefined
  }
}

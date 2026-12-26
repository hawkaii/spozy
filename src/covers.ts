/**
 * Album art cache: download Spotify covers once to
 * ~/.cache/spozy/covers/<key>.<ext>, then hand the local path to
 * @zaly/tui's image widget.
 */
import { existsSync, mkdirSync } from "node:fs"
import { readdir, rename, rm, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"

export function coversDir(): string {
  const xdg = process.env.XDG_CACHE_HOME
  return join(xdg && xdg.length > 0 ? xdg : join(homedir(), ".cache"), "spozy", "covers")
}

const TIMEOUT_MS = 10_000
const MAX_CACHE_BYTES = 100 * 1024 * 1024
/** A temp file this old was left behind by a process that died. */
const STALE_TMP_MS = 60_000

const inflight = new Map<string, Promise<string | undefined>>()

export type CacheCoverOptions = {
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
  timeoutMs?: number
  maxCacheBytes?: number
}

/** Delete the oldest files in the covers folder until it fits in `maxBytes`. */
export async function pruneCovers(maxBytes = MAX_CACHE_BYTES, keep?: string): Promise<void> {
  const dir = coversDir()
  const files: { path: string; size: number; mtime: number }[] = []
  let total = 0
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = join(dir, entry.name)
    const info = await stat(path).catch(() => undefined)
    if (!info) continue
    // another download may still be writing it
    if (entry.name.endsWith(".tmp") && Date.now() - info.mtimeMs < STALE_TMP_MS) continue
    total += info.size
    if (path !== keep) files.push({ path, size: info.size, mtime: info.mtimeMs })
  }
  files.sort((a, b) => a.mtime - b.mtime)
  for (const file of files) {
    if (total <= maxBytes) return
    await rm(file.path, { force: true })
    total -= file.size
  }
}

async function download(url: string, dest: string, opts: CacheCoverOptions): Promise<string | undefined> {
  const tmp = `${dest}.${process.pid}.tmp`
  try {
    const fetchFn = opts.fetch ?? fetch
    const res = await fetchFn(url, { signal: AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS) })
    if (!res.ok) return undefined
    const buf = new Uint8Array(await res.arrayBuffer())
    if (buf.length === 0) return undefined
    mkdirSync(coversDir(), { recursive: true })
    await Bun.write(tmp, buf)
    // rename is atomic: readers see the whole image or none
    await rename(tmp, dest)
  } catch {
    await rm(tmp, { force: true }).catch(() => {})
    return undefined
  }
  await pruneCovers(opts.maxCacheBytes, dest).catch(() => {})
  return dest
}

/** Download the image at `url` into the cover cache and return its local path. */
export function cacheCover(url: string | undefined, opts: CacheCoverOptions = {}): Promise<string | undefined> {
  if (!url) return Promise.resolve(undefined)
  // key = last path segment of the URL (stable Spotify image id), keep extension
  const base = url.split("?")[0]?.split("/").pop() || "cover"
  const ext = base.includes(".") ? base.slice(base.lastIndexOf(".")) : ".jpg"
  // no leading dots, so the name cannot point outside the folder
  const name = base.replace(/[^a-zA-Z0-9._-]/g, "").replace(/^\.+/, "") || "cover"
  const dest = join(coversDir(), name.endsWith(ext) ? name : `${name}${ext}`)
  if (existsSync(dest)) return Promise.resolve(dest)

  const existing = inflight.get(dest)
  if (existing) return existing

  const p = download(url, dest, opts).finally(() => inflight.delete(dest))
  inflight.set(dest, p)
  return p
}

/** Resolve a cover URL from a Spotify URI via the Web API, then oEmbed. */
export async function coverForUri(uri: string | undefined): Promise<string | undefined> {
  if (!uri) return undefined
  const parts = uri.split(":")
  const [kind, id] = parts.length === 3 ? [parts[1], parts[2]] : []
  if (!id) return undefined
  if (kind === "track" || kind === "episode") {
    try {
      const { ensureToken } = await import("./auth")
      const token = await ensureToken()
      if (token) {
        const res = await fetch(`https://api.spotify.com/v1/${kind}s/${id}`, {
          headers: { Authorization: `Bearer ${token.access_token}` },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
        if (res.ok) {
          const data = (await res.json()) as { album?: { images?: { url?: string }[] }; images?: { url?: string }[] }
          const images = data.album?.images ?? data.images ?? []
          const ranked = images.filter((i) => i?.url)
          if (ranked.length) return ranked[0]?.url
        }
      }
    } catch {
      /* fall through to oEmbed */
    }
    try {
      const res = await fetch("https://open.spotify.com/oembed?url=" + encodeURIComponent(`https://open.spotify.com/${kind}/${id}`), {
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      if (res.ok) {
        const data = (await res.json()) as { thumbnail_url?: string }
        if (data.thumbnail_url) return data.thumbnail_url
      }
    } catch {
      /* nothing */
    }
  }
  if (kind === "album" || kind === "playlist" || kind === "artist") {
    try {
      const res = await fetch("https://open.spotify.com/oembed?url=" + encodeURIComponent(`https://open.spotify.com/${kind}/${id}`), {
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      if (res.ok) {
        const data = (await res.json()) as { thumbnail_url?: string }
        if (data.thumbnail_url) return data.thumbnail_url
      }
    } catch {
      /* nothing */
    }
  }
  return undefined
}

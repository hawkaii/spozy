/**
 * Album art cache: download Spotify covers once to
 * ~/.cache/spozy/covers/<key>.<ext>, then hand the local path to
 * @zaly/tui's image widget.
 */
import { existsSync, mkdirSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

export function coversDir(): string {
  const xdg = process.env.XDG_CACHE_HOME
  return join(xdg && xdg.length > 0 ? xdg : join(homedir(), ".cache"), "spozy", "covers")
}

const inflight = new Map<string, Promise<string | undefined>>()

/** Download the image at `url` into the cover cache and return its local path. */
export function cacheCover(url: string | undefined): Promise<string | undefined> {
  if (!url) return Promise.resolve(undefined)
  // key = last path segment of the URL (stable Spotify image id), keep extension
  const base = url.split("?")[0]?.split("/").pop() || "cover"
  const ext = base.includes(".") ? base.slice(base.lastIndexOf(".")) : ".jpg"
  const name = base.replace(/[^a-zA-Z0-9._-]/g, "")
  const dir = coversDir()
  const dest = join(dir, name.endsWith(ext) ? name : `${name}${ext}`)
  if (existsSync(dest)) return Promise.resolve(dest)

  const existing = inflight.get(dest)
  if (existing) return existing

  const p = (async () => {
    try {
      const res = await fetch(url)
      if (!res.ok) return undefined
      const buf = new Uint8Array(await res.arrayBuffer())
      mkdirSync(dir, { recursive: true })
      await Bun.write(dest, buf)
      return dest
    } catch {
      return undefined
    } finally {
      inflight.delete(dest)
    }
  })()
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
      const res = await fetch("https://open.spotify.com/oembed?url=" + encodeURIComponent(`https://open.spotify.com/${kind}/${id}`))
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
      const res = await fetch("https://open.spotify.com/oembed?url=" + encodeURIComponent(`https://open.spotify.com/${kind}/${id}`))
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

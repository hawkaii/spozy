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

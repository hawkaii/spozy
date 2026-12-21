/**
 * Spotify Web API search (tracks, albums, artists, playlists).
 */
import { ensureToken } from "./auth"

const API = "https://api.spotify.com/v1"

export type SearchKind = "track" | "album" | "artist" | "playlist"

export type SearchResult = {
  kind: SearchKind
  uri: string
  name: string
  subtitle: string
  duration_ms?: number
  /** Album/cover art URL (smallest suitable). */
  cover?: string
  album?: string
}

type Named = { name?: string }
type Artist = { id?: string; name?: string }
type Image = { url?: string; width?: number }
type Track = {
  uri: string
  name: string
  artists?: Artist[]
  duration_ms?: number
  album?: { name?: string; images?: Image[] }
}
type Album = { uri: string; name: string; artists?: Artist[]; images?: Image[] }
type Playlist = { uri: string; name: string; owner?: { display_name?: string } }
type SearchResponse = {
  tracks?: { items?: Track[] }
  albums?: { items?: Album[] }
  artists?: { items?: Artist[] }
  playlists?: { items?: Playlist[] }
}

function pickCover(images?: Image[]): string | undefined {
  if (!images?.length) return undefined
  // Spotify orders large -> small; prefer the smallest image >= 160px, else the last.
  const ranked = images.filter((i) => i?.url).sort((a, b) => (a.width ?? 0) - (b.width ?? 0))
  return (ranked.find((i) => (i.width ?? 0) >= 160) ?? ranked[ranked.length - 1])?.url
}

function fmtTime(ms?: number): string {
  if (!ms) return ""
  const total = Math.floor(ms / 1000)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`
}

export async function search(query: string, kinds: SearchKind[] = ["track", "artist", "album", "playlist"], limit = 8): Promise<SearchResult[]> {
  const q = query.trim()
  if (!q) return []
  const token = await ensureToken()
  if (!token) throw new Error("not logged in — run `bun run src/login.ts` or set a token")

  const url = new URL(`${API}/search`)
  url.searchParams.set("q", q)
  url.searchParams.set("type", kinds.join(","))
  url.searchParams.set("limit", String(limit))

  const res = await fetch(url, { headers: { Authorization: `Bearer ${token.access_token}` } })
  if (!res.ok) throw new Error(`search failed: ${res.status} ${await res.text()}`)
  const data = (await res.json()) as SearchResponse

  const results: SearchResult[] = []

  for (const track of data.tracks?.items ?? []) {
    if (!track?.uri || !track?.name) continue
    results.push({
      kind: "track",
      uri: track.uri,
      name: track.name,
      subtitle: (track.artists ?? []).map((a) => a?.name).filter(Boolean).join(", "),
      duration_ms: track.duration_ms,
      album: track.album?.name,
      cover: pickCover(track.album?.images),
    })
  }
  for (const artist of data.artists?.items ?? []) {
    if (!artist?.name || !artist?.id) continue
    results.push({ kind: "artist", uri: `spotify:artist:${artist.id}`, name: artist.name, subtitle: "artist" })
  }
  for (const album of data.albums?.items ?? []) {
    if (!album?.uri || !album?.name) continue
    results.push({
      kind: "album",
      uri: album.uri,
      name: album.name,
      subtitle: (album.artists ?? []).map((a) => a?.name).filter(Boolean).join(", "),
      cover: pickCover(album.images),
    })
  }
  for (const playlist of data.playlists?.items ?? []) {
    if (!playlist?.uri || !playlist?.name) continue
    results.push({
      kind: "playlist",
      uri: playlist.uri,
      name: playlist.name,
      subtitle: playlist.owner?.display_name ?? "playlist",
    })
  }

  return results
}

/**
 * Spotify Web API client (Personal tier, December 2026).
 * Reference: https://developer.spotify.com/personal/documentation/web-api/reference
 */
import { ensureToken, renewToken, type FetchLike } from "../auth"
import type { ApiErrorKind, Media, Page, SpotifyApi } from "../contracts"

const API = "https://api.spotify.com/v1"

const SEARCH_LIMIT = 10
const SEARCH_QUERY_MAX = 250
const LIBRARY_LIMIT = 50
const PLAYLIST_ITEMS_LIMIT = 100
const ALBUM_TRACKS_LIMIT = 50
const ARTIST_ALBUMS_LIMIT = 10
const ARTIST_ALBUMS_MAX_PAGES = 5
const ADD_BATCH = 100
const RECENT_LIMIT = 50
const TOP_LIMIT = 5
/** The reference documents no maximum for `uris` on /me/player/play, so stay conservative. */
const PLAY_URIS_LIMIT = 100

const TIMEOUT_MS = 15_000
/** Longer Retry-After values are reported to the caller instead of waited out. */
const MAX_WAIT_MS = 5_000
const MAX_RATE_RETRIES = 2
const DEVICE_TRIES = 4
const DEVICE_WAIT_MS = 700

export type ApiErrorDetails = {
  status?: number
  retryAfterMs?: number
  /** addToPlaylist: how many songs were added before the failure. */
  added?: number
}

export class ApiError extends Error {
  readonly status?: number
  readonly retryAfterMs?: number
  readonly added?: number

  constructor(
    readonly kind: ApiErrorKind,
    message: string,
    details: ApiErrorDetails = {},
  ) {
    super(message)
    this.name = "ApiError"
    this.status = details.status
    this.retryAfterMs = details.retryAfterMs
    this.added = details.added
  }
}

export type SpotifyApiOptions = {
  fetch?: FetchLike
  /** Current access token, or undefined when the user must log in. */
  getToken?: () => Promise<string | undefined>
  /** Replacement for a token the API rejected. Defaults to `getToken`. */
  renewToken?: (rejected: string) => Promise<string | undefined>
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
}

type RequestOptions = {
  method?: "GET" | "POST" | "PUT"
  query?: Record<string, string>
  body?: unknown
  signal?: AbortSignal
}

// -- response shapes (only the fields we read; anything may be missing) ---------

type Image = { url?: string; width?: number | null }
type Named = { id?: string; uri?: string; name?: string }
type RawAlbum = Named & {
  album_type?: string
  release_date?: string
  artists?: (Named | null)[]; images?: Image[]; tracks?: Paging<RawItem> }
type RawItem = Named & {
  type?: string
  artists?: (Named | null)[]
  album?: RawAlbum | null
  show?: (Named & { images?: Image[] }) | null
  images?: Image[]
  duration_ms?: number
}
type RawPlaylist = Named & {
  owner?: { id?: string; display_name?: string | null } | null
  collaborative?: boolean
  images?: Image[] | null
}
type RawDevice = { id?: string | null; name?: string; is_restricted?: boolean }
type RecentItem = { track?: RawItem | null; played_at?: string }
type Paging<T> = { items?: (T | null)[]; next?: string | null; total?: number }
type SearchResponse = {
  best_match?: { items?: ((RawItem & RawPlaylist) | null)[] }
  tracks?: Paging<RawItem>
  artists?: Paging<RawItem>
  albums?: Paging<RawAlbum>
  playlists?: Paging<RawPlaylist>
}

// -- mapping ------------------------------------------------------------------

/** Smallest image at least 160px wide, else the largest there is. */
function pickCover(images?: Image[] | null): string | undefined {
  const ranked = (images ?? []).filter((i) => i?.url).sort((a, b) => (a.width ?? 0) - (b.width ?? 0))
  return (ranked.find((i) => (i.width ?? 0) >= 160) ?? ranked[ranked.length - 1])?.url
}

function names(list?: (Named | null)[]): string {
  return (list ?? []).map((a) => a?.name).filter(Boolean).join(", ")
}

function artistList(list?: (Named | null)[]): Media["artists"] {
  const found = (list ?? []).flatMap((a) => (a?.uri && a.name ? [{ name: a.name, uri: a.uri }] : []))
  return found.length ? found : undefined
}

function trackMedia(raw: RawItem | null | undefined): Media | undefined {
  if (!raw?.uri || !raw.name) return undefined
  if (raw.type === "episode") {
    return {
      kind: "episode",
      uri: raw.uri,
      name: raw.name,
      subtitle: raw.show?.name ?? "",
      album: raw.show?.name,
      durationMs: raw.duration_ms,
      coverUrl: pickCover(raw.images ?? raw.show?.images),
    }
  }
  return {
    kind: "track",
    uri: raw.uri,
    name: raw.name,
    subtitle: names(raw.artists),
    album: raw.album?.name,
    albumUri: raw.album?.uri,
    artistUri: raw.artists?.[0]?.uri,
    artists: artistList(raw.artists),
    durationMs: raw.duration_ms,
    coverUrl: pickCover(raw.album?.images),
    year: raw.album?.release_date?.slice(0, 4) || undefined,
  }
}

function albumMedia(raw: RawAlbum | null | undefined): Media | undefined {
  if (!raw?.uri || !raw.name) return undefined
  return {
    kind: "album",
    uri: raw.uri,
    name: raw.name,
    subtitle: names(raw.artists),
    artistUri: raw.artists?.[0]?.uri,
    artists: artistList(raw.artists),
    coverUrl: pickCover(raw.images),
    year: raw.release_date?.slice(0, 4) || undefined,
    albumType: raw.album_type === "single" || raw.album_type === "compilation" ? raw.album_type : "album",
  }
}

function artistMedia(raw: RawItem | null | undefined): Media | undefined {
  if (!raw?.name) return undefined
  const uri = raw.uri ?? (raw.id ? `spotify:artist:${raw.id}` : undefined)
  if (!uri) return undefined
  return { kind: "artist", uri, name: raw.name, subtitle: "artist", artistUri: uri, coverUrl: pickCover(raw.images) }
}

function playlistMedia(raw: RawPlaylist | null | undefined, userId: string | undefined): Media | undefined {
  if (!raw?.uri || !raw.name) return undefined
  return {
    kind: "playlist",
    uri: raw.uri,
    name: raw.name,
    subtitle: raw.owner?.display_name ?? "playlist",
    coverUrl: pickCover(raw.images),
    editable: Boolean(raw.collaborative || (userId && raw.owner?.id === userId)),
  }
}

function compact<T, R>(items: (T | null)[] | undefined, map: (item: T) => R | undefined): R[] {
  const out: R[] = []
  for (const item of items ?? []) {
    const mapped = item ? map(item) : undefined
    if (mapped) out.push(mapped)
  }
  return out
}

function toPage<T>(data: Paging<T>, map: (item: T) => Media | undefined): Page<Media> {
  return { items: compact(data.items, map), next: data.next ?? undefined, total: data.total }
}

/** The id inside `spotify:<kind>:<id>`, including the old `spotify:user:x:playlist:id` form. */
function idFrom(uri: string, kind: "album" | "artist" | "playlist"): string {
  const id = new RegExp(`^spotify:(?:user:[^:]+:)?${kind}:([A-Za-z0-9]+)$`).exec(uri)?.[1]
  if (!id) throw new ApiError("other", `not a Spotify ${kind}: ${uri}`)
  return id
}

// -- transport ----------------------------------------------------------------

function sleepFor(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal?.reason)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

async function errorBody(res: Response): Promise<{ message?: string; reason?: string }> {
  try {
    const data = (await res.json()) as { error?: { message?: string; reason?: string } }
    return data.error ?? {}
  } catch {
    return {}
  }
}

function retryAfterMs(res: Response): number {
  const seconds = Number(res.headers.get("Retry-After") || NaN)
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : 1000
}

function statusKind(status: number): ApiErrorKind {
  if (status === 401) return "login"
  if (status === 403) return "permission"
  if (status === 404) return "not-found"
  if (status === 429) return "rate-limit"
  return "other"
}

export function createSpotifyApi(opts: SpotifyApiOptions = {}): SpotifyApi {
  const fetchFn: FetchLike = opts.fetch ?? ((url, init) => fetch(url, init))
  const getToken = opts.getToken ?? (async () => (await ensureToken(fetchFn))?.access_token)
  const renew =
    opts.renewToken ??
    (opts.getToken ? opts.getToken : async (rejected: string) => (await renewToken(rejected, fetchFn))?.access_token)
  const sleep = opts.sleep ?? sleepFor
  let userId: Promise<string | undefined> | undefined

  async function tokenFrom(source: () => Promise<string | undefined>): Promise<string> {
    let token: string | undefined
    try {
      token = await source()
    } catch (error) {
      throw new ApiError("network", `could not refresh the Spotify login: ${String(error)}`)
    }
    if (!token) throw new ApiError("login", "not logged in to Spotify")
    return token
  }

  async function send(url: URL, token: string, req: RequestOptions): Promise<Response> {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` }
    if (req.body !== undefined) headers["Content-Type"] = "application/json"
    const timeout = AbortSignal.timeout(TIMEOUT_MS)
    try {
      return await fetchFn(url.toString(), {
        method: req.method ?? "GET",
        headers,
        body: req.body === undefined ? undefined : JSON.stringify(req.body),
        signal: req.signal ? AbortSignal.any([req.signal, timeout]) : timeout,
      })
    } catch (error) {
      req.signal?.throwIfAborted()
      throw new ApiError("network", `could not reach Spotify: ${String(error)}`)
    }
  }

  /** `path` is relative to the API, or a full `next` URL from an earlier page. */
  async function request(path: string, req: RequestOptions = {}): Promise<Response> {
    const url = new URL(path.startsWith("https:") ? path : `${API}${path}`)
    // never send the token anywhere else
    if (!url.href.startsWith(`${API}/`)) throw new ApiError("other", "bad page cursor")
    for (const [key, value] of Object.entries(req.query ?? {})) url.searchParams.set(key, value)

    let token = await tokenFrom(getToken)
    let renewed = false
    let waits = 0
    for (;;) {
      req.signal?.throwIfAborted()
      const res = await send(url, token, req)
      if (res.ok) return res
      if (res.status === 401 && !renewed) {
        renewed = true
        const rejected = token
        token = await tokenFrom(() => renew(rejected))
        continue
      }
      const error = await errorBody(res)
      const delay = res.status === 429 ? retryAfterMs(res) : undefined
      // a spent quota does not recover by retrying
      const canWait = delay !== undefined && delay <= MAX_WAIT_MS && error.reason !== "QUOTA_EXCEEDED"
      if (canWait && waits < MAX_RATE_RETRIES) {
        waits++
        await sleep(delay, req.signal)
        continue
      }
      const message = `Spotify ${res.status}: ${error.message ?? res.statusText}`
      throw new ApiError(statusKind(res.status), message, { status: res.status, retryAfterMs: delay })
    }
  }

  async function getJson<T>(path: string, req: RequestOptions = {}): Promise<T> {
    const res = await request(path, req)
    try {
      return (await res.json()) as T
    } catch (error) {
      req.signal?.throwIfAborted()
      throw new ApiError("other", `unreadable reply from Spotify: ${String(error)}`, { status: res.status })
    }
  }

  function currentUserId(): Promise<string | undefined> {
    userId ??= getJson<{ id?: string }>("/me").then(
      (me) => me.id,
      (error) => {
        userId = undefined
        throw error
      },
    )
    return userId
  }

  async function allPages<T>(first: Paging<T>, maxPages = Infinity): Promise<(T | null)[]> {
    const items = [...(first.items ?? [])]
    let next = first.next
    for (let page = 1; next && page < maxPages; page++) {
      const data: Paging<T> = await getJson<Paging<T>>(next)
      items.push(...(data.items ?? []))
      next = data.next
    }
    return items
  }

  async function deviceId(name: string): Promise<string> {
    const wanted = name.toLowerCase()
    let device: RawDevice | null | undefined
    for (let attempt = 1; ; attempt++) {
      const { devices } = await getJson<{ devices?: (RawDevice | null)[] }>("/me/player/devices")
      device = devices?.find((d) => d?.name === name) ?? devices?.find((d) => d?.name?.toLowerCase() === wanted)
      // A player that has just woken up is missing from the list for a moment.
      if (device?.id || attempt === DEVICE_TRIES) break
      await sleep(DEVICE_WAIT_MS)
    }
    if (!device?.id) throw new ApiError("not-found", `Spotify does not list the device "${name}"`)
    if (device.is_restricted) throw new ApiError("permission", `"${name}" does not accept remote commands`)
    return device.id
  }

  return {
    async search(query, signal) {
      const q = query.trim().slice(0, SEARCH_QUERY_MAX)
      if (!q) return []
      const data = await getJson<SearchResponse>("/search", {
        query: { q, type: "track,artist,album,playlist", limit: String(SEARCH_LIMIT), best_match: "true" },
        signal,
      })
      // only affects `editable`, so a failure must not lose the results
      const me = data.playlists?.items?.length ? await currentUserId().catch(() => undefined) : undefined
      signal?.throwIfAborted()
      const best = compact(data.best_match?.items, (item) => {
        if (item.type === "track") return trackMedia(item)
        if (item.type === "artist") return artistMedia(item)
        if (item.type === "album") return albumMedia(item)
        if (item.type === "playlist") return playlistMedia(item, me)
        return undefined
      })
      const results = [
        ...best,
        ...compact(data.tracks?.items, trackMedia),
        ...compact(data.artists?.items, artistMedia),
        ...compact(data.albums?.items, albumMedia),
        ...compact(data.playlists?.items, (p) => playlistMedia(p, me)),
      ]
      const seen = new Set<string>()
      return results.filter((m) => !seen.has(m.uri) && seen.add(m.uri))
    },

    async likedSongs(cursor) {
      const data = await getJson<Paging<{ track?: RawItem | null }>>(cursor ?? "/me/tracks", {
        query: cursor ? undefined : { limit: String(LIBRARY_LIMIT) },
      })
      return toPage(data, (saved) => trackMedia(saved.track))
    },

    async playlists(cursor) {
      const me = await currentUserId()
      const data = await getJson<Paging<RawPlaylist>>(cursor ?? "/me/playlists", {
        query: cursor ? undefined : { limit: String(LIBRARY_LIMIT) },
      })
      return toPage(data, (p) => playlistMedia(p, me))
    },

    async playlistTracks(uri, cursor) {
      const path = cursor ?? `/playlists/${idFrom(uri, "playlist")}/items`
      // `track` is the deprecated name of `item`
      const data = await getJson<Paging<{ item?: RawItem | null; track?: RawItem | null }>>(path, {
        query: cursor ? undefined : { limit: String(PLAYLIST_ITEMS_LIMIT), additional_types: "track,episode" },
      })
      return toPage(data, (entry) => trackMedia(entry.item ?? entry.track))
    },

    async album(uri) {
      const id = idFrom(uri, "album")
      const raw = await getJson<RawAlbum>(`/albums/${id}`)
      const media = albumMedia(raw)
      if (!media) throw new ApiError("not-found", `album unavailable: ${uri}`)
      const first =
        raw.tracks ??
        (await getJson<Paging<RawItem>>(`/albums/${id}/tracks`, { query: { limit: String(ALBUM_TRACKS_LIMIT) } }))
      // tracks listed under an album do not repeat it
      const album: RawAlbum = { uri: media.uri, name: media.name, images: raw.images, release_date: raw.release_date }
      const tracks = compact(await allPages(first), (t) => trackMedia({ ...t, album }))
      return { media, tracks }
    },

    async artist(uri) {
      const id = idFrom(uri, "artist")
      const media = artistMedia(await getJson<RawItem>(`/artists/${id}`))
      if (!media) throw new ApiError("not-found", `artist unavailable: ${uri}`)
      const albums = async () => {
        const first = await getJson<Paging<RawAlbum>>(`/artists/${id}/albums`, {
          query: { include_groups: "album,single,compilation", limit: String(ARTIST_ALBUMS_LIMIT) },
        })
        const raw = compact(await allPages(first, ARTIST_ALBUMS_MAX_PAGES), (a) => a)
        return compact(raw.sort((a, b) => (b.release_date ?? "").localeCompare(a.release_date ?? "")), albumMedia)
      }
      // Songs are an extra: the page is still useful without them.
      const songs = async () => {
        const q = `artist:"${media.name.replaceAll('"', " ")}"`.slice(0, SEARCH_QUERY_MAX)
        const data = await getJson<SearchResponse>("/search", { query: { q, type: "track", limit: String(SEARCH_LIMIT) } })
        // Search also finds namesakes.
        return compact(data.tracks?.items, trackMedia).filter((song) => song.artists?.some((a) => a.uri === media.uri))
      }
      const [found, records] = await Promise.all([songs().catch(() => []), albums()])
      return { media, songs: found, albums: records }
    },

    async createPlaylist(name) {
      const trimmed = name.trim()
      if (!trimmed) throw new ApiError("other", "a playlist needs a name")
      const raw = await getJson<RawPlaylist>("/me/playlists", {
        method: "POST",
        body: { name: trimmed, public: false },
      })
      const media = playlistMedia(raw, raw.owner?.id)
      if (!media) throw new ApiError("other", "Spotify did not return the new playlist")
      return { ...media, editable: true }
    },

    async addToPlaylist(playlistUri, trackUris) {
      const id = idFrom(playlistUri, "playlist")
      if (trackUris.some((uri) => uri.startsWith("spotify:local:"))) {
        throw new ApiError("other", "local files cannot be added to a playlist", { added: 0 })
      }
      for (let added = 0; added < trackUris.length; added += ADD_BATCH) {
        const uris = trackUris.slice(added, added + ADD_BATCH)
        try {
          await request(`/playlists/${id}/items`, { method: "POST", body: { uris } })
        } catch (error) {
          if (!(error instanceof ApiError)) throw error
          const message = `added ${added} of ${trackUris.length} songs, then: ${error.message}`
          throw new ApiError(error.kind, message, {
            status: error.status,
            retryAfterMs: error.retryAfterMs,
            added,
          })
        }
      }
    },

    async playInContext({ contextUri, trackUri, deviceName, positionMs }) {
      // only albums and playlists accept a starting track; Liked Songs has no documented context
      if (!/^spotify:(user:[^:]+:)?(album|playlist):[A-Za-z0-9]+$/.test(contextUri)) {
        throw new ApiError("other", `Spotify cannot start at a song inside ${contextUri}`)
      }
      const device = await deviceId(deviceName)
      await request("/me/player/play", {
        method: "PUT",
        query: { device_id: device },
        body: {
          context_uri: contextUri,
          offset: { uri: trackUri },
          ...(positionMs !== undefined ? { position_ms: Math.max(0, Math.round(positionMs)) } : {}),
        },
      })
    },

    async playContext({ contextUri, deviceName }) {
      if (!/^spotify:(artist|album|playlist):[A-Za-z0-9]+$/.test(contextUri)) {
        throw new ApiError("other", `Spotify cannot play ${contextUri}`)
      }
      const device = await deviceId(deviceName)
      await request("/me/player/play", { method: "PUT", query: { device_id: device }, body: { context_uri: contextUri } })
    },

    async playTracks({ trackUris, startUri, deviceName, positionMs }) {
      if (!trackUris.length) throw new ApiError("other", "there are no songs to play")
      if (trackUris.some((uri) => uri.startsWith("spotify:local:"))) {
        throw new ApiError("other", "local files cannot be played from here")
      }
      const start = startUri === undefined ? 0 : trackUris.indexOf(startUri)
      if (start < 0) throw new ApiError("other", `the list does not contain ${startUri}`)
      const device = await deviceId(deviceName)
      // `offset` is only documented for albums and playlists, so the list itself begins at the song
      await request("/me/player/play", {
        method: "PUT",
        query: { device_id: device },
        body: {
          uris: trackUris.slice(start, start + PLAY_URIS_LIMIT),
          ...(positionMs !== undefined ? { position_ms: Math.max(0, Math.round(positionMs)) } : {}),
        },
      })
    },

    async recentlyPlayed() {
      const data = await getJson<Paging<RecentItem>>("/me/player/recently-played", {
        query: { limit: String(RECENT_LIMIT) },
      })
      // newest first; repeats are left in, the caller decides whether to drop them
      return compact(data.items, (entry) => trackMedia(entry.track))
    },

    async topTracks() {
      const data = await getJson<Paging<RawItem>>("/me/top/tracks", {
        query: { time_range: "short_term", limit: String(TOP_LIMIT) },
      })
      return compact(data.items, trackMedia)
    },

    async topArtists() {
      const data = await getJson<Paging<RawItem>>("/me/top/artists", {
        query: { time_range: "short_term", limit: String(TOP_LIMIT) },
      })
      return compact(data.items, artistMedia)
    },
  }
}

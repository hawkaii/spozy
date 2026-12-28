/** The Spotify Web API, answered from the invented library. */
import { ApiError } from "../api/spotify"
import type { Media, Page, SpotifyApi } from "../contracts"
import { LIKED_CONTEXT, type Library, type Playlist } from "./library"
import type { FakeSoloist } from "./soloist"

export type FakeApiOptions = {
  loggedOut?: boolean
  rateLimited?: boolean
  /** Added to every call. */
  latencyMs?: number
  record?: (entry: object) => void
}

const SEARCH_LATENCY_MS = 120
const PAGE = { liked: 50, playlists: 50, tracks: 100 }
const PER_KIND = 10

function page(all: Media[], size: number, cursor?: string): Page<Media> {
  const from = Number(cursor ?? 0)
  const next = from + size < all.length ? String(from + size) : undefined
  return { items: all.slice(from, from + size), next, total: all.length }
}

export function createFakeApi(library: Library, soloist: FakeSoloist, opts: FakeApiOptions = {}): SpotifyApi {
  async function call(extraMs = 0, signal?: AbortSignal): Promise<void> {
    const ms = (opts.latencyMs ?? 0) + extraMs
    if (ms) await Bun.sleep(ms)
    signal?.throwIfAborted()
    if (opts.loggedOut) throw new ApiError("login", "not logged in to Spotify")
    if (opts.rateLimited) {
      throw new ApiError("rate-limit", "Spotify 429: slow down", { status: 429, retryAfterMs: 30_000 })
    }
  }

  function find<T extends { media: Media }>(list: T[], uri: string): T {
    const found = list.find((x) => x.media.uri === uri)
    if (!found) throw new ApiError("not-found", `nothing at ${uri}`)
    return found
  }

  const playlist = (uri: string): Playlist => find(library.playlists, uri)

  function checkDevice(): void {
    if (!soloist.endpoints().length) throw new ApiError("not-found", "Spotify does not list the device")
    soloist.playback.setActive(true)
  }

  return {
    async search(query, signal) {
      await call(SEARCH_LATENCY_MS, signal)
      const q = query.trim().toLowerCase()
      if (!q) return []
      const match = (m: Media) => `${m.name} ${m.subtitle}`.toLowerCase().includes(q)
      const some = (list: Media[]) => list.filter(match).slice(0, PER_KIND)
      return [
        ...some(library.albums.flatMap((a) => a.tracks)),
        ...some(library.artists),
        ...some(library.albums.map((a) => a.media)),
        ...some(library.playlists.map((p) => p.media)),
      ]
    },
    async likedSongs(cursor) {
      await call()
      return page(library.liked, PAGE.liked, cursor)
    },
    async playlists(cursor) {
      await call()
      return page(library.playlists.map((p) => p.media), PAGE.playlists, cursor)
    },
    async playlistTracks(uri, cursor) {
      await call()
      return page(playlist(uri).tracks, PAGE.tracks, cursor)
    },
    async album(uri) {
      await call()
      return find(library.albums, uri)
    },
    async artist(uri) {
      await call()
      const media = library.artists.find((a) => a.uri === uri)
      if (!media) throw new ApiError("not-found", `nothing at ${uri}`)
      const albums = library.albums.filter((a) => a.media.artistUri === uri)
      return { media, songs: albums.flatMap((a) => a.tracks).slice(0, PER_KIND), albums: albums.map((a) => a.media) }
    },
    async createPlaylist(name) {
      await call()
      const trimmed = name.trim()
      if (!trimmed) throw new ApiError("other", "a playlist needs a name")
      const media: Media = {
        kind: "playlist",
        uri: `spotify:playlist:new${library.playlists.length}`,
        name: trimmed,
        subtitle: "you",
        editable: true,
      }
      library.playlists.unshift({ media, tracks: [] })
      library.byUri.set(media.uri, media)
      opts.record?.({ api: "createPlaylist", name: trimmed })
      return media
    },
    async addToPlaylist(playlistUri, trackUris) {
      await call()
      const target = playlist(playlistUri)
      if (!target.media.editable) throw new ApiError("permission", "Spotify 403: not your playlist", { added: 0 })
      target.tracks.push(...trackUris.flatMap((uri) => library.byUri.get(uri) ?? []))
      opts.record?.({ api: "addToPlaylist", playlist: target.media.name, uris: trackUris })
    },
    async playInContext({ contextUri, trackUri, deviceName, positionMs }) {
      await call()
      if (contextUri === LIKED_CONTEXT) throw new ApiError("other", `Spotify cannot start at a song inside ${contextUri}`)
      checkDevice()
      opts.record?.({ api: "playInContext", contextUri, trackUri, deviceName, positionMs })
      const tracks = library.tracksOf(contextUri)
      if (!tracks || !soloist.playback.playList(contextUri, tracks, trackUri)) {
        throw new ApiError("not-found", "that song is not there")
      }
      if (positionMs) soloist.playback.seek(positionMs)
    },
    async playContext({ contextUri, deviceName }) {
      await call()
      checkDevice()
      opts.record?.({ api: "playContext", contextUri, deviceName })
      const tracks = library.albums.filter((a) => a.media.artistUri === contextUri).flatMap((a) => a.tracks)
      if (!soloist.playback.playList(contextUri, tracks, tracks[0]?.uri)) throw new ApiError("not-found", "nothing to play")
    },
    async recentlyPlayed() {
      await call()
      const all = library.recentlyPlayed()
      return all
    },
    async topTracks() {
      await call()
      return library.topTracks()
    },
    async topArtists() {
      await call()
      return library.topArtists()
    },
    async playTracks({ trackUris, startUri, deviceName, positionMs }) {
      await call()
      checkDevice()
      opts.record?.({ api: "playTracks", count: trackUris.length, startUri, deviceName, positionMs })
      // like the real client: the list it sends begins at the chosen song
      const from = Math.max(0, startUri ? trackUris.indexOf(startUri) : 0)
      const tracks = trackUris.slice(from, from + 100).flatMap((uri) => library.byUri.get(uri) ?? [])
      if (!soloist.playback.playList(undefined, tracks, startUri)) {
        throw new ApiError("other", "there are no songs to play")
      }
      if (positionMs) soloist.playback.seek(positionMs)
    },
  }
}

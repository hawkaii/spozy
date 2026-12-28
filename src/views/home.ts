/** Home: what to hear now. One list, built from sections that each load on their own. */
import type { Media, Pin } from "../contracts"
import { LIKED_URI } from "./rows"

export const LIKED: Media = { kind: "playlist", uri: LIKED_URI, name: "Liked Songs", subtitle: "" }

/** How many rows a section may show. */
export const SECTION_ROWS = 5

export type HomeSection = { title: string; items: Media[] }

/** The same song only once, keeping the first time it was played. */
export function uniqueSongs(songs: readonly Media[], limit: number): Media[] {
  const seen = new Set<string>()
  const out: Media[] = []
  for (const song of songs) {
    if (seen.has(song.uri)) continue
    seen.add(song.uri)
    out.push(song)
    if (out.length === limit) break
  }
  return out
}

/** Albums and artists behind the recent songs, latest first, each only once. */
export function jumpBack(recent: readonly Media[], limit = SECTION_ROWS): Media[] {
  const out: Media[] = []
  const seen = new Set<string>()
  const add = (media: Media | undefined) => {
    if (!media || seen.has(media.uri)) return
    seen.add(media.uri)
    out.push(media)
  }
  for (const song of recent) {
    if (out.length >= limit) break
    if (song.albumUri && song.album) {
      add({
        kind: "album",
        uri: song.albumUri,
        name: song.album,
        subtitle: song.subtitle,
        artistUri: song.artistUri,
        artists: song.artists,
        coverUrl: song.coverUrl,
        year: song.year,
      })
    }
    const first = song.artists?.[0]
    if (song.artistUri) {
      add({
        kind: "artist",
        uri: song.artistUri,
        name: first?.name ?? song.subtitle.split(", ")[0] ?? song.subtitle,
        subtitle: "artist",
        artistUri: song.artistUri,
      })
    }
  }
  return out.slice(0, limit)
}

/** A pinned mix as a row. Its songs cannot be listed, so it only plays from its link. */
export const pinMedia = (pin: Pin): Media => ({
  kind: "playlist",
  uri: pin.uri,
  name: pin.name,
  subtitle: "pinned",
  pinned: true,
})

/** `spotify:playlist:ID`, or the same ID from an open.spotify.com link. */
export function parsePinLink(text: string): string | undefined {
  const value = text.trim()
  const uri = /^spotify:playlist:([A-Za-z0-9]+)$/.exec(value)
  if (uri) return value
  const link = /^(?:https?:\/\/)?(?:open\.)?spotify\.com\/(?:intl-[a-z]+\/)?playlist\/([A-Za-z0-9]+)(?:[/?#].*)?$/.exec(value)
  return link ? `spotify:playlist:${link[1]}` : undefined
}

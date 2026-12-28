/** A small invented music library. Deterministic, so tests can name things. */
import { join } from "node:path"
import type { Media } from "../contracts"

export type Album = { media: Media; tracks: Media[] }
export type Playlist = { media: Media; tracks: Media[] }
export type Library = {
  albums: Album[]
  artists: Media[]
  playlists: Playlist[]
  liked: Media[]
  byUri: Map<string, Media>
  /** Tracks of an album or playlist. */
  tracksOf(uri: string): Media[] | undefined
  /** Invented recent plays, newest first; one song is repeated to exercise de-dupe. */
  recentlyPlayed(): Media[]
  /** Invented top songs and artists for the last four weeks. */
  topTracks(): Media[]
  topArtists(): Media[]
}

export const BIG_PLAYLIST = "spotify:playlist:everything"
export const LIKED_CONTEXT = "spotify:user:demo:collection"

/** artist, albums as [title, song titles] */
const CATALOGUE: [string, [string, string[]][]][] = [
  ["Velvet Orrery", [
    ["Small Planets", ["Paper Satellites", "Slow Gravity", "Tin Moon", "Orbit Kitchen", "Apogee Blues"]],
    ["Clockwork Weather", ["Barometer", "Copper Rain", "The Long Forecast of an Unreasonably Patient Meteorologist (Extended Rooftop Version)"]],
  ]],
  ["Kestrel & the Lowtide", [
    ["Harbour Arithmetic", ["Salt Ledger", "Nine Buoys", "Ferry at Dusk", "Low Water Waltz"]],
  ]],
  ["夜明けの切符", [
    ["始発電車", ["改札の向こう", "青い自動販売機", "各駅停車のワルツ", "雨上がりのホーム"]],
  ]],
  ["🌙 Neon Moth 🌙", [
    ["Lamp Season ✨", ["Porch Light 💡", "Wingbeat 🦋", "3AM Snacks 🍜", "Glow"]],
  ]],
  ["مرآة الملح", [
    ["ليل الميناء", ["أغنية البحر", "نافذة زرقاء", "طريق الرمل"]],
  ]],
  ["Juniper Vale Assembly", [
    ["Field Notes", ["Hedgerow", "Lanterns for Ordinary Tuesdays", "Seed Catalogue", "Thistle"]],
    ["Winter Allotment", ["Frost Line", "Cold Frame", "Compost Hymn"]],
  ]],
  ["Otto Brindlewick", [
    ["Songs for a Borrowed Piano", ["Middle C Is Sticking", "Metronome", "Lodger's Nocturne"]],
  ]],
]

const slug = (n: number) => String(n).padStart(3, "0")

export function createLibrary(coverDir: string): Library {
  const albums: Album[] = []
  const artists: Media[] = []
  let songs = 0
  CATALOGUE.forEach(([artist, records], a) => {
    const artistUri = `spotify:artist:ar${slug(a)}`
    records.forEach(([title, names]) => {
      const id = `al${slug(albums.length)}`
      const coverUrl = join(coverDir, `${id}.png`)
      const uri = `spotify:album:${id}`
      const media: Media = { kind: "album", uri, name: title, subtitle: artist, artistUri, coverUrl, year: String(2016 + albums.length), albumType: title === "Winter Allotment" ? "single" : "album" }
      const tracks = names.map((name): Media => {
        const n = songs++
        return {
          kind: "track",
          uri: `spotify:track:t${slug(n)}`,
          name,
          subtitle: artist,
          album: title,
          albumUri: uri,
          artistUri,
          year: String(2016 + albums.length),
          durationMs: 150_000 + ((n * 37_000) % 150_000),
          coverUrl,
        }
      })
      albums.push({ media, tracks })
    })
    const cover = albums.find((al) => al.media.artistUri === artistUri)?.media.coverUrl
    artists.push({ kind: "artist", uri: artistUri, name: artist, subtitle: "artist", artistUri, coverUrl: cover })
  })

  const all = albums.flatMap((al) => al.tracks)
  const pick = (count: number, step: number, from = 0) =>
    Array.from({ length: count }, (_, i) => all[(from + i * step) % all.length]!)

  // the big one needs its own URIs, or every row would be the same few songs
  const huge = Array.from({ length: 5000 }, (_, i): Media => {
    const base = all[(i * 13) % all.length]!
    return { ...base, uri: `spotify:track:x${String(i).padStart(4, "0")}`, name: `${base.name} · take ${i + 1}` }
  })

  const playlist = (id: string, name: string, tracks: Media[], editable = true, owner = "you"): Playlist => ({
    media: {
      kind: "playlist",
      uri: `spotify:playlist:${id}`,
      name,
      subtitle: owner,
      coverUrl: tracks[0]?.coverUrl,
      editable,
    },
    tracks,
  })
  const playlists = [
    playlist("morning", "Morning Kettle", pick(12, 3)),
    playlist("desk", "Desk Weather", pick(18, 5, 2)),
    playlist("editorial", "Editor's Shelf", pick(9, 7, 4), false, "The Demo Gazette"),
    playlist("everything", "Everything, Ever", huge),
    playlist("long", "A playlist whose name goes on well past the width of any sensible sidebar", pick(6, 11, 1)),
    playlist("umi", "海辺のプレイリスト 🌊", pick(7, 2, 12)),
    playlist("empty", "Empty Shelf", []),
  ]

  // newest first; the first songs are what the tests play
  const liked = [...all, ...huge.slice(0, 180)]

  const byUri = new Map<string, Media>()
  for (const m of [...liked, ...huge, ...artists, ...albums.map((a) => a.media), ...playlists.map((p) => p.media)]) {
    byUri.set(m.uri, m)
  }

  // Home: a short, fixed history with one repeat so the de-dupe is visible in the demo.
  const recent = [all[16]!, all[15]!, all[13]!, all[16]!, all[12]!, all[10]!, all[8]!, all[5]!, all[3]!]
  const tops = [all[15]!, all[3]!, all[18]!, all[7]!, all[22]!]
  const topArtists = [artists[0]!, artists[3]!, artists[2]!, artists[1]!, artists[5]!]

  return {
    albums,
    artists,
    playlists,
    liked,
    byUri,
    recentlyPlayed: () => recent,
    topTracks: () => tops,
    topArtists: () => topArtists,
    tracksOf(uri) {
      if (uri === LIKED_CONTEXT) return liked
      return (
        playlists.find((p) => p.media.uri === uri)?.tracks ?? albums.find((a) => a.media.uri === uri)?.tracks
      )
    },
  }
}

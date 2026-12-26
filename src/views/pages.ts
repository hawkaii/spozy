/** What the main pane can show, and the way back. */
import type { Media, SpotifyApi } from "../contracts"
import type { MainView } from "./context"
import { List } from "./list"

export type Page = {
  view: MainView
  list: List
  /** Albums and artists: the details that arrive with their contents. */
  media?: Media
  /** Plain lyrics: the first line shown. */
  scroll: number
}

export const sameView = (a: MainView, b: MainView) =>
  a.type === b.type && ("media" in a ? a.media.uri : "") === ("media" in b ? b.media.uri : "")

export function createPage(view: MainView, api: SpotifyApi, changed: () => void): Page {
  const page = { view, scroll: 0, media: "media" in view ? view.media : undefined } as Page
  const fetch = () => {
    switch (view.type) {
      case "liked":
        return (cursor?: string) => api.likedSongs(cursor)
      case "playlist":
        return (cursor?: string) => api.playlistTracks(view.media.uri, cursor)
      case "album":
        return async () => {
          const { media, tracks } = await api.album(view.media.uri)
          page.media = media
          return { items: tracks, total: tracks.length }
        }
      case "artist":
        return async () => {
          const { media, songs, albums } = await api.artist(view.media.uri)
          page.media = media
          const of = (type: string) => albums.filter((a) => (a.albumType ?? "album") === type)
          const sections: [string, Media[]][] = [
            ["Songs", songs],
            ["Albums", of("album")],
            ["Singles and EPs", of("single")],
            ["Compilations", of("compilation")],
          ]
          const items: Media[] = []
          page.list.headings = []
          for (const [text, part] of sections) {
            if (part.length) page.list.headings.push({ at: items.length, text })
            items.push(...part)
          }
          return { items }
        }
      default:
        return undefined
    }
  }
  page.list = new List(changed, fetch())
  void page.list.load()
  return page
}

export function pageTitle(page: Page): string {
  switch (page.view.type) {
    case "home":
      return "Home"
    case "liked":
      return "Liked Songs"
    case "lyrics":
      return "Lyrics"
    default:
      return page.media?.name ?? ""
  }
}

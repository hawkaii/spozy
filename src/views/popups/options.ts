/** Everything you can do with one song, album, artist or playlist. */
import { copyText } from "../../clipboard"
import { keyLabel } from "../../actions/keys"
import type { Media } from "../../contracts"
import { LIKED_URI } from "../rows"
import { line, pad, plain } from "./draw"
import type { Host } from "./host"
import { matcher } from "./keys"
import { createList, LIST_IDS } from "./list"
import { openPanel, type Panel } from "./panel"

type Option = { key: string; label: string; run(): void }

/** open.spotify.com address of a Spotify URI, or undefined for things without one. */
export function linkOf(uri: string): string | undefined {
  const [, kind, id] = /^spotify:(track|album|artist|playlist|episode):([A-Za-z0-9]+)$/.exec(uri) ?? []
  return id && `https://open.spotify.com/${kind}/${id}`
}

export function artistsOf(media: Media): { name: string; uri: string }[] {
  if (media.artists?.length) return media.artists
  return media.artistUri ? [{ name: media.subtitle || "the artist", uri: media.artistUri }] : []
}

/** `play` plays it the way enter would, so an album or playlist carries on after it. */
export function openOptions(host: Host, media: Media, play?: () => void): void {
  if (host.has("options")) return
  const { ctx } = host
  const list = createList()
  const keys = matcher(ctx.actions, LIST_IDS)
  const main = mainOptions()
  let options = main
  let choosing = false
  let panel: Panel

  /** Leave the popups behind: the new page is under them. */
  function view(kind: "album" | "artist" | "playlist", target: Media): void {
    host.close("search")
    ctx.open({ type: kind, media: target })
  }

  function viewArtist(): void {
    const artists = artistsOf(media)
    const open = ({ name, uri }: { name: string; uri: string }) =>
      view("artist", { kind: "artist", uri, name, subtitle: "artist", artistUri: uri })
    if (artists.length === 1) return open(artists[0]!)
    choosing = true
    show(artists.map((artist, i) => ({ key: i < 9 ? `${i + 1}` : "", label: artist.name, run: () => open(artist) })))
  }

  async function copy(link: string): Promise<void> {
    await (host.opts.copy ?? ((text) => copyText(text, ctx.renderer.terminal)))(link)
    ctx.toast("Link copied", "success")
  }

  async function unpin(): Promise<void> {
    panel.close()
    const pins = ctx.settings.current().pins.filter((pin) => pin.uri !== media.uri)
    try {
      await ctx.settings.save({ pins })
      ctx.toast(`Unpinned “${media.name}” from Home`, "success")
    } catch (error) {
      ctx.fail(error)
    }
  }

  function mainOptions(): Option[] {
    const { kind } = media
    const link = linkOf(media.uri)
    const share: Option[] = link ? [{ key: "c", label: "Copy link", run: () => void copy(link) }] : []
    if (media.pinned) {
      return [
        { key: "p", label: "Play mix", run: () => (host.close("search"), void (play ? play() : ctx.playMedia(media))) },
        { key: "x", label: "Unpin from Home", run: () => void unpin() },
        ...share,
      ]
    }
    const artist: Option[] = artistsOf(media).length ? [{ key: "t", label: "View artist", run: viewArtist }] : []
    if (kind === "track" || kind === "episode") {
      const { albumUri } = media
      return [
        { key: "p", label: "Play now", run: play ?? (() => void ctx.playMedia(media)) },
        // Played by itself, a song is followed by similar ones: Spotify's autoplay.
        ...(kind === "track" ? [{ key: "r", label: "Play radio", run: () => (host.close("search"), void ctx.playMedia(media)) }] : []),
        ...(kind === "track" ? [{ key: "a", label: "Add to queue", run: () => void ctx.queueMedia([media]) }] : []),
        { key: "A", label: "Add to playlist", run: () => ctx.addToPlaylist([media]) },
        ...(albumUri
          ? [{ key: "b", label: "View album", run: () => view("album", { kind: "album", uri: albumUri, name: media.album ?? "Album", subtitle: media.subtitle, coverUrl: media.coverUrl }) }]
          : []),
        ...artist,
        ...share,
      ]
    }
    return [
      { key: "o", label: `Open ${media.uri === LIKED_URI ? "Liked Songs" : kind}`, run: () => (host.close("search"), void ctx.playMedia(media)) },
      ...(link ? [{ key: "p", label: `Play ${kind}`, run: () => (host.close("search"), void ctx.playAll(media)) }] : []),
      ...(kind === "album" ? artist : []),
      ...share,
    ]
  }

  function show(next: Option[]): void {
    options = next
    list.setCount(options.length)
    list.top()
    panel.redraw()
  }

  function run(option: Option | undefined): void {
    if (!option) return
    const before = options
    option.run()
    // Choosing an artist swaps the rows and stays open.
    if (options === before) panel.close()
  }

  list.setCount(options.length)
  panel = openPanel(host, {
    id: "options",
    title: () => (choosing ? "Which artist?" : media.name).slice(0, 34),
    width: 42,
    rows: Math.min(12, Math.max(options.length, artistsOf(media).length)),
    body({ width, height, s }) {
      const { start, end } = list.window(height)
      return options.slice(start, end).map((option, i) => {
        const active = start + i === list.index
        return line(width, [active ? "▸ " : "  ", s.accent], [pad(option.label, width - 4), active ? s.accent.bold : plain], [` ${option.key}`, s.muted])
      })
    },
    hints: () => [
      { key: "enter", label: "choose", keep: true },
      { key: "esc", label: choosing ? "back" : "close", keep: true },
    ],
    key(name) {
      if (name === "esc") {
        if (choosing) {
          choosing = false
          show(main)
        } else panel.close()
        return true
      }
      const letter = options.find((option) => option.key === keyLabel(name))
      if (letter) run(letter)
      else if (name === "enter") run(options[list.index])
      else {
        const { id } = keys.step(name)
        list.apply(id ?? (name === "down" ? "list.down" : name === "up" ? "list.up" : undefined), panel.size().height)
        panel.redraw()
      }
      return true
    },
  })
}

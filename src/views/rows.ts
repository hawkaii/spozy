/** Draw a List: only the visible rows are ever formatted. */
import type { StyleBuilder } from "./style"
import type { Media, Settings } from "../contracts"
import type { IconName } from "./context"
import type { List } from "./list"
import { column, pad, padStart, time, truncate, width } from "./text"

export type RowOptions = {
  width: number
  height: number
  style: StyleBuilder
  icons: Record<IconName, string>
  settings: Settings
  focused: boolean
  playing?: string
  paused?: boolean
  /** Hide the album column where every song shares it. */
  noAlbum?: boolean
  /** An artist's own page: the artist is known, so show albums and years instead. */
  onArtist?: boolean
}

export const LIKED_URI = "spozy:liked"

export function iconFor(media: Media, icons: Record<IconName, string>): string {
  if (media.uri === LIKED_URI) return icons.liked
  return media.kind === "episode" ? icons.track : icons[media.kind]
}

/** Name, artist and album columns in `room` cells. */
function body(media: Media, room: number, playing: boolean, opts: RowOptions): string {
  const { style } = opts
  const paint = (text: string) => (playing ? style.accent.bold(text) : text)
  const song = media.kind === "track" || media.kind === "episode"
  if (opts.onArtist) {
    if (!song || room < 30 || !media.album) return paint(column(media.name, room))
    const name = Math.floor(room * 0.58)
    return `${paint(column(media.name, name))} ${style.muted(column(media.album, room - name - 1))}`
  }
  if (!song) {
    const sub = media.kind === "album" || media.kind === "playlist" ? media.subtitle : ""
    if (!sub || room < 36) return paint(column(media.name, room))
    const name = Math.floor(room * 0.6)
    return `${paint(column(media.name, name))} ${style.muted(column(sub, room - name - 1))}`
  }
  if (room < 30) return paint(column(media.name, room))
  if (room >= 64 && !opts.noAlbum && media.album) {
    const name = Math.floor(room * 0.4)
    const artist = Math.floor(room * 0.3)
    const album = room - name - artist - 2
    return `${paint(column(media.name, name))} ${style.muted(column(media.subtitle, artist))} ${style.muted(column(media.album, album))}`
  }
  const name = Math.floor(room * 0.58)
  return `${paint(column(media.name, name))} ${style.muted(column(media.subtitle, room - name - 1))}`
}

function row(media: Media, index: number, list: List, opts: RowOptions): string {
  const { style, icons } = opts
  const playing = media.uri === opts.playing
  const marked = list.marks.has(media.uri)
  const selected = index === list.cursor
  const pointer = selected ? (opts.focused ? style.primary("▌") : style.muted("›")) : " "
  const mark = marked
    ? style.success(icons.marked)
    : playing
      ? style.accent(opts.paused ? icons.paused : icons.playing)
      : style.muted(iconFor(media, icons))
  const icon = pad(mark, 2)
  const right = media.durationMs !== undefined ? time(media.durationMs) : opts.onArtist ? media.year : undefined
  const duration = right && opts.width >= 24 ? right : ""
  const tail = duration ? ` ${style.muted(padStart(duration, 5))}` : ""
  const room = Math.max(0, opts.width - 3 - width(tail))
  const line = `${pointer}${icon}${body(media, room, playing, opts)}${tail}`
  return selected && opts.focused ? style.selection(line) : line
}

export function drawList(list: List, opts: RowOptions): string[] {
  return list.window(opts.height).map((entry) => {
    if ("heading" in entry) return opts.style.muted.bold(truncate(entry.heading, opts.width))
    return row(list.items[entry.index]!, entry.index, list, opts)
  })
}

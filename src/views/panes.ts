/** The library, main and queue panes, side by side. */
import type { StyleBuilder } from "./style"
import type { Lyrics, Media, PaneName, Settings } from "../contracts"
import type { IconName } from "./context"
import { CAT, LOGO, WIDTH } from "../logo"
import { frame, innerSize } from "./chrome"
import { DETAIL_ROWS, type Layout } from "./layout"
import { GLIMPSE_ROWS, type SectionList } from "./home"
import type { List } from "./list"
import type { Model } from "./model"
import { pageTitle, type Page } from "./pages"
import { problem } from "./problems"
import { drawList, iconFor } from "./rows"
import { connectionStatus } from "./status"
import { centre, column, pad, padStart, time, truncate, width, wrap } from "./text"

export type PaneContext = {
  model: Model
  settings: Settings
  style: StyleBuilder
  icons: Record<IconName, string>
  spinner: string
  lyrics: Lyrics | undefined
  /** Index of the lyric being sung, or -1. */
  lyricLine: number
  lyricsState: "loading" | "ready" | "none"
  focused: PaneName | undefined
  keyFor: (action: string) => string | undefined
}

export const PHOTO = { width: 8, height: 4 }

/** Whether an artist page has room for its header, and for a photo in it. */
export function artistHeader(size: { width: number; height: number }, settings: Settings) {
  const shown = size.height >= 14 && size.width >= 36
  return { shown, photo: shown && settings.look.artSize !== "off" }
}

type Size = { width: number; height: number }

/** A centred block for loading, empty and error states. */
function message(size: Size, lines: string[]): string[] {
  const top = Math.max(0, Math.floor((size.height - lines.length) / 3))
  return [...Array<string>(top).fill(""), ...lines.map((line) => centre(line, size.width))]
}

function notice(ctx: PaneContext, size: Size, title: string, hint: string, bad = false): string[] {
  const { style, icons } = ctx
  const head = bad ? `${icons.error} ${title}` : title
  return message(size, [
    ...wrap(head, size.width).map((line) => (bad ? style.error(line) : style.bold(line))),
    ...wrap(hint, size.width).map((line) => style.muted(line)),
  ])
}

function failed(ctx: PaneContext, size: Size, error: unknown): string[] {
  const { message: title, hint } = problem(error)
  return [...notice(ctx, size, title, hint, true), centre(ctx.style.muted("press enter to try again"), size.width)]
}

const loading = (ctx: PaneContext, size: Size) => message(size, [ctx.style.muted(`${ctx.spinner} Loading…`)])

function songs(ctx: PaneContext, list: List, size: Size, name: PaneName, noAlbum = false): string[] {
  const track = ctx.model.player.state.track()
  return drawList(list, {
    ...size,
    style: ctx.style,
    icons: ctx.icons,
    settings: ctx.settings,
    focused: ctx.focused === name,
    playing: track?.uri,
    paused: ctx.model.player.state.status() === "paused",
    noAlbum,
    onArtist: name === "main" && ctx.model.page().view.type === "artist",
  })
}

/** A list with its loading, empty and error states. */
function listBody(ctx: PaneContext, list: List, size: Size, name: PaneName, empty: [string, string], noAlbum = false) {
  if (list.items.length === list.head.length) {
    const extra = { width: size.width, height: size.height - list.head.length }
    const head = list.head.length ? songs(ctx, list, { ...size, height: list.head.length }, name) : []
    if (list.error) return [...head, ...failed(ctx, extra, list.error)]
    if (list.loading) return [...head, ...loading(ctx, extra)]
    return [...head, ...notice(ctx, extra, empty[0], empty[1])]
  }
  const footer = list.error
    ? ctx.style.error(truncate(`${ctx.icons.error} ${problem(list.error).message} · enter retries`, size.width))
    : list.loading
      ? ctx.style.muted(`${ctx.spinner} Loading more…`)
      : undefined
  const height = size.height - (footer ? 1 : 0)
  const rows = songs(ctx, list, { width: size.width, height }, name, noAlbum)
  if (!footer) return rows
  return [...rows, ...Array<string>(Math.max(0, height - rows.length)).fill(""), footer]
}

function greeting(hour: number): string {
  return hour < 5 ? "Good night" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening"
}

/** Fill Home's empty rows, with a quiet logo in the corner when there is plenty of room. */
function quietLogo({ style, settings }: PaneContext, size: Size): string[] {
  const rows = Array<string>(Math.max(0, size.height)).fill("")
  // three rows of air above it, so it never crowds the list
  if (settings.look.icons === "ascii" || size.height < LOGO.length + 4 || size.width < WIDTH + 12) return rows
  const indent = " ".repeat(size.width - WIDTH - 1)
  // solid blocks look heavier than text: "muted" alone would be too loud
  const quiet = style.comment.dim
  const art = LOGO.map((text) => {
    const cat = text.slice(CAT.from, CAT.to + 1)
    return indent + quiet(text.slice(0, CAT.from)) + (text === LOGO[0] ? quiet(cat) : style.primary(cat)) + quiet(text.slice(CAT.to + 1))
  })
  return [...rows.slice(0, -LOGO.length - 1), ...art, ""]
}

function home(ctx: PaneContext, size: Size): string[] {
  const { style } = ctx
  const { model } = ctx
  const state = model.player.state
  const status = connectionStatus(state.connection(), state.loggedIn(), state.deviceName())
  const top = [style.bold(truncate(greeting(new Date().getHours()), size.width))]
  if (status) {
    const title = status.busy ? `${ctx.spinner} ${status.title}` : status.title
    top.push(...wrap(title, size.width).map((l) => (status.bad ? style.error(l) : style.warn(l))))
    top.push(...wrap(status.hint, size.width).map((l) => style.muted(l)))
  }
  top.push("")
  const hint = truncate("/ search   enter open   space menu   ? help", size.width)
  const height = Math.max(1, size.height - top.length - 2)
  const list = model.home
  const needsLogin = model.homeNeedsLogin()
  let body: string[]
  if (list.error) body = failed(ctx, { width: size.width, height }, list.error)
  else if (!list.sections.length && (model.homeLoading() || !list.loaded)) body = loading(ctx, { width: size.width, height })
  else if (!list.sections.length) {
    body = needsLogin
      ? wrap("Run spozy login to see what you have been playing", size.width).map((l) => style.muted(l))
      : notice(ctx, { width: size.width, height }, "Nothing here yet", "Play songs in Spotify and they show up here")
  } else {
    const rows = homeRows(ctx, list, { width: size.width, height: needsLogin ? Math.max(1, height - 2) : height })
    body = needsLogin ? [...rows, "", ...wrap("Run spozy login to see what you have been playing", size.width).map((l) => style.muted(l))] : rows
  }
  const filler = quietLogo(ctx, { width: size.width, height: size.height - top.length - body.length - 1 })
  return [...top, ...body, ...filler, style.muted(hint)]
}

/** Home's headings and the rows of its open section. */
function homeRows(ctx: PaneContext, list: SectionList, size: Size): string[] {
  const { style, icons } = ctx
  const focused = ctx.focused === "main"
  const playing = ctx.model.player.state.track()?.uri
  const paused = ctx.model.player.state.status() === "paused"
  return list.window(size.height).map((row) => {
    if (row.kind === "heading") {
      const mark = row.selected ? (focused ? style.primary("▌") : style.muted("›")) : " "
      const arrow = row.open ? "▾" : "▸"
      const text = truncate(row.text, Math.max(0, size.width - 3))
      const line = `${mark} ${arrow} ${row.open ? style.primary.bold(text) : style.muted.bold(text)}`
      return row.selected && focused ? style.selection(line) : line
    }
    const media = list.items[row.index]!
    const marked = list.marks.has(media.uri)
    const pointer = row.selected ? (focused ? style.primary("▌") : style.muted("›")) : " "
    const icon = marked
      ? style.success(icons.marked)
      : media.uri === playing
        ? style.accent(paused ? icons.paused : icons.playing)
        : style.muted(iconFor(media, icons))
    const name = column(media.name, Math.floor((size.width - 5) * 0.6))
    const room = Math.max(0, size.width - 5 - width(name))
    const line = `${pointer}  ${pad(icon, 2)}${name} ${style.muted(column(media.subtitle, room))}`
    return row.selected && focused ? style.selection(line) : line
  })
}

function subtitle(page: Page): string {
  const { list, view, media } = page
  if (!list.loaded) return view.type === "liked" ? "" : (media?.subtitle ?? "")
  const total = list.total ?? list.items.length
  const some = (n: number, noun: string) => (n ? `${n} ${noun}${n === 1 ? "" : "s"}` : "")
  if (view.type === "artist") {
    const records = list.items.filter((m) => m.kind === "album")
    const singles = records.filter((m) => m.albumType === "single").length
    return [some(records.length - singles, "album"), some(singles, "single")].filter(Boolean).join(" · ")
  }
  const count = `${total} song${total === 1 ? "" : "s"}`
  const owner = view.type === "playlist" || view.type === "album" ? media?.subtitle : ""
  return [owner, count].filter(Boolean).join(" · ")
}

const EMPTY: Record<string, [string, string]> = {
  liked: ["No liked songs yet", "Like songs in Spotify and they show up here"],
  playlist: ["This playlist is empty", "Press A on a song to add it"],
  album: ["This album has no songs", "ctrl-o goes back"],
  artist: ["No music found", "ctrl-o goes back"],
}

function collection(ctx: PaneContext, page: Page, size: Size): string[] {
  const { style } = ctx
  const list = page.list
  const sub = truncate(subtitle(page), size.width - 12)
  const position = list.items.length ? `${list.cursor + 1}/${list.total ?? list.items.length}` : ""
  const marked = list.marks.size ? `${list.marks.size} marked  ` : ""
  const right = marked + position
  const head = style.muted(sub) + padStart(style.muted(right), size.width - width(sub))
  if (page.view.type === "artist" && artistHeader(size, ctx.settings).shown) {
    const left = artistHeader(size, ctx.settings).photo ? PHOTO.width + 2 : 0
    const room = size.width - left
    const hints = [["page.play", "play artist"], ["song.options", "options"], ["nav.back", "back"]] as const
    const keys = hints.flatMap(([id, label]) => (ctx.keyFor(id) ? [`${ctx.keyFor(id)} ${label}`] : [])).join("   ")
    const text = [
      style.primary.bold(truncate(page.media?.name ?? "", room)),
      style.muted(truncate(list.loaded ? sub : "artist", room - 12)),
      style.muted(truncate(keys, room)),
      "",
    ]
    text[1] += padStart(style.muted(right), room - width(text[1]!))
    const top = [...text.map((row) => " ".repeat(left) + row), ""]
    return [...top, ...listBody(ctx, list, { width: size.width, height: size.height - top.length }, "main", EMPTY.artist!)]
  }
  const body = listBody(ctx, list, { width: size.width, height: size.height - 2 }, "main", EMPTY[page.view.type]!, page.view.type === "album")
  return [head, "", ...body]
}

function lyrics(ctx: PaneContext, page: Page, size: Size): string[] {
  const { style } = ctx
  const track = ctx.model.player.state.track()
  if (!ctx.settings.lyrics) return notice(ctx, size, "Lyrics are turned off", "Turn them on in settings: space s")
  if (!track) return notice(ctx, size, "Nothing playing", "Play a song to see its lyrics")
  if (ctx.lyricsState === "loading") return loading(ctx, size)
  const synced = ctx.lyrics?.synced ?? []
  if (synced.length) {
    const rows: { text: string; current: boolean }[] = []
    synced.forEach((line, i) => {
      for (const text of wrap(line.text || "♪", size.width)) rows.push({ text, current: i === ctx.lyricLine })
    })
    const at = rows.findIndex((r) => r.current)
    const start = Math.max(0, Math.min(at - Math.floor(size.height / 2), rows.length - size.height))
    return rows
      .slice(start, start + size.height)
      .map((r) => centre(r.current ? style.primary.bold(r.text) : style.muted(r.text), size.width))
  }
  const plain = ctx.lyrics?.plain?.split("\n").flatMap((line) => (line.trim() ? wrap(line, size.width) : [""]))
  if (!plain?.length) return notice(ctx, size, "No lyrics for this song", "Not every song has them")
  page.scroll = Math.max(0, Math.min(page.scroll, plain.length - size.height))
  return plain.slice(page.scroll, page.scroll + size.height).map((line) => centre(line, size.width))
}

function mainBody(ctx: PaneContext, size: Size): string[] {
  const page = ctx.model.page()
  if (page.view.type === "home") return home(ctx, size)
  if (page.view.type === "lyrics") return lyrics(ctx, page, size)
  return collection(ctx, page, size)
}

function paneBody(ctx: PaneContext, name: PaneName, size: Size): { title: string; rows: string[] } {
  const { library, queue } = ctx.model
  if (name === "library") {
    return { title: "Library", rows: listBody(ctx, library, size, name, ["No playlists yet", "Press A on a song"]) }
  }
  if (name === "queue") {
    const rows = listBody(ctx, queue, size, name, ["The queue is empty", "Press a on a song to queue it"], true)
    return { title: "Queue", rows }
  }
  return { title: pageTitle(ctx.model.page()), rows: mainBody(ctx, size) }
}

function facts(media: Media): string[] {
  const { kind, durationMs, year } = media
  if (kind === "track" || kind === "episode") {
    return [media.subtitle, media.album ?? "", [durationMs === undefined ? "" : time(durationMs), year].filter(Boolean).join(" · ")]
  }
  const what = kind === "album" ? (media.albumType ?? kind) : kind
  return [kind === "artist" ? "" : media.subtitle, [what, year].filter(Boolean).join(" · ")]
}

/** The highlighted row, large. The picture itself is drawn by its own layer. */
function details(ctx: PaneContext, size: Size, artHeight: number): string[] {
  const section = ctx.model.glimpse()
  if (section) {
    // A heading on Home: the first few rows of what it would open. No art, so the whole box is text.
    const [title = "", ...rest] = glimpseLines(section.title, section.items, ctx.icons)
    return [
      ctx.style.bold(truncate(title, size.width)),
      ...rest.map((line) => ctx.style.muted(truncate(line, size.width))),
    ].slice(0, Math.max(1, size.height))
  }
  const media = ctx.model.hovered()
  const top = Array<string>(artHeight ? artHeight + 1 : 0).fill("")
  if (artHeight && media && !media.coverUrl) {
    top[Math.floor(artHeight / 2)] = centre(ctx.style.muted(iconFor(media, ctx.icons)), size.width)
  }
  if (!media) return [...top, centre(ctx.style.muted("Nothing selected"), size.width)]
  const lines = wrap(media.name, size.width)
  const name = lines.length > 2 ? [lines[0]!, truncate(lines.slice(1).join(" "), size.width)] : lines
  const [first = "", ...rest] = facts(media).filter(Boolean)
  const text = [
    ...name.map((l) => ctx.style.bold(l)),
    ctx.style.accent(truncate(first, size.width)),
    ...rest.map((l) => ctx.style.muted(truncate(l, size.width))),
  ]
  return [...top, ...text.slice(0, DETAIL_ROWS).map((l) => centre(l, size.width))]
}

/** The heading and its first few rows, as text lines: `icon name`, then `+N more`. */
export function glimpseLines(title: string, items: readonly Media[], icons: Record<IconName, string>): string[] {
  const shown = items.slice(0, GLIMPSE_ROWS).map((media) => `${iconFor(media, icons)} ${media.name}`)
  const more = items.length - Math.min(items.length, GLIMPSE_ROWS)
  return [title, ...shown, ...(more > 0 ? [`+${more} more`] : [])]
}

export function drawPanes(ctx: PaneContext, layout: Layout): string[] {
  const columns = layout.panes.map(({ name, width: paneWidth }) => {
    const { settings, style } = ctx
    const box = (outer: number, focused: boolean, body: (size: Size) => { title: string; rows: string[] }) => {
      const { title, rows } = body(innerSize(paneWidth, outer, settings))
      return frame(rows, { width: paneWidth, height: outer, title, focused, settings, style })
    }
    const above = name === "queue" ? layout.details : undefined
    const pane = box(layout.bodyHeight - (above?.height ?? 0), ctx.focused === name, (size) => paneBody(ctx, name, size))
    if (!above) return pane
    return [...box(above.height, false, (size) => ({ title: "Details", rows: details(ctx, size, above.artHeight) })), ...pane]
  })
  return Array.from({ length: layout.bodyHeight }, (_, i) => columns.map((rows) => rows[i] ?? "").join(""))
}

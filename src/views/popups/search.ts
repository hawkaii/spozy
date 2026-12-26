/** Search Spotify. Vim-like: a text field, then a result list with the song keys. */
import type { Media } from "../../contracts"
import { cacheCover } from "../../covers"
import { duration, line, pad, widthOf, type Seg, type Style, plain } from "./draw"
import type { Host } from "./host"
import { iconsOf } from "./icons"
import { keyFor, matcher } from "./keys"
import { createList, LIST_IDS } from "./list"
import { openOptions } from "./options"
import { openPanel, type Area, type Panel } from "./panel"
import { createPreview } from "../preview"

const SIDE = 20
const TABS = ["All", "Songs", "Artists", "Albums", "Playlists"] as const
/** All tabs plus a result count. Narrower, only the current tab shows. */
const TABS_MIN = 58

const tabOf = (m: Media): (typeof TABS)[number] =>
  m.kind === "artist" ? "Artists" : m.kind === "album" ? "Albums" : m.kind === "playlist" ? "Playlists" : "Songs"

export const isSong = (m: Media) => m.kind === "track" || m.kind === "episode"

type Failure = { login: boolean; message: string }

export function openSearch(host: Host): void {
  if (host.has("search")) return
  const { ctx } = host
  const cover = host.opts.cover ?? cacheCover
  const list = createList()
  const keys = matcher(ctx.actions, ["song.play", "song.queue", "song.addToPlaylist", "song.mark", "song.options", ...LIST_IDS, "app.search"])
  const marked = new Map<string, Media>()

  /** Everything found, and the part the current tab shows. */
  let found: Media[] = []
  let results: Media[] = []
  let tab: (typeof TABS)[number] = "All"
  /** The query `results` or `failure` belong to. */
  let shown = ""
  let loading = false
  let failure: Failure | undefined
  let playWhenReady = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let request: AbortController | undefined
  let panel: Panel

  const current = () => results[list.index]
  const chosen = () => (marked.size ? [...marked.values()] : current() ? [current()!] : [])

  function changed(): void {
    preview.show(current()?.coverUrl)
    panel.redraw()
  }

  function setResults(next: Media[]): void {
    found = next
    results = tab === "All" ? found : found.filter((m) => tabOf(m) === tab)
    list.setCount(results.length)
    list.top()
  }

  function changeTab(step: 1 | -1): boolean {
    tab = TABS[(TABS.indexOf(tab) + step + TABS.length) % TABS.length]!
    setResults(found)
    changed()
    return true
  }

  function stop(): void {
    clearTimeout(timer)
    request?.abort()
    request = undefined
  }

  async function run(query: string): Promise<void> {
    stop()
    const own = (request = new AbortController())
    loading = true
    changed()
    let next: Media[] = []
    let error: Failure | undefined
    try {
      next = await ctx.api.search(query, own.signal)
    } catch (thrown) {
      const { kind, message } = thrown as { kind?: string; message?: string }
      error = { login: kind === "login", message: message ?? String(thrown) }
    }
    if (own.signal.aborted || request !== own) return
    request = undefined
    loading = false
    setResults(next)
    failure = error
    shown = query
    changed()
    if (playWhenReady) {
      playWhenReady = false
      play()
    }
  }

  function change(value: string): void {
    const query = value.trim()
    playWhenReady = false
    stop()
    if (!query) {
      setResults([])
      marked.clear()
      shown = ""
      loading = false
      failure = undefined
      return changed()
    }
    if (query === shown && !failure) {
      loading = false
      return changed()
    }
    loading = true
    timer = setTimeout(() => void run(query), host.opts.debounceMs ?? 180)
    changed()
  }

  function play(): void {
    const media = current()
    if (!media) return
    panel.close()
    if (isSong(media)) void ctx.playMedia(media)
    else ctx.open({ type: media.kind as "album" | "artist" | "playlist", media })
  }

  /** Enter never acts on the results of an older query. */
  function accept(): void {
    const query = panel.value().trim()
    if (!query) return
    if (query === shown && !failure) return play()
    playWhenReady = true
    // A request in flight is for this query; otherwise skip the debounce.
    if (!request) void run(query)
  }

  function songs(): Media[] | undefined {
    const found = chosen().filter(isSong)
    if (found.length) return found
    if (current()) ctx.toast("Only songs can be added", "info")
  }

  function act(id: string | undefined): boolean {
    if (id === "song.play") accept()
    else if (id === "song.queue") {
      const found = songs()
      if (found) {
        marked.clear()
        void ctx.queueMedia(found)
      }
    } else if (id === "song.addToPlaylist") {
      const found = songs()
      if (found) {
        marked.clear()
        ctx.addToPlaylist(found)
      }
    } else if (id === "song.mark") {
      const media = current()
      if (media && !marked.delete(media.uri)) {
        if (isSong(media)) marked.set(media.uri, media)
        else ctx.toast("Only songs can be marked", "info")
      }
    } else if (id === "song.options") {
      const media = current()
      if (media) openOptions(host, media, isSong(media) ? play : undefined)
    } else if (!list.apply(id, panel.size().height)) return false
    changed()
    return true
  }

  function key(name: string, typing: boolean): boolean {
    if (name === "tab" || name === "shift-tab") return changeTab(name === "tab" ? 1 : -1)
    if (name === "esc") {
      if (typing) panel.typing(false)
      else panel.close()
      return true
    }
    if (typing) {
      if (name === "enter") accept()
      else if (name === "down" || name === "ctrl-n") act("list.down")
      else if (name === "up" || name === "ctrl-p") act("list.up")
      else return act(keys.typing(name))
      return true
    }
    const { id, pending } = keys.step(name)
    if (pending) return true
    if (id === "app.search" || (!id && name === "i")) panel.typing(true)
    else if (!act(id)) {
      if (name === "down") act("list.down")
      else if (name === "up") act("list.up")
      else if (name === "enter") accept()
    }
    return true
  }

  function status(s: Style, width: number): string {
    const tabs: Seg[] =
      width < TABS_MIN
        ? [["‹ ", s.muted], [tab, s.accent.bold], [" ›", s.muted]]
        : TABS.map((name) => (name === tab ? [`[${name}]`, s.accent.bold] : [` ${name} `, s.muted]))
    const count = results.length ? `${results.length} result${results.length === 1 ? "" : "s"}` : ""
    const marks = marked.size ? `${count ? " · " : ""}${marked.size} marked` : ""
    const right: Seg[] = loading ? [["Searching…", s.info]] : failure || !shown ? [] : [[count, s.comment], [marks, s.accent]]
    const size = (segs: Seg[]) => segs.reduce((sum, seg) => sum + widthOf(typeof seg === "string" ? seg : seg[0]), 0)
    return line(width, ...tabs, " ".repeat(Math.max(1, width - size(tabs) - size(right))), ...right)
  }

  function row(s: Style, media: Media, active: boolean, width: number): string {
    const icons = iconsOf(ctx.settings.current())
    const right = isSong(media) ? duration(media.durationMs) : media.kind
    const mark = marked.has(media.uri) ? icons.marked : " "
    const tail = right ? widthOf(right) + 2 : 0
    const room = Math.max(0, width - 5 - tail)
    const sub = media.subtitle
    let title = widthOf(media.name)
    if (sub) title = Math.min(title, Math.max(room - widthOf(sub) - 2, Math.ceil(room * 0.6)))
    title = Math.min(title, room)
    const rest = room - title
    const segs: Seg[] = [
      [active ? "▸" : " ", s.accent],
      [mark, s.success],
      [`${icons[media.kind === "episode" ? "track" : media.kind]} `, s.muted],
      [pad(media.name, title), active ? s.accent.bold : plain],
      [rest > 2 ? `  ${pad(sub, rest - 2)}` : " ".repeat(rest), s.comment],
      [tail ? `  ${right}` : "", s.muted],
    ]
    return line(width, ...segs)
  }

  function message(s: Style, width: number): string[] {
    if (failure?.login) {
      return [line(width, ["Not logged in to Spotify.", s.warn]), line(width, ["Run `bun run login`, then search again.", s.comment])]
    }
    if (failure) {
      return [line(width, ["Search failed.", s.error]), line(width, [failure.message, s.comment]), line(width, ["Press enter to try again.", s.comment])]
    }
    if (loading) return []
    if (shown) {
      const what = found.length ? tab.toLowerCase() : "results"
      return [line(width, [`No ${what} for “${shown}”.`, s.comment])]
    }
    return [line(width, ["Type to find songs, albums,", s.comment]), line(width, ["artists and playlists.", s.comment])]
  }

  function body({ width, full, height, s }: Area): string[] {
    const head = status(s, full)
    if (!results.length || failure) return [head, ...message(s, width)]
    const { start, end } = list.window(height - 1)
    return [head, ...results.slice(start, end).map((media, i) => row(s, media, start + i === list.index, width))]
  }

  const sideWidth = (inner: number, height: number) =>
    inner >= 70 && height > SIDE / 2 && ctx.settings.current().look.artSize !== "off" ? SIDE : 0

  const preview = createPreview(ctx, { size: () => ({ width: SIDE, height: SIDE / 2 }), load: cover })

  panel = openPanel(host, {
    id: "search",
    title: () => "Search",
    width: 96,
    rows: 16,
    typing: true,
    input: { placeholder: () => "Songs, albums, artists, playlists…", change },
    body,
    side: {
      node: preview.node,
      // Below the tabs.
      top: 1,
      shown: preview.shown,
      setRoom: preview.setRoom,
      width: sideWidth,
    },
    hints: (typing) => {
      const of = (id: string) => keyFor(ctx.actions, id)
      if (typing) {
        return [
          { key: "tab", label: "filter" },
          { key: "↑↓", label: "move" },
          { key: "enter", label: "play", keep: true },
          { key: "esc", label: "results", keep: true },
        ]
      }
      return [
        { key: of("song.play"), label: "play" },
        { key: of("song.queue"), label: "queue" },
        { key: of("song.addToPlaylist"), label: "add" },
        { key: of("song.options"), label: "options" },
        { key: of("song.mark"), label: "mark" },
        { key: "tab", label: "filter" },
        { key: of("app.search") ?? "i", label: "type" },
        { key: "esc", label: "close", keep: true },
      ]
    },
    key,
    closed() {
      stop()
      preview.stop()
    },
  })
}

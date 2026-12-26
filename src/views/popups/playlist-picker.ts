/** Add songs to a playlist: a new one, the last used, or any you can edit. */
import type { Media } from "../../contracts"
import { line, plain } from "./draw"
import type { Host } from "./host"
import { iconsOf } from "./icons"
import { matcher } from "./keys"
import { createList, LIST_IDS } from "./list"
import { openPanel, type Area, type Panel } from "./panel"
import { isSong } from "./search"

const MAX_PAGES = 100

type Row = { create: true } | { create?: false; playlist: Media; last: boolean }

export function createPlaylistPicker(host: Host) {
  const { ctx } = host
  /** Kept while the app runs; settings have no field for it. */
  let lastUsed: string | undefined

  return function open(media: readonly Media[]): void {
    const songs = media.filter(isSong)
    if (!songs.length) return ctx.toast("Only songs can be added to a playlist", "info")

    const list = createList()
    const keys = matcher(ctx.actions, LIST_IDS)
    let playlists: Media[] = []
    let rows: Row[] = [{ create: true }]
    let loading = true
    let failed: string | undefined
    let naming = false
    let busy: string | undefined
    let query = ""
    let moved = false
    let panel: Panel

    const what = songs.length === 1 ? songs[0]!.name : `${songs.length} songs`
    const count = (n: number) => `${n} song${n === 1 ? "" : "s"}`

    function filter(): void {
      const words = query.toLowerCase().split(/\s+/).filter(Boolean)
      const found = playlists
        .filter((p) => words.every((w) => p.name.toLowerCase().includes(w)))
        .sort((a, b) => Number(b.uri === lastUsed) - Number(a.uri === lastUsed))
      rows = [{ create: true }, ...found.map((playlist) => ({ playlist, last: playlist.uri === lastUsed }))]
      list.setCount(rows.length)
    }

    /** Start on the best match, not on "New playlist". */
    function aim(): void {
      const first = rows[1]
      list.top()
      if (first && !first.create && (query || first.last)) list.set(1)
    }

    async function load(): Promise<void> {
      loading = true
      failed = undefined
      playlists = []
      panel.redraw()
      const seen = new Set<string>()
      let cursor: string | undefined
      try {
        for (let page = 0; page < MAX_PAGES; page++) {
          const { items, next } = await ctx.api.playlists(cursor)
          if (panel.closed) return
          for (const p of items) {
            if (p.editable === false || seen.has(p.uri)) continue
            seen.add(p.uri)
            playlists.push(p)
          }
          const held = rows[list.index]
          if (!naming) filter()
          if (!moved) aim()
          else if (held && !held.create) list.set(rows.findIndex((r) => !r.create && r.playlist.uri === held.playlist.uri))
          panel.redraw()
          if (!next) break
          cursor = next
        }
      } catch (error) {
        if (panel.closed) return
        failed = (error as Error).message
      }
      loading = false
      panel.redraw()
    }

    async function add(playlist: Media): Promise<void> {
      busy = `Adding to ${playlist.name}…`
      panel.redraw()
      try {
        await ctx.api.addToPlaylist(playlist.uri, songs.map((s) => s.uri))
        lastUsed = playlist.uri
        ctx.toast(`Added ${songs.length === 1 ? what : count(songs.length)} to ${playlist.name}`, "success")
        panel.close()
      } catch (error) {
        const { added, message } = error as { added?: number; message: string }
        if (added) {
          // Retrying would add the first ones twice, so close.
          lastUsed = playlist.uri
          ctx.toast(`Added only ${added} of ${count(songs.length)} to ${playlist.name}: ${message}`, "error")
          panel.close()
        } else ctx.fail(error)
      }
      busy = undefined
      panel.redraw()
    }

    function setNaming(on: boolean): void {
      naming = on
      panel.setValue(on ? query : "")
      if (!on) {
        query = ""
        filter()
        aim()
      }
      panel.redraw()
    }

    async function create(name: string): Promise<void> {
      busy = `Creating ${name}…`
      panel.redraw()
      let playlist: Media
      try {
        playlist = await ctx.api.createPlaylist(name)
      } catch (error) {
        busy = undefined
        ctx.fail(error)
        return panel.redraw()
      }
      // Listed from now on, so a failed add can be retried without making a second one.
      playlists.unshift(playlist)
      lastUsed = playlist.uri
      if (panel.closed) return void ctx.toast(`Created ${name}, but no songs were added`, "info")
      setNaming(false)
      await add(playlist)
    }

    function accept(): void {
      if (naming) {
        const name = panel.value().trim()
        if (name) void create(name)
        return
      }
      const row = rows[list.index]
      if (!row) return
      if (row.create) setNaming(true)
      else void add(row.playlist)
    }

    function key(name: string): boolean {
      if (name === "esc") {
        if (naming && !busy) setNaming(false)
        else panel.close()
        return true
      }
      if (busy) return true
      if (name === "enter") accept()
      else if (naming) return false
      else {
        const id = name === "down" || name === "ctrl-n" ? "list.down" : name === "up" || name === "ctrl-p" ? "list.up" : keys.typing(name)
        if (!list.apply(id, panel.size().height)) {
          // With no playlist left to load, enter retries through the row below.
          if (name === "ctrl-r" && failed) void load()
          else return false
        }
        moved = true
        panel.redraw()
      }
      return true
    }

    function body({ width, height, s }: Area): string[] {
      const status = busy
        ? line(width, [busy, s.info])
        : failed
          ? line(width, [`Could not load: ${failed} (ctrl-r)`, s.error])
          : loading
            ? line(width, ["Loading playlists…", s.info])
            : line(width, [naming ? "Name it, then press enter." : `${rows.length - 1} of ${playlists.length} playlists`, s.comment])
      if (naming) return [status]
      const icons = iconsOf(ctx.settings.current())
      const { start, end } = list.window(height - 1)
      const drawn = rows.slice(start, end).map((row, i) => {
        const active = start + i === list.index
        const paint = active ? s.accent.bold : plain
        const mark = active ? "▸ " : "  "
        if (row.create) return line(width, [mark, s.accent], ["+ New playlist", active ? paint : s.success])
        return line(width, [mark, s.accent], [`${icons.playlist} `, s.muted], [row.playlist.name, paint], [row.last ? "  last used" : "", s.comment])
      })
      return [status, ...drawn]
    }

    panel = openPanel(host, {
      id: "playlists",
      title: () => `Add ${what} to…`.slice(0, 60),
      width: 64,
      rows: 14,
      typing: true,
      input: {
        placeholder: () => (naming ? "Playlist name" : "Filter playlists…"),
        change: (value) => {
          if (!naming) {
            query = value.trim()
            filter()
            aim()
          }
          panel.redraw()
        },
      },
      body,
      hints: () => [
        { key: "↑↓", label: "move" },
        { key: "enter", label: naming ? "create" : "add", keep: true },
        { key: "esc", label: naming ? "back" : "cancel", keep: true },
      ],
      key,
    })
    void load()
  }
}

/** Home: what to hear now. Headings you open, one at a time, with a glimpse on the right. */
import type { Media, Pin } from "../contracts"
import { LIKED_URI } from "./rows"
import { time } from "./text"

export const LIKED: Media = { kind: "playlist", uri: LIKED_URI, name: "Liked Songs", subtitle: "" }

/** How many rows an open section may show. */
export const SECTION_ROWS = 5
/** How many rows the glimpse on the right lists. */
export const GLIMPSE_ROWS = 4

export type Section = { key: string; title: string; items: Media[] }

/** One row drawn in Home: a heading (always selectable) or a row inside the open section. */
export type HomeRow =
  | { kind: "heading"; key: string; text: string; open: boolean; selected: boolean }
  | { kind: "item"; index: number; selected: boolean }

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

/** The song and the playlist or album it was in, for Continue playing. */
export function continueRows(resume: { track: Media; positionMs: number; context?: Media } | undefined): Media[] {
  if (!resume) return []
  const at = time(resume.positionMs)
  const song: Media = {
    ...resume.track,
    subtitle: [resume.track.subtitle, at ? `${at} of ${time(resume.track.durationMs)}` : ""].filter(Boolean).join(" · "),
    resumeMs: resume.positionMs,
    ...(resume.context ? { resumeIn: resume.context } : {}),
  }
  if (!resume.context) return [song]
  const what = resume.context.kind === "album" ? "album" : resume.context.kind === "artist" ? "artist" : "playlist"
  return [song, { ...resume.context, subtitle: what }]
}

/**
 * Home's list: headings are rows, the open section's items follow them. One
 * section is open at a time, so the cursor can only land on something visible.
 */
export class SectionList {
  sections: Section[] = []
  /** Items of the open section only; `index` in a HomeRow points here. */
  items: Media[] = []
  openKey?: string
  /** Visual row the cursor is on. */
  cursor = 0
  offset = 0
  want = 0
  loading = false
  loaded = false
  error?: unknown
  readonly marks = new Set<string>()
  readonly head: Media[] = []
  readonly total = undefined
  readonly next = undefined
  readonly headings = []

  constructor(private changed: () => void = () => {}) {}

  get length(): number {
    return this.rows().length
  }

  get current(): Media | undefined {
    if (!this.openKey) return undefined
    return this.items[this.#itemIndex]
  }

  /** The heading the cursor is on, or undefined when it is on a row. */
  get heading(): Section | undefined {
    const row = this.rows()[this.cursor]
    return row?.kind === "heading" ? this.sections.find((s) => s.key === row.key) : undefined
  }

  get #itemIndex(): number {
    const row = this.rows()[this.cursor]
    return row?.kind === "item" ? row.index : -1
  }

  rows(): HomeRow[] {
    const out: HomeRow[] = []
    let index = 0
    for (const section of this.sections) {
      const open = section.key === this.openKey
      out.push({ kind: "heading", key: section.key, text: section.title, open, selected: false })
      if (!open) continue
      for (let i = 0; i < section.items.length; i++) out.push({ kind: "item", index: index++, selected: false })
    }
    return out
  }

  /** Replace the sections, keeping the cursor on the same heading or row if it is still there. */
  setSections(sections: Section[], keep = true): void {
    const before = keep ? this.rows()[this.cursor] : undefined
    const beforeKey = before?.kind === "heading" ? before.key : this.openKey
    const beforeItem = before?.kind === "item" ? this.current?.uri : undefined
    this.sections = sections
    if (this.openKey && !sections.some((s) => s.key === this.openKey)) this.openKey = undefined
    this.sync()
    const rows = this.rows()
    if (!rows.length) {
      this.cursor = 0
      return this.changed()
    }
    if (beforeKey) {
      const heading = rows.findIndex((r) => r.kind === "heading" && r.key === beforeKey)
      if (heading >= 0) this.cursor = heading
    }
    if (beforeItem) {
      const item = rows.findIndex((r) => r.kind === "item" && this.items[r.index]?.uri === beforeItem)
      if (item >= 0) this.cursor = item
    }
    this.cursor = Math.max(0, Math.min(this.cursor, rows.length - 1))
    this.changed()
  }

  /** Rebuild `items` from the open section. */
  private sync(): void {
    const open = this.sections.find((s) => s.key === this.openKey)
    this.items = open ? [...open.items] : []
    this.marks.clear()
  }

  private openAt(key: string): void {
    this.openKey = key
    this.sync()
    const rows = this.rows()
    const item = rows.findIndex((r) => r.kind === "item")
    this.cursor = item >= 0 ? item : this.cursor
    this.changed()
  }

  /** Enter on a heading: open it, or close it if it already is. */
  toggle(key: string): boolean {
    if (this.openKey === key) {
      const heading = this.rows().findIndex((r) => r.kind === "heading" && r.key === key)
      this.openKey = undefined
      this.items = []
      this.marks.clear()
      this.cursor = Math.max(0, heading)
      this.changed()
      return false
    }
    this.openAt(key)
    return true
  }

  close(): boolean {
    if (!this.openKey) return false
    const key = this.openKey
    this.openKey = undefined
    this.items = []
    this.marks.clear()
    const heading = this.rows().findIndex((r) => r.kind === "heading" && r.key === key)
    this.cursor = Math.max(0, heading)
    this.changed()
    return true
  }

  selection(): Media[] {
    const seen = new Set<string>()
    if (this.marks.size) return this.items.filter((m) => this.marks.has(m.uri) && !seen.has(m.uri) && seen.add(m.uri))
    return this.current ? [this.current] : []
  }

  toggleMark(): void {
    const item = this.current
    if (!item) return
    if (!this.marks.delete(item.uri)) this.marks.add(item.uri)
    this.move(1)
  }

  move(step: number): void {
    this.to(this.cursor + step)
  }

  to(index: number): void {
    const rows = this.rows()
    this.cursor = Math.max(0, Math.min(index, rows.length - 1))
    this.changed()
  }

  /** The `height` rows to draw, scrolled so the cursor stays in view. */
  window(height: number): HomeRow[] {
    this.want = height
    const rows = this.rows()
    if (!rows.length) return []
    this.cursor = Math.max(0, Math.min(this.cursor, rows.length - 1))
    if (this.cursor < this.offset) this.offset = this.cursor
    if (this.cursor >= this.offset + height) this.offset = this.cursor - height + 1
    this.offset = Math.max(0, Math.min(this.offset, Math.max(0, rows.length - height)))
    return rows.slice(this.offset, this.offset + height).map((row, i) => ({ ...row, selected: this.offset + i === this.cursor }))
  }

  // The few List members the rest of the app may touch on any focused list.
  load(): Promise<void> {
    return Promise.resolve()
  }

  reload(): Promise<void> {
    return Promise.resolve()
  }
}

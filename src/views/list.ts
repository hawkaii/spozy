/** The one list behind every pane: cursor, scrolling, marks and paging. No drawing here. */
import type { Media, Page } from "../contracts"

export type Heading = { at: number; text: string }
export type Fetch = (cursor?: string) => Promise<Page<Media>>
export type VisualRow = { heading: string } | { index: number }

export class List {
  items: Media[] = []
  cursor = 0
  offset = 0
  next?: string
  total?: number
  loading = false
  loaded = false
  error?: unknown
  /** Section titles, shown above the item at `at`, in order. */
  headings: Heading[] = []
  readonly marks = new Set<string>()
  /** Rows last drawn: a page shorter than this asks for the next one. */
  want = 0
  #generation = 0

  constructor(
    private changed: () => void = () => {},
    private fetch?: Fetch,
    /** Fixed rows shown before anything loads. */
    readonly head: Media[] = [],
  ) {
    this.items = [...head]
  }

  get current(): Media | undefined {
    return this.items[this.cursor]
  }

  /** Marked songs in list order, else the highlighted one. */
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
    this.cursor = Math.max(0, Math.min(index, this.items.length - 1))
    this.more()
    this.changed()
  }

  /** Load the next page when the cursor is near the end. */
  more(): void {
    if (!this.next || this.error) return
    if (this.items.length - this.cursor <= Math.max(10, this.want)) void this.load()
  }

  async load(): Promise<void> {
    if (!this.fetch || this.loading || (this.loaded && !this.next)) return
    const generation = this.#generation
    this.loading = true
    this.error = undefined
    this.changed()
    try {
      const page = await this.fetch(this.next)
      if (generation !== this.#generation) return
      this.items = this.items.concat(page.items)
      this.next = page.next
      this.total = page.total
      this.loaded = true
    } catch (error) {
      if (generation !== this.#generation) return
      this.error = error
    }
    this.loading = false
    this.changed()
    if (!this.error && this.items.length < this.want) this.more()
  }

  reload(): Promise<void> {
    this.#generation++
    this.items = [...this.head]
    this.next = undefined
    this.error = undefined
    this.loading = this.loaded = false
    this.marks.clear()
    return this.load()
  }

  #visual(index: number): number {
    let headings = 0
    for (const h of this.headings) if (h.at <= index) headings++
    return index + headings
  }

  #row(visual: number): VisualRow | undefined {
    let before = 0
    for (const h of this.headings) {
      if (h.at + before === visual) return { heading: h.text }
      if (h.at + before > visual) break
      before++
    }
    const index = visual - before
    return index < this.items.length ? { index } : undefined
  }

  /** The `height` rows to draw, scrolled so the cursor stays in view. */
  window(height: number): VisualRow[] {
    this.want = height
    this.cursor = Math.max(0, Math.min(this.cursor, this.items.length - 1))
    const at = this.#visual(this.cursor)
    const total = this.items.length + this.headings.length
    this.offset = Math.max(0, Math.min(this.offset, at, total - height))
    if (at >= this.offset + height) this.offset = at - height + 1
    // Keep the section title above the first row of its section.
    if (at === this.offset && at > 0 && height > 1 && "heading" in (this.#row(at - 1) ?? {})) this.offset--
    const rows: VisualRow[] = []
    for (let v = this.offset; v < this.offset + height; v++) {
      const row = this.#row(v)
      if (!row) break
      rows.push(row)
    }
    return rows
  }
}

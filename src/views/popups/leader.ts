/** Which keys come next. Only drawn: the root keeps the keyboard. */
import { effect, signal } from "@zaly/tui"
import { overlay } from "@zaly/tui/widgets/overlay"
import { text } from "@zaly/tui/widgets/text"
import type { PendingKeys } from "../../contracts"
import { borderOf, line, pad, widthOf, type Seg, plain } from "./draw"
import type { Host } from "./host"

type Entry = PendingKeys["next"][number]

/** "1 View 1" … "9 View 9" becomes one entry. */
export function compact(next: readonly Entry[]): Entry[] {
  const numbered = next.filter((e) => e.title.endsWith(` ${e.key}`) && /^\d$/.test(e.key))
  if (numbered.length < 3) return [...next]
  const range = `${numbered[0]!.key}-${numbered.at(-1)!.key}`
  const title = `${numbered[0]!.title.slice(0, -2)} ${range}`
  return next.flatMap((e) => (e === numbered[0] ? [{ key: range, title }] : numbered.includes(e) ? [] : [e]))
}

export function grid(entries: readonly Entry[], width: number, maxRows: number) {
  const keyWidth = Math.max(1, ...entries.map((e) => widthOf(e.key)))
  const natural = keyWidth + 1 + Math.max(0, ...entries.map((e) => widthOf(e.title)))
  let columns = Math.max(1, Math.floor((width + 2) / (natural + 2)))
  // Narrower cells, with cut titles, beat keys that fall off the bottom.
  columns = Math.max(columns, Math.min(Math.ceil(entries.length / maxRows), Math.floor((width + 2) / (keyWidth + 8))))
  columns = Math.min(columns, entries.length || 1)
  const cell = Math.min(natural, Math.floor((width + 2) / columns) - 2)
  const rows = Math.ceil(entries.length / columns)
  return { columns, cell, rows, keyWidth }
}

export function mountLeader(host: Host): () => void {
  const { ctx } = host
  const { renderer } = ctx
  const [version, setVersion] = signal(0)
  let shown: PendingKeys | undefined

  const content = text(
    ({ style: s, width }) => {
      version()
      if (!shown) return ""
      const border = borderOf(ctx.settings.current())
      const entries = compact(shown.next)
      const inner = width - 4
      const maxRows = Math.max(1, renderer.terminal.rows - 2)
      const { columns, cell, rows, keyWidth } = grid(entries, inner, maxRows)
      const height = Math.min(rows, maxRows)
      const title = ` ${shown.typed.join(" ")} `
      const out = [line(width, [border.tl + border.h, s.accent], [title, s.accent.bold], [border.h.repeat(Math.max(0, width - 3 - widthOf(title))) + border.tr, s.accent])]
      for (let row = 0; row < height; row++) {
        const segs: Seg[] = []
        let used = 0
        for (let column = 0; column < columns; column++) {
          // Fill downwards, so related keys stay together.
          const entry = entries[column * rows + row]
          if (!entry) continue
          if (column) {
            segs.push("  ")
            used += 2
          }
          segs.push([pad(entry.key, keyWidth), s.accent.bold], " ", [pad(entry.title, cell - keyWidth - 1), plain])
          used += cell
        }
        const hidden = row === height - 1 && rows > height
        out.push(line(width, [border.v, s.accent], " ", ...(hidden ? [["more keys: enlarge the terminal", s.comment] as Seg] : segs), " ".repeat(Math.max(0, inner - (hidden ? 31 : used))), " ", [border.v, s.accent]))
      }
      out.push(line(width, [border.bl + border.h.repeat(width - 2) + border.br, s.accent]))
      return out.join("\n")
    },
    { wrap: "none" },
  )
  const node = overlay({ x: 1, y: 1, zIndex: 500 }, content)
  let mounted = false

  function hide(): void {
    if (!mounted) return
    mounted = false
    renderer.overlay.remove(node)
  }

  const dispose = effect(() => {
    shown = ctx.actions.pending()
    const { cols, rows } = renderer.layout
    if (!shown) return hide()
    const entries = compact(shown.next)
    const maxRows = Math.max(1, rows - 2)
    const outer = Math.min(cols, 100)
    const size = grid(entries, outer - 4, maxRows)
    // Shrink to the columns actually used.
    const width = Math.min(outer, Math.max(widthOf(shown.typed.join(" ")) + 8, size.columns * (size.cell + 2) - 2 + 4))
    const height = Math.min(size.rows, maxRows) + 2
    node.state.width = width
    node.state.x = Math.floor((cols - width) / 2) + 1
    node.state.y = Math.max(1, rows - height + 1)
    setVersion((v) => v + 1)
    if (!mounted) {
      mounted = true
      renderer.overlay.open(() => node)
    }
  })

  return () => {
    dispose()
    hide()
  }
}

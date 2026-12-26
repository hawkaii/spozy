/** The frame every popup sits in: title, optional text field, body, hint line. */
import { effect, memo, signal, type Node } from "@zaly/tui"
import { box } from "@zaly/tui/widgets/box"
import { input } from "@zaly/tui/widgets/input"
import { overlay } from "@zaly/tui/widgets/overlay"
import { text } from "@zaly/tui/widgets/text"
import { keyName } from "../../actions/keys"
import { borderOf, line, widthOf, type Seg, type Style } from "./draw"
import type { Host } from "./host"

/** `keep` hints survive when the row is too narrow for all of them. */
export type Hint = { key: string | undefined; label: string; keep?: boolean }

/** `full` also spans the side column; use it only for rows above the side. */
export type Area = { width: number; full: number; height: number; s: Style }

export type PanelSpec = {
  id: string
  title(): string
  /** Preferred outer width and body height; both shrink to fit the terminal. */
  width: number
  rows: number
  input?: { placeholder(): string; change(value: string): void }
  /** Start in the text field rather than in the list. */
  typing?: boolean
  body(area: Area): string[]
  hints(typing: boolean): Hint[]
  /** Return true if handled. In list mode every key stops here anyway. */
  key(name: string, typing: boolean): boolean
  /** Extra column right of the body, starting `top` rows down; width 0 hides it. */
  side?: { node: Node; top: number; shown(): boolean; setRoom(room: boolean): void; width(inner: number, height: number): number }
  closed?(): void
}

export type Panel = {
  redraw(): void
  close(): void
  readonly closed: boolean
  typing(on?: boolean): boolean
  value(): string
  setValue(value: string): void
  size(): { width: number; height: number }
}

function hintRow(s: Style, hints: Hint[], width: number): string {
  const items = hints.filter((h) => h.key)
  const size = (h: Hint) => widthOf(`${h.key} ${h.label}`) + 3
  let room = width + 3 - items.reduce((sum, h) => sum + (h.keep ? size(h) : 0), 0)
  const segs: Seg[] = []
  for (const hint of items) {
    if (!hint.keep) {
      if (size(hint) > room) continue
      room -= size(hint)
    }
    if (segs.length) segs.push([" · ", s.comment])
    segs.push([hint.key!, s.accent], [` ${hint.label}`, s.comment])
  }
  return line(width, ...segs)
}

export function openPanel(host: Host, spec: PanelSpec): Panel {
  const { ctx } = host
  const { renderer } = ctx
  const [version, setVersion] = signal(0)
  const redraw = () => void setVersion((v) => v + 1)

  let typing = spec.typing ?? false
  let closed = false
  let size = { width: 0, height: 0 }
  let value = ""

  const placeholder = memo(() => {
    version()
    return spec.input?.placeholder()
  })
  const field = spec.input
    ? input({ placeholder, wrap: "none", maxHeight: 1 })
    : undefined

  const body = text(
    ({ style, width }) => {
      version()
      const area = { width: Math.min(width, size.width), full: width, height: size.height, s: style }
      const rows = spec.body(area).slice(0, size.height)
      while (rows.length < size.height) rows.push(" ".repeat(width))
      return rows.join("\n")
    },
    { wrap: "none" },
  )
  const hint = text(
    ({ style, width }) => {
      version()
      return hintRow(style, spec.hints(typing), width)
    },
    { wrap: "none" },
  )

  const root = overlay(
    {
      x: 1,
      y: 1,
      zIndex: 10 + host.depth,
      flexDirection: "column",
      padding: [0, 1],
      borderStyle: "accent",
      borderTitle: () => {
        version()
        return spec.title()
      },
    },
    ...(field ? [field] : []),
    body,
    hint,
  )

  // A layer of its own: zaly moves a picture that has text before it to the start of the row.
  // A plain box, since overlay() would take the keyboard. Same zIndex as the
  // frame but added later, so it is above this popup and below the next.
  const [sideRoom, setSideRoom] = signal(false)
  const side = spec.side && box({}, spec.side.node)
  side?.state.set({ x: 1, y: 1, zIndex: 10 + host.depth, visible: false } as object)

  function place(): void {
    const { cols, rows } = renderer.layout
    const chrome = 3 + (field ? 1 : 0)
    const outer = Math.min(spec.width, cols - (cols > 44 ? 4 : 0))
    const height = Math.max(1, Math.min(spec.rows, rows - chrome - (rows > 20 ? 4 : 0)))
    const inner = outer - 4
    const sideWidth = spec.side?.width(inner, height) ?? 0
    size = { width: sideWidth ? inner - sideWidth - 2 : inner, height }
    root.state.border = borderOf(ctx.settings.current())
    root.state.width = outer
    const x = Math.floor((cols - outer) / 2) + 1
    const y = Math.max(1, Math.floor((rows - height - chrome) / 2) + 1)
    root.state.x = x
    root.state.y = y
    if (side) {
      const top = y + 1 + (field ? 1 : 0) + spec.side!.top
      side.state.set({ x: x + 2 + size.width + 2, y: top, width: Math.max(1, sideWidth) } as object)
      setSideRoom(sideWidth > 0)
      spec.side!.setRoom(sideWidth > 0)
    }
    redraw()
  }

  function focus(): void {
    if (closed) return
    renderer.input.focus(typing && field ? field : body)
  }

  const panel: Panel = {
    redraw,
    close: () => void renderer.overlay.remove(root),
    get closed() {
      return closed
    },
    typing(on) {
      if (on !== undefined && on !== typing) {
        typing = on && !!field
        focus()
        redraw()
      }
      return typing
    },
    value: () => value,
    setValue(next) {
      value = next
      field?.replace(next)
    },
    size: () => size,
  }

  field?.on("invalidate", () => {
    const next = field.buffer.text.replace(/\s*\n\s*/g, " ")
    if (next === value) return
    value = next
    spec.input!.change(value)
  })

  root.on("key-capture", ({ key }) => {
    const name = keyName(key as Parameters<typeof keyName>[0])
    if (name === "ctrl-c") {
      key.stop()
      return panel.close()
    }
    const handled = spec.key(name, typing)
    // Tab and newlines would otherwise land in the one-line field.
    if (handled || !typing || name === "tab" || name === "shift-tab" || /-(enter|j)$/.test(name)) key.stop()
  })

  let dispose: (() => void) | undefined
  let disposeSide: (() => void) | undefined
  root.on("close", () => {
    if (closed) return
    closed = true
    dispose?.()
    disposeSide?.()
    if (side) renderer.overlay.remove(side as unknown as typeof root)
    host.remove(spec.id, panel)
    spec.closed?.()
  })

  host.add(spec.id, panel)
  renderer.overlay.open(() => root)
  dispose = effect(() => {
    renderer.layout.cols
    renderer.layout.rows
    ctx.settings.current()
    place()
  })
  if (side) {
    renderer.overlay.add((() => side) as unknown as Parameters<typeof renderer.overlay.add>[0])
    disposeSide = effect(() => {
      side.state.visible = sideRoom() && spec.side!.shown()
    })
  }
  focus()
  return panel
}

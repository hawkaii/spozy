/** Short messages, stacked top right, that never take the keyboard. */
import { effect, signal } from "@zaly/tui"
import { overlay } from "@zaly/tui/widgets/overlay"
import { text } from "@zaly/tui/widgets/text"
import type { ToastKind } from "../context"
import { borderOf, line, widthOf, wrap, plain } from "./draw"
import type { Host } from "./host"
import { iconsOf } from "./icons"

const MAX = 4
const WIDTH = 46
const PAINT = { success: "success", info: "info", error: "error" } as const

type Toast = {
  message: string
  kind: ToastKind
  height: number
  place(top: number): void
  refresh(): void
  remove(): void
}

export function createToasts(host: Host) {
  const { ctx } = host
  const { renderer } = ctx
  let stack: Toast[] = []

  function layout(): void {
    const room = Math.max(3, renderer.terminal.rows - 1)
    while (stack.length > 1 && (stack.length > MAX || stack.reduce((sum, t) => sum + t.height, 0) > room)) {
      stack.shift()!.remove()
    }
    let top = renderer.terminal.rows > 16 ? 2 : 1
    for (const toast of stack) {
      toast.place(top)
      top += toast.height
    }
  }

  function create(message: string, kind: ToastKind): Toast {
    const settings = ctx.settings.current()
    const border = borderOf(settings)
    const icon = iconsOf(settings)[kind]
    const lifetime = kind === "error" ? (host.opts.errorToastMs ?? 6000) : (host.opts.toastMs ?? 3000)
    const room = () => Math.min(WIDTH, renderer.terminal.cols)
    const rows = wrap(message, room() - 6, 3)
    const width = () => Math.min(room(), Math.max(...rows.map(widthOf)) + 6)
    const [visible, setVisible] = signal(0)
    const slide = ctx.motion.spring(0, { durationMs: 180 })
    let timer: ReturnType<typeof setTimeout> | undefined

    // The box is drawn here so a half slid-in toast can be cut at the screen edge.
    const content = text(
      ({ style: s }) => {
        const shown = visible()
        const full = width()
        const paint = s[PAINT[kind]]
        const edge = (l: string, r: string) => line(shown, [l + border.h.repeat(full - 2) + r, paint])
        const middle = rows.map((row, i) =>
          line(shown, [border.v, paint], " ", [i ? " " : icon, paint], " ", [row + " ".repeat(Math.max(0, full - 6 - widthOf(row))), plain], " ", [border.v, paint]),
        )
        return [edge(border.tl, border.tr), ...middle, edge(border.bl, border.br)].join("\n")
      },
      { wrap: "none" },
    )
    const node = overlay({ x: 1, y: 1, zIndex: 1000, visible: false }, content)

    const dispose = effect(() => {
      renderer.layout.cols
      const cells = Math.max(0, Math.min(width(), Math.round(slide.value())))
      setVisible(cells)
      node.state.width = Math.max(1, cells)
      node.state.x = renderer.terminal.cols - cells + 1
      node.state.visible = cells > 0
    })

    const toast: Toast = {
      message,
      kind,
      height: rows.length + 2,
      place: (top) => void (node.state.y = top),
      refresh() {
        clearTimeout(timer)
        timer = setTimeout(() => {
          stack = stack.filter((t) => t !== toast)
          toast.remove()
          layout()
        }, lifetime)
        timer.unref?.()
      },
      remove() {
        clearTimeout(timer)
        dispose()
        slide.stop()
        renderer.overlay.remove(node)
      },
    }
    renderer.overlay.add(() => node)
    slide.to(width())
    toast.refresh()
    return toast
  }

  return function show(message: string, kind: ToastKind): void {
    const same = stack.find((t) => t.message === message && t.kind === kind)
    if (same) return same.refresh()
    stack.push(create(message, kind))
    layout()
  }
}

/** Fuzzy search over every action. */
import { filterActions } from "../../actions/fuzzy"
import { line, pad, widthOf, plain } from "./draw"
import type { Host } from "./host"
import { matcher } from "./keys"
import { createList, LIST_IDS } from "./list"
import { openPanel, type Panel } from "./panel"

export function openPalette(host: Host): void {
  if (host.has("palette")) return
  const { ctx } = host
  const list = createList()
  const keys = matcher(ctx.actions, LIST_IDS)
  const actions = () => ctx.actions.list().filter((a) => a.id !== "app.palette")
  let found = actions()
  list.setCount(found.length)
  let panel: Panel

  panel = openPanel(host, {
    id: "palette",
    title: () => "Commands",
    width: 60,
    rows: 14,
    typing: true,
    input: {
      placeholder: () => "Run a command…",
      change: (query) => {
        found = filterActions(actions(), query)
        list.setCount(found.length)
        list.top()
        panel.redraw()
      },
    },
    body: ({ width, height, s }) => {
      if (!found.length) return [line(width, ["No command matches.", s.comment])]
      const { start, end } = list.window(height)
      return found.slice(start, end).map((action, i) => {
        const active = start + i === list.index
        const bound = ctx.actions.keysFor(action.id)[0] ?? ""
        const room = Math.max(0, width - 2 - (bound ? widthOf(bound) + 2 : 0))
        return line(width, [active ? "▸ " : "  ", s.accent], [pad(action.title, room), active ? s.accent.bold : plain], [bound ? `  ${bound}` : "", s.muted])
      })
    },
    hints: () => [
      { key: "↑↓", label: "move" },
      { key: "enter", label: "run", keep: true },
      { key: "esc", label: "close", keep: true },
    ],
    key: (name) => {
      if (name === "esc") panel.close()
      else if (name === "enter") {
        const action = found[list.index]
        if (action) {
          panel.close()
          ctx.actions.run(action.id)
        }
      } else {
        const id = name === "down" || name === "ctrl-n" ? "list.down" : name === "up" || name === "ctrl-p" ? "list.up" : keys.typing(name)
        if (!list.apply(id, panel.size().height)) return false
        panel.redraw()
      }
      return true
    },
  })
}

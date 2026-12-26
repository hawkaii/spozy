/** Every action by scope with its current keys. */
import type { ActionScope, SpozyAction } from "../../contracts"
import { line, pad, plain } from "./draw"
import type { Host } from "./host"
import { keyFor, matcher } from "./keys"
import { createList, LIST_IDS } from "./list"
import { openPanel, type Panel } from "./panel"

const SCOPES: [ActionScope, string][] = [
  ["song", "On a song"],
  ["list", "In lists"],
  ["global", "Anywhere"],
]

type Row = { heading: string } | { action: SpozyAction; keys: string }

export function openHelp(host: Host): void {
  if (host.has("help")) return
  const { ctx } = host
  const keys = matcher(ctx.actions, [...LIST_IDS, "app.search"])
  let rows: Row[] = []
  let offset = 0
  let panel: Panel

  function filter(query: string): void {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    rows = SCOPES.flatMap(([scope, heading]) => {
      const found = ctx.actions
        .list()
        .filter((a) => a.scope === scope)
        .map((action) => ({ action, keys: ctx.actions.keysFor(action.id).join(", ") || "unbound" }))
        .filter((r) => {
          const hay = `${r.action.title} ${r.action.id} ${r.keys} ${heading}`.toLowerCase()
          return words.every((w) => hay.includes(w))
        })
      return found.length ? [{ heading }, ...found] : []
    })
    offset = 0
    panel?.redraw()
  }

  /** Help scrolls rather than selects; the list only interprets the keys. */
  function scroll(id: string | undefined): boolean {
    const height = panel.size().height
    const max = Math.max(0, rows.length - height)
    const probe = createList()
    probe.setCount(max + 1)
    probe.set(Math.min(offset, max))
    if (!probe.apply(id, height)) return false
    offset = probe.index
    panel.redraw()
    return true
  }

  filter("")
  panel = openPanel(host, {
    id: "help",
    title: () => "Keys",
    width: 64,
    rows: 24,
    input: { placeholder: () => "Press / to filter", change: filter },
    body: ({ width, height, s }) => {
      if (!rows.length) return [line(width, ["Nothing matches.", s.comment])]
      offset = Math.max(0, Math.min(offset, rows.length - height))
      const column = Math.min(18, Math.floor(width * 0.4))
      return rows.slice(offset, offset + height).map((row) => {
        if ("heading" in row) return line(width, [row.heading, s.primary.bold])
        return line(width, "  ", [pad(row.keys, column), s.accent], " ", [row.action.title, plain])
      })
    },
    hints: (typing) =>
      typing
        ? [
            { key: "↑↓", label: "scroll" },
            { key: "enter", label: "done", keep: true },
            { key: "esc", label: "back", keep: true },
          ]
        : [
            { key: keyFor(ctx.actions, "list.down"), label: "down" },
            { key: keyFor(ctx.actions, "list.up"), label: "up" },
            { key: keyFor(ctx.actions, "app.search"), label: "filter" },
            { key: "esc", label: "close", keep: true },
          ],
    key: (name, typing) => {
      if (typing) {
        if (name === "esc" || name === "enter") panel.typing(false)
        else return scroll(name === "down" ? "list.down" : name === "up" ? "list.up" : keys.typing(name))
        return true
      }
      if (name === "esc") panel.close()
      else {
        const { id } = keys.step(name)
        if (id === "app.search") panel.typing(true)
        else if (!scroll(id)) scroll(name === "down" ? "list.down" : name === "up" ? "list.up" : undefined)
      }
      return true
    },
  })
}

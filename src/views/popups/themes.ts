/** Pick a theme, seeing each one as the cursor passes. */
import { listThemes, type ThemeInfo } from "../../config/theme"
import { line, pad, plain } from "./draw"
import type { Host } from "./host"
import { keyFor, matcher } from "./keys"
import { createList, LIST_IDS } from "./list"
import { openPanel, type Panel } from "./panel"
import { themePreviewer } from "./theme-preview"

const TAG: Record<ThemeInfo["source"], string> = {
  builtin: "built in",
  user: "yours",
  terminal: "match the terminal",
  "album-art": "from the cover",
}

export function openThemes(host: Host): void {
  if (host.has("themes")) return
  const { ctx } = host
  const original = ctx.settings.current().theme
  const preview = themePreviewer(host)
  const list = createList()
  const keys = matcher(ctx.actions, [...LIST_IDS, "app.search"])
  let all: ThemeInfo[] = []
  let found: ThemeInfo[] = []
  let problems: string[] = []
  let failure: string | undefined
  let loading = true
  let saved = false
  let busy = false
  let previewing = original
  let panel: Panel

  function moveTo(): void {
    const name = found[list.index]?.name
    if (name && name !== previewing) {
      previewing = name
      preview.show(name)
    }
    panel.redraw()
  }

  function filter(query: string): void {
    const name = found[list.index]?.name ?? original
    const needle = query.trim().toLowerCase()
    found = all.filter((t) => t.name.toLowerCase().includes(needle))
    list.setCount(found.length)
    list.set(Math.max(0, found.findIndex((t) => t.name === name)))
    moveTo()
  }

  async function save(): Promise<void> {
    const theme = found[list.index]?.name
    if (!theme || busy) return
    busy = true
    failure = undefined
    preview.cancel()
    ctx.settings.preview({ theme })
    try {
      await ctx.settings.save({ theme })
      saved = true
      panel.close()
      ctx.toast(`Theme: ${theme}`, "success")
    } catch (error) {
      failure = (error as Error).message
      ctx.toast(`Theme not saved: ${failure}`, "error")
    }
    busy = false
    panel.redraw()
  }

  panel = openPanel(host, {
    id: "themes",
    title: () => "Themes",
    width: 56,
    rows: 16,
    input: { placeholder: () => "Press / to filter", change: filter },
    body: ({ width, height, s }) => {
      const head = [
        ...(failure ? [line(width, [`Not saved: ${failure}`, s.error])] : []),
        ...(problems.length ? [line(width, [`! ${problems[0]}${problems.length > 1 ? ` (+${problems.length - 1})` : ""}`, s.warn])] : []),
      ]
      if (loading) return [...head, line(width, ["Loading themes…", s.info])]
      if (!found.length) return [...head, line(width, ["No theme matches.", s.comment])]
      const { start, end } = list.window(height - head.length)
      const column = Math.max(12, Math.min(28, width - 22))
      return [
        ...head,
        ...found.slice(start, end).map((theme, i) => {
          const active = start + i === list.index
          return line(
            width,
            [active ? "▸" : " ", s.accent],
            [theme.name === original ? "● " : "  ", s.success],
            [pad(theme.name, column), active ? s.accent.bold : plain],
            [`  ${TAG[theme.source]}`, s.comment],
          )
        }),
      ]
    },
    hints: (typing) => [
      { key: typing ? "↑↓" : `${keyFor(ctx.actions, "list.down") ?? "↓"}/${keyFor(ctx.actions, "list.up") ?? "↑"}`, label: "preview" },
      { key: typing ? undefined : keyFor(ctx.actions, "app.search"), label: "filter" },
      { key: "enter", label: typing ? "done" : "save", keep: true },
      { key: "esc", label: typing ? "back" : "cancel", keep: true },
    ],
    key: (name, typing) => {
      let id: string | undefined
      if (typing) {
        if (name === "esc" || name === "enter") {
          panel.typing(false)
          return true
        }
        id = name === "down" ? "list.down" : name === "up" ? "list.up" : keys.typing(name)
        if (!id) return false
      } else if (name === "esc") {
        panel.close()
        return true
      } else if (name === "enter") {
        void save()
        return true
      } else {
        id = keys.step(name).id ?? (name === "down" ? "list.down" : name === "up" ? "list.up" : undefined)
        if (id === "app.search") panel.typing(true)
      }
      if (!busy && list.apply(id, panel.size().height)) moveTo()
      return true
    },
    closed: () => {
      preview.cancel()
      if (!saved) ctx.settings.cancelPreview()
    },
  })

  void listThemes().then(
    (result) => {
      if (panel.closed) return
      all = found = result.themes
      problems = result.issues.map((i) => `${i.path.split("/").pop()}: ${i.message}`)
      loading = false
      list.setCount(found.length)
      list.set(Math.max(0, found.findIndex((t) => t.name === original)))
      panel.redraw()
    },
    (error) => {
      loading = false
      problems = [(error as Error).message]
      panel.redraw()
    },
  )
}

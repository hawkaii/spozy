/** Every setting, previewed live and written only when confirmed. */
import type { Settings, SettingsIssue } from "../../contracts"
import { normaliseKey, parseSequence } from "../../actions/keys"
import { listThemes } from "../../config/theme"
import { line, pad, widthOf, plain, wrap } from "./draw"
import type { Host } from "./host"
import { conflictsFor, sequenceText } from "./key-capture"
import { keyFor, matcher } from "./keys"
import { createList, LIST_IDS } from "./list"
import { openPanel, type Area, type Panel } from "./panel"
import { patchFor, read, settingFields, shownValue, stepNumber, type Field, type Patch, type Value } from "./setting-rows"
import { themePreviewer } from "./theme-preview"

type Row = { heading: string } | { field: Field }
type Choosing = { field: Field; options: readonly string[]; list: ReturnType<typeof createList>; before: Value }
type Capture = { field: Field; keys: string[]; done: boolean; clashes: string[] }

export function openSettings(host: Host): void {
  if (host.has("settings")) return
  const { ctx } = host
  const store = ctx.settings
  const preview = themePreviewer(host)
  let themes: string[] = [store.current().theme]
  let saved: Settings = store.current()
  /** Unsaved values by path; bindings are stored as `keys.<id>`. */
  const draft = new Map<string, Value>()
  let failure: string | undefined
  let busy = false
  let choosing: Choosing | undefined
  let capture: Capture | undefined
  let panel: Panel

  const fields: Field[] = [
    ...settingFields(() => themes),
    ...ctx.actions.list().map((a): Field => ({
      group: "Key bindings", path: `keys.${a.id}`, label: a.title, help: `${a.scope} · x unbind · d default`, type: "binding", id: a.id,
    })),
  ]
  const rows: Row[] = []
  for (const field of fields) {
    const last = rows.at(-1)
    if (!last || !("field" in last) || last.field.group !== field.group) rows.push({ heading: field.group })
    rows.push({ field })
  }
  const list = createList((i) => "field" in rows[i]!)
  list.setCount(rows.length)
  const keys = matcher(ctx.actions, [...LIST_IDS])
  const current = () => (rows[list.index] as { field: Field }).field

  const keysOf = (id: string) => (draft.get(`keys.${id}`) as string[] | undefined) ?? ctx.actions.keysFor(id)

  function valueOf(field: Field): Value {
    if (field.type === "binding") return keysOf(field.id)
    return draft.get(field.path) ?? read(saved, field.path)
  }

  function savedValue(field: Field): Value {
    return field.type === "binding" ? ctx.actions.keysFor(field.id) : read(saved, field.path)
  }

  function setValue(field: Field, value: Value): void {
    failure = undefined
    if (shownValue(value) === shownValue(savedValue(field))) draft.delete(field.path)
    else draft.set(field.path, value)
    // Bindings and the leader wait for the save, or they would move under the user's fingers.
    if (field.type === "binding" || field.type === "key") return
    if (field.path === "theme") preview.show(String(value))
    else store.preview(patchFor(field.path, value))
  }

  function discard(): void {
    draft.clear()
    failure = undefined
    preview.cancel()
    store.cancelPreview()
  }

  function patch(): Patch {
    const out: Record<string, any> = {}
    for (const [path, value] of draft) {
      if (path.startsWith("keys.")) (out.keys ??= {})[path.slice(5)] = value
      else {
        const part = patchFor(path, value) as Record<string, any>
        for (const [key, inner] of Object.entries(part)) {
          out[key] = typeof inner === "object" && !Array.isArray(inner) ? { ...out[key], ...inner } : inner
        }
      }
    }
    return out as Patch
  }

  async function save(): Promise<void> {
    if (!draft.size || busy) return
    busy = true
    failure = undefined
    preview.cancel()
    panel.redraw()
    try {
      await store.save(patch())
      draft.clear()
      saved = store.current()
      ctx.toast("Settings saved", "success")
    } catch (error) {
      failure = (error as Error).message
      // Closed meanwhile: nothing is left to confirm, so drop the preview.
      if (panel.closed) store.cancelPreview()
      ctx.toast(`Settings not saved: ${failure}`, "error")
    }
    busy = false
    panel.redraw()
  }

  function adjust(direction: 1 | -1): void {
    const field = current()
    const value = valueOf(field)
    if (field.type === "toggle") setValue(field, !value)
    else if (field.type === "number") setValue(field, stepNumber(field, Number(value), direction))
    else if (field.type === "choice") {
      const options = field.options()
      const at = options.indexOf(shownValue(value))
      setValue(field, options[(at + direction + options.length) % options.length]!)
    }
  }

  function startChoice(field: Field & { type: "choice" }): void {
    const options = field.options()
    const chooser = createList()
    chooser.setCount(options.length)
    chooser.set(Math.max(0, options.indexOf(shownValue(valueOf(field)))))
    choosing = { field, options, list: chooser, before: valueOf(field) }
  }

  function confirm(): void {
    const field = current()
    if (draft.has(field.path)) return void save()
    if (field.type === "choice") startChoice(field)
    else if (field.type === "toggle") {
      adjust(1)
      void save()
    } else if (field.type === "key" || field.type === "binding") capture = { field, keys: [], done: false, clashes: [] }
    else void save()
  }

  function chooseKey(name: string, id: string | undefined): void {
    const { field, options, list: chooser, before } = choosing!
    if (name === "esc") {
      choosing = undefined
      setValue(field, before)
    } else if (name === "enter") {
      choosing = undefined
      void save()
    } else if (chooser.apply(id ?? (name === "down" ? "list.down" : name === "up" ? "list.up" : undefined), panel.size().height)) {
      setValue(field, options[chooser.index]!)
    }
  }

  function captureKey(name: string): void {
    const at = capture!
    const leader = () => parseSequence(saved.leader, "space")?.[0] ?? "space"
    if (name === "esc") capture = undefined
    else if (at.done) {
      if (name === "backspace") capture = { ...at, keys: [], done: false, clashes: [] }
      else if (name === "enter") {
        const text = sequenceText(at.keys, leader())
        capture = undefined
        setValue(at.field, at.field.type === "key" ? text : [text])
        void save()
      }
    } else if (at.field.type === "key") {
      at.keys = [normaliseKey(name)]
      finish(at, leader())
    } else if (name === "enter" && at.keys.length) finish(at, leader())
    else if (name === "backspace" && at.keys.length) at.keys.pop()
    else if (at.keys.length < 3) at.keys.push(name)
  }

  function finish(at: Capture, leader: string): void {
    at.done = true
    const target = at.field.type === "binding" ? at.field.id : ""
    const same = at.field.type === "key" && at.keys[0] === leader
    at.clashes = same ? [] : conflictsFor(ctx.actions, target, at.keys, leader, keysOf)
    const usesLeader = ctx.actions.list().some((a) => keysOf(a.id).some((k) => (parseSequence(k, leader)?.length ?? 0) > 1 && parseSequence(k, leader)![0] === leader))
    if (at.field.type === "binding" && at.keys.length === 1 && at.keys[0] === leader && usesLeader) {
      at.clashes.unshift("the leader alone never fires")
    }
  }

  function key(name: string): boolean {
    if (busy) return true
    if (capture) captureKey(name)
    else if (choosing) {
      const { id } = keys.step(name)
      chooseKey(name, id)
    } else {
      const field = current()
      const { id, pending } = keys.step(name)
      const height = panel.size().height
      if (pending) return true
      if (name === "esc") {
        if (draft.size) discard()
        else panel.close()
      } else if (name === "enter") confirm()
      else if (list.apply(id ?? (name === "down" ? "list.down" : name === "up" ? "list.up" : undefined), height)) {
        // moved
      } else if (name === "tab" || name === "shift-tab") jumpGroup(name === "tab" ? 1 : -1)
      else if (name === "l" || name === "right" || name === "+") adjust(1)
      else if (name === "h" || name === "left" || name === "-") adjust(-1)
      else if (name === "space") field.type === "choice" ? startChoice(field) : adjust(1)
      else if (field.type === "binding" && (name === "x" || name === "d")) {
        const action = ctx.actions.list().find((a) => a.id === field.id)
        setValue(field, name === "x" ? [] : (action?.keys ?? []))
      }
    }
    panel.redraw()
    return true
  }

  function jumpGroup(direction: 1 | -1): void {
    const starts = rows.flatMap((r, i) => ("heading" in r ? [i + 1] : []))
    const next = direction > 0 ? starts.find((i) => i > list.index) : starts.findLast((i) => i < list.index)
    if (next !== undefined) list.set(next)
  }

  function issues(): SettingsIssue[] {
    const invalid = ctx.actions.invalid().map((b) => ({ path: `keys.${b.id}`, message: `${b.reason}: ${b.key}` }))
    return [...store.issues(), ...invalid]
  }

  function banner({ width, height, s }: Area): string[] {
    const out: string[] = []
    if (failure) out.push(line(width, [`Not saved: ${failure}`, s.error]))
    const found = issues()
    const room = height > 10 ? 3 : 1
    for (const issue of found.slice(0, room)) out.push(line(width, [`! ${issue.path}: ${issue.message}`, s.warn]))
    if (found.length > room) out[out.length - 1] = line(width, [`! ${found.length} problems, first: ${found[0]!.path}: ${found[0]!.message}`, s.warn])
    return out
  }

  function captureBody({ width, height, s }: Area): string[] {
    const { field, keys: typed, done, clashes } = capture!
    const out = [line(width, [`New keys for ${field.label}`, s.primary.bold])]
    const shown = typed.length ? sequenceText(typed, parseSequence(saved.leader, "space")?.[0] ?? "space") : "…"
    out.push(line(width, "  ", [shown, s.accent.bold]))
    if (!done) {
      const what = field.type === "key" ? "Press the new leader key." : typed.length ? "enter to finish, or press more." : "Press the keys."
      return [...out, line(width, [what, s.comment])]
    }
    if (!clashes.length) return [...out, line(width, ["No conflicts.", s.success])]
    const text = clashes.length === 1 ? `Clashes with ${clashes[0]}` : `Clashes with ${clashes.length}: ${clashes.join(", ")}`
    return [...out, ...wrap(text, width, height - out.length).map((row) => line(width, [row, s.warn]))]
  }

  function chooserBody({ width, height, s }: Area): string[] {
    const { field, options, list: chooser } = choosing!
    const { start, end } = chooser.window(height - 1)
    return [
      line(width, [field.label, s.primary.bold], [`  ${field.help}`, s.comment]),
      ...options.slice(start, end).map((option, i) => {
        const active = start + i === chooser.index
        return line(width, [active ? "▸ " : "  ", s.accent], [option, active ? s.accent.bold : plain])
      }),
    ]
  }

  function body(area: Area): string[] {
    if (capture) return captureBody(area)
    if (choosing) return chooserBody(area)
    const { width, height, s } = area
    const head = banner(area)
    const wide = width >= 60
    const foot = wide || height - head.length < 4 ? 0 : 1
    const { start, end } = list.window(height - head.length - foot)
    const label = wide ? 26 : Math.max(10, Math.floor(width * 0.52))
    const value = wide ? Math.min(24, width - label - 4) : width - label - 4
    const out = rows.slice(start, end).map((row, i) => {
      if ("heading" in row) return line(width, [row.heading, s.primary.bold])
      const { field } = row
      const active = start + i === list.index
      const text = shownValue(valueOf(field)) || "unbound"
      const unsaved = draft.has(field.path)
      const help = wide && width - label - value - 6 > 8 ? field.help : ""
      return line(
        width,
        [active ? "▸ " : "  ", s.accent],
        [pad(field.label, label), active ? s.accent.bold : plain],
        [unsaved ? "●" : " ", s.warn],
        " ",
        [help ? pad(text, value) : text, unsaved ? s.warn : s.info],
        [help ? `  ${help}` : "", s.comment],
      )
    })
    while (foot && out.length < height - head.length - 1) out.push(line(width, ""))
    return [...head, ...out, ...(foot ? [line(width, [`↳ ${current().help}`, s.comment])] : [])]
  }

  function hints() {
    if (capture) {
      return capture.done
        ? [
            { key: "enter", label: "save", keep: true },
            { key: "backspace", label: "again" },
            { key: "esc", label: "cancel", keep: true },
          ]
        : [{ key: "esc", label: "cancel", keep: true }]
    }
    if (choosing) {
      return [
        { key: "↑↓", label: "preview" },
        { key: "enter", label: "save", keep: true },
        { key: "esc", label: "cancel", keep: true },
      ]
    }
    const field = current()
    const unsaved = draft.has(field.path)
    const move = `${keyFor(ctx.actions, "list.down") ?? "↓"}/${keyFor(ctx.actions, "list.up") ?? "↑"}`
    const bound = field.type === "binding" || field.type === "key"
    return [
      { key: move, label: "move" },
      { key: bound ? undefined : "h/l", label: "change" },
      { key: "tab", label: "section" },
      { key: "enter", label: draft.size ? "save" : bound ? "rebind" : field.type === "choice" ? "list" : "set", keep: unsaved || !draft.size },
      { key: "esc", label: draft.size ? "discard" : "close", keep: true },
    ]
  }

  panel = openPanel(host, {
    id: "settings",
    title: () => (draft.size ? `Settings · ${draft.size} unsaved` : "Settings"),
    width: 96,
    rows: 24,
    body,
    hints,
    key,
    closed: () => {
      preview.cancel()
      if (draft.size && !busy) store.cancelPreview()
    },
  })

  void listThemes().then((result) => {
    themes = result.themes.map((t) => t.name)
    if (!panel.closed) panel.redraw()
  }, ctx.fail)
}

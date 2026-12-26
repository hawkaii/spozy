/** Named actions, their key bindings, and the half-typed sequence. */
import { memo, signal, type Accessor } from "@zaly/tui"
import type { ActionRegistry, ActionScope, PendingKeys, Settings, SpozyAction } from "../contracts"
import { keyLabel, normaliseKey, parseSequence } from "./keys"

export type KeyConflict = { scope: ActionScope; key: string; ids: string[] }
export type InvalidBinding = { id: string; key: string; reason: string }

export type Timers = {
  set(fn: () => void, ms: number): unknown
  clear(handle: unknown): void
}

export type ActionsOptions = {
  /** Gets everything an action throws or rejects with. */
  onError?: (error: unknown, id: string) => void
  timers?: Timers
}

export type SpozyActions = ActionRegistry & {
  conflicts(): KeyConflict[]
  /** User bindings that can never fire. */
  invalid(): InvalidBinding[]
}

type Binding = { action: SpozyAction; keys: string[]; user: boolean }

const RANK: Record<ActionScope, number> = { global: 0, list: 1, song: 2 }

const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

export function createActions(settings: Accessor<Settings>, opts: ActionsOptions = {}): SpozyActions {
  const timers = opts.timers ?? realTimers
  const actions = new Map<string, SpozyAction>()
  const version = signal(0)
  const typed = signal<string[]>([])
  const active = signal<readonly ActionScope[]>([])
  let timer: unknown

  const leaderKey = () => parseSequence(settings().leader, "space")?.[0] ?? "space"

  const userKeys = (id: string): string[] | undefined =>
    Object.hasOwn(settings().keys, id) ? settings().keys[id] : undefined

  function bindingsOf(action: SpozyAction): Binding[] {
    const user = userKeys(action.id)
    const leader = leaderKey()
    return (user ?? action.keys).flatMap((text) => {
      const keys = parseSequence(text, leader)
      return keys ? [{ action, keys, user: user !== undefined }] : []
    })
  }

  const allBindings = () => [...actions.values()].flatMap(bindingsOf)

  /** One winner per sequence: song over list over global, then user over default. */
  function resolve(scopes: readonly ActionScope[]): Map<string, Binding> {
    const weight = (b: Binding) => RANK[b.action.scope] * 2 + (b.user ? 1 : 0)
    const table = new Map<string, Binding>()
    for (const binding of allBindings()) {
      if (!scopes.includes(binding.action.scope)) continue
      const seq = binding.keys.join(" ")
      const held = table.get(seq)
      if (!held || weight(binding) >= weight(held)) table.set(seq, binding)
    }
    return table
  }

  function guard(id: string, run: SpozyAction["run"]): void {
    const report = (error: unknown) => opts.onError?.(error, id)
    try {
      const result = run()
      if (result instanceof Promise) result.catch(report)
    } catch (error) {
      report(error)
    }
  }

  function run(id: string): void {
    const action = actions.get(id)
    if (action) guard(id, action.run)
  }

  function stopTimer(): void {
    if (timer !== undefined) timers.clear(timer)
    timer = undefined
  }

  function cancel(): void {
    stopTimer()
    if (typed.get().length) typed.set([])
  }

  /** Advance to `seq`. False if no binding starts with it. */
  function step(seq: string[], table: Map<string, Binding>): boolean {
    const text = seq.join(" ")
    const exact = table.get(text)
    const longer = [...table.keys()].some((other) => other.startsWith(`${text} `))
    if (!longer) {
      if (!exact) return false
      cancel()
      run(exact.action.id)
      return true
    }
    typed.set(seq)
    if (exact && seq[0] !== leaderKey()) {
      timer = timers.set(() => {
        cancel()
        run(exact.action.id)
      }, settings().leaderTimeoutMs)
    }
    return true
  }

  function handle(key: string, scopes: readonly ActionScope[]): boolean {
    const name = normaliseKey(key)
    const prefix = typed.get()
    stopTimer()
    if (prefix.length && name === "esc") {
      cancel()
      return true
    }
    const table = resolve(scopes)
    active.set(scopes)
    if (prefix.length) {
      if (step([...prefix, name], table)) return true
      cancel()
      if (prefix[0] === leaderKey()) return true
    }
    return step([name], table)
  }

  const pending = memo<PendingKeys | undefined>(() => {
    version.get()
    const prefix = typed.get()
    if (!prefix.length) return undefined
    const head = `${prefix.join(" ")} `
    const next = new Map<string, string>()
    for (const [seq, binding] of resolve(active.get())) {
      if (!seq.startsWith(head)) continue
      const key = binding.keys[prefix.length]!
      // A key that only opens a deeper level has no action of its own to name.
      if (binding.keys.length === prefix.length + 1) next.set(key, binding.action.title)
      else if (!next.has(key)) next.set(key, "more…")
    }
    return {
      typed: prefix.map(keyLabel),
      next: [...next].map(([key, title]) => ({ key: keyLabel(key), title })),
    }
  })

  function add(action: SpozyAction): () => void {
    actions.set(action.id, action)
    version.set((v) => v + 1)
    return () => {
      if (actions.get(action.id) !== action) return
      actions.delete(action.id)
      version.set((v) => v + 1)
    }
  }

  function conflicts(): KeyConflict[] {
    const seen = new Map<string, KeyConflict>()
    for (const { action, keys } of allBindings()) {
      const key = keys.map(keyLabel).join(" ")
      const slot = `${action.scope} ${key}`
      const entry = seen.get(slot) ?? { scope: action.scope, key, ids: [] }
      if (!entry.ids.includes(action.id)) entry.ids.push(action.id)
      seen.set(slot, entry)
    }
    return [...seen.values()].filter((c) => c.ids.length > 1)
  }

  function invalid(): InvalidBinding[] {
    const leader = leaderKey()
    const leaderUsed = allBindings().some((b) => b.keys.length > 1 && b.keys[0] === leader)
    return Object.entries(settings().keys).flatMap(([id, keys]) => {
      if (!actions.has(id)) return [{ id, key: keys.join(", "), reason: "unknown action" }]
      return keys.flatMap((key) => {
        const parsed = parseSequence(key, leader)
        if (!parsed) return [{ id, key, reason: "not a key" }]
        if (leaderUsed && parsed.length === 1 && parsed[0] === leader) {
          return [{ id, key, reason: "the leader key alone never fires" }]
        }
        return []
      })
    })
  }

  return {
    add,
    list: () => [...actions.values()],
    run,
    keysFor: (id) => {
      const action = actions.get(id)
      return action ? bindingsOf(action).map((b) => b.keys.map(keyLabel).join(" ")) : []
    },
    pending,
    handle,
    cancel,
    conflicts,
    invalid,
  }
}

import { signal } from "@zaly/tui"
import { defaultActions, type ActionHandlers } from "../../src/actions/defaults"
import { createActions, type Timers } from "../../src/actions/registry"
import type { Settings, SpozyAction } from "../../src/contracts"

export function fakeTimers() {
  let now = 0
  let ids = 0
  const queue = new Map<number, { at: number; fn: () => void }>()
  const timers: Timers = {
    set: (fn, ms) => {
      queue.set(++ids, { at: now + ms, fn })
      return ids
    },
    clear: (id) => void queue.delete(id as number),
  }
  const advance = (ms: number) => {
    now += ms
    for (const [id, task] of queue) {
      if (task.at > now) continue
      queue.delete(id)
      task.fn()
    }
  }
  return { timers, advance }
}

export function setup(keys: Settings["keys"] = {}) {
  const settings = signal({ leader: "space", leaderTimeoutMs: 500, keys } as Settings)
  const clock = fakeTimers()
  const errors: [unknown, string][] = []
  const registry = createActions(settings.get, {
    timers: clock.timers,
    onError: (error, id) => errors.push([error, id]),
  })
  const ran: string[] = []
  const patch = (next: Partial<Settings>) => settings.set((s) => ({ ...s, ...next }))
  const add = (id: string, scope: SpozyAction["scope"], ...keys: string[]) =>
    registry.add({ id, title: id, scope, keys, run: () => void ran.push(id) })
  return { registry, clock, errors, ran, patch, add }
}

/** Handlers that record `name:argument`. */
export function recorder() {
  const calls: string[] = []
  const handlers = new Proxy({} as ActionHandlers, {
    get: (_, name: string) => (arg?: unknown) => void calls.push(arg === undefined ? name : `${name}:${arg}`),
  })
  return { calls, actions: defaultActions(handlers) }
}

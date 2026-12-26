/**
 * `add_to_queue` replies carry no id, so only one is in flight at a time and
 * the next `command_result` or `error` belongs to it.
 */
import type { Clock } from "./clock"

type Pending = { uri: string; resolve: (ok: boolean) => void }

export function createAddQueue(clock: Clock, send: (uri: string) => boolean, timeoutMs: number) {
  const waiting: Pending[] = []
  let current: Pending | undefined
  let timer: unknown

  function next(): void {
    current = waiting.shift()
    if (!current) return
    if (!send(current.uri)) return finish(false)
    timer = clock.setTimeout(expire, timeoutMs)
  }

  function finish(ok: boolean): void {
    clock.clearTimeout(timer)
    current?.resolve(ok)
    next()
  }

  // A late reply must not be credited to the next add, so hold the slot a while longer.
  function expire(): void {
    current?.resolve(false)
    timer = clock.setTimeout(() => finish(false), timeoutMs)
  }

  return {
    add(uri: string): Promise<boolean> {
      return new Promise((resolve) => {
        waiting.push({ uri, resolve })
        if (!current) next()
      })
    },
    settle(ok: boolean): void {
      if (current) finish(ok)
    },
    clear(): void {
      clock.clearTimeout(timer)
      for (const pending of [current, ...waiting.splice(0)]) pending?.resolve(false)
      current = undefined
    },
  }
}

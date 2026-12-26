/** Recording new keys for an action, and what they would clash with. */
import type { ActionRegistry } from "../../contracts"
import { keyLabel, LEADER_TOKEN, parseSequence } from "../../actions/keys"

/** The sequence as settings store it. */
export function sequenceText(keys: readonly string[], leader: string): string {
  return keys.map((key, i) => (i === 0 && keys.length > 1 && key === leader ? LEADER_TOKEN : keyLabel(key))).join(" ")
}

export function conflictsFor(
  actions: ActionRegistry,
  target: string,
  keys: readonly string[],
  leader: string,
  keysOf: (id: string) => readonly string[],
): string[] {
  return actions.list().flatMap((action) => {
    if (action.id === target) return []
    for (const text of keysOf(action.id)) {
      const other = parseSequence(text, leader)
      if (!other) continue
      const shared = Math.min(keys.length, other.length)
      if (!keys.slice(0, shared).every((key, i) => other[i] === key)) continue
      // A shared leader is how sequences are meant to work.
      if (keys.length === other.length) return [`${action.title} (${action.scope})`]
      return [`${action.title} (${action.scope}, starts the same)`]
    }
    return []
  })
}

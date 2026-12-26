/** Popup key handling that follows the user's bindings, without running app actions. */
import type { ActionRegistry } from "../../contracts"
import { keyLabel, parseSequence } from "../../actions/keys"

/** Would this key type something into a text field? */
export const printable = (name: string) => name === "space" || [...keyLabel(name)].length === 1

/** Editing keys stay with the text field even when a list action uses them. */
const EDITING = new Set(["home", "end", "left", "right", "backspace", "delete"])

/** Ids in priority order. Feed it key names; it returns the action they complete. */
export function matcher(actions: ActionRegistry, ids: readonly string[]) {
  let prefix: string[] = []
  const sequences = (id: string) =>
    actions.keysFor(id).flatMap((text) => {
      const keys = parseSequence(text, "space")
      return keys ? [keys] : []
    })

  function step(name: string): { id?: string; pending?: boolean } {
    const typed = [...prefix, name]
    let pending = false
    for (const id of ids) {
      for (const keys of sequences(id)) {
        if (!typed.every((key, i) => keys[i] === key)) continue
        if (keys.length === typed.length) {
          prefix = []
          return { id }
        }
        pending = true
      }
    }
    if (pending) {
      prefix = typed
      return { pending }
    }
    if (!prefix.length) return {}
    prefix = []
    return step(name)
  }

  /** While typing only keys that cannot be text reach the list. */
  function typing(name: string): string | undefined {
    if (printable(name) || EDITING.has(name)) return
    return ids.find((id) => sequences(id).some((keys) => keys.length === 1 && keys[0] === name))
  }

  return { step, typing }
}

/** The first key of an action, for hints. */
export const keyFor = (actions: ActionRegistry, id: string) => actions.keysFor(id)[0]

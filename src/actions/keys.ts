/** Key names, in the canonical form @zaly/tui emits ("shift-h", "space", "ctrl-o"). */
import { canonical, isKeyPattern, type KeyEvent } from "@zaly/tui/keys"

export const LEADER_TOKEN = "<leader>"

/** "H" -> "shift-h", " " -> "space". Unknown names come back unchanged. */
export function normaliseKey(key: string): string {
  return isKeyPattern(key) ? canonical(key) : key
}

/** The name to pass to `handle()` for a zaly key event. */
export function keyName(event: KeyEvent): string {
  const { text, ctrl, alt, meta } = event
  // Some keyboard protocols send "?" as shift + "?" (or shift + "/"): trust the typed text.
  const typed = !ctrl && !alt && !meta && text !== undefined && text !== " " && [...text].length === 1
  return typed ? normaliseKey(text) : canonical(event)
}

/** For display: "shift-h" -> "H". The result parses back to the same key. */
export function keyLabel(key: string): string {
  return /^shift-[a-z]$/.test(key) ? key.slice(-1).toUpperCase() : key
}

/** "g g" or "<leader> t" -> canonical keys, or undefined if any part is not a key. */
export function parseSequence(sequence: string, leader: string): string[] | undefined {
  const parts =
    sequence.length === 1
      ? [sequence]
      : sequence.replace(/<leader>/gi, ` ${LEADER_TOKEN} `).trim().split(/\s+/)
  const keys: string[] = []
  for (const part of parts) {
    if (part.toLowerCase() === LEADER_TOKEN) keys.push(leader)
    else if (isKeyPattern(part)) keys.push(canonical(part))
    else return undefined
  }
  return keys
}

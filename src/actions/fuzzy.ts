/** Ranked fuzzy filter for the command palette. zaly's matcher is not exported. */
import type { SpozyAction } from "../contracts"

/** Score of `word` as a subsequence of `text`, or undefined if it is not one. */
function scoreFrom(word: string, text: string, start: number): number | undefined {
  let score = 0
  let last = -2
  let at = start
  for (const char of word) {
    const found = text.indexOf(char, at)
    if (found === -1) return undefined
    score += 1
    if (found === last + 1) score += 4
    if (found === 0 || /[\s./-]/.test(text[found - 1]!)) score += 6
    last = found
    at = found + 1
  }
  return score
}

/** Best alignment over every place the first letter occurs. */
export function fuzzyScore(word: string, text: string): number | undefined {
  let best: number | undefined
  for (let at = text.indexOf(word[0] ?? ""); at !== -1; at = text.indexOf(word[0]!, at + 1)) {
    const score = scoreFrom(word, text, at)
    if (score !== undefined && (best === undefined || score > best)) best = score
    if (!word) break
  }
  return best
}

function scoreAction(words: string[], action: SpozyAction): number | undefined {
  const title = action.title.toLowerCase()
  const id = action.id.toLowerCase()
  let total = 0
  for (const word of words) {
    const inTitle = fuzzyScore(word, title)
    const inId = fuzzyScore(word, id)
    if (inTitle === undefined && inId === undefined) return undefined
    // A title match outranks the same match on the id.
    total += Math.max(inTitle === undefined ? 0 : inTitle * 2, inId ?? 0)
  }
  return total
}

/** Every word must match. Best first; ties go to the shorter title. */
export function filterActions(actions: readonly SpozyAction[], query: string): SpozyAction[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return [...actions]
  return actions
    .flatMap((action) => {
      const score = scoreAction(words, action)
      return score === undefined ? [] : [{ action, score }]
    })
    .sort((a, b) => b.score - a.score || a.action.title.length - b.action.title.length)
    .map((hit) => hit.action)
}

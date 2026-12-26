/** Measuring and fitting plain text by display width (wide characters and emoji included). */

const segmenter = new Intl.Segmenter()

export const width = (text: string) => Bun.stringWidth(text)

/** Names come from outside: newlines and escapes would break the frame. */
export const clean = (text: string) => text.replace(/[\p{Cc}\u2028\u2029]+/gu, " ")

export function truncate(text: string, max: number): string {
  if (max <= 0) return ""
  const plain = clean(text)
  if (width(plain) <= max) return plain
  let out = ""
  let used = 0
  for (const { segment } of segmenter.segment(plain)) {
    const next = width(segment)
    if (used + next > max - 1) break
    out += segment
    used += next
  }
  return `${out}…`
}

/** Pad to exactly `max` cells. The text may be styled but must already fit. */
export const pad = (text: string, max: number) => text + " ".repeat(Math.max(0, max - width(text)))

export const padStart = (text: string, max: number) => " ".repeat(Math.max(0, max - width(text))) + text

/** Truncate and pad plain text into a column of `max` cells. */
export const column = (text: string, max: number) => pad(truncate(text, max), max)

export function centre(text: string, max: number): string {
  return " ".repeat(Math.max(0, Math.floor((max - width(text)) / 2))) + text
}

export function time(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return ""
  const total = Math.floor(ms / 1000)
  const seconds = String(total % 60).padStart(2, "0")
  const minutes = Math.floor(total / 60)
  if (minutes < 60) return `${minutes}:${seconds}`
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}:${seconds}`
}

/** Break plain text into lines of at most `max` cells. */
export function wrap(text: string, max: number): string[] {
  if (max <= 0) return []
  const lines: string[] = []
  let line = ""
  for (const word of clean(text).split(" ")) {
    const joined = line ? `${line} ${word}` : word
    if (width(joined) <= max) line = joined
    else {
      if (line) lines.push(line)
      line = truncate(word, max)
    }
  }
  if (line) lines.push(line)
  return lines
}

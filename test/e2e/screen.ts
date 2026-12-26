/** An xterm that answers what spozy asks a terminal, so it starts as it would in a real one. */
import { Terminal } from "@xterm/headless"

export type ScreenOptions = {
  cols: number
  rows: number
  /** Claim to be kitty, so cover art is sent as graphics. */
  kitty?: boolean
  /** Claim to be herdr: pictures work, but each floats above the text until deleted. */
  floating?: boolean
  reply(data: string): void
}

/** xterm.js defaults to Unicode 6 widths, which would break every line with an emoji in it. */
function widths(term: Terminal): void {
  const wcwidth = (cp: number) => Bun.stringWidth(String.fromCodePoint(cp)) as 0 | 1 | 2
  term.unicode.register({
    version: "bun",
    wcwidth,
    charProperties(cp, preceding) {
      let width = wcwidth(cp)
      let join = width === 0 && preceding !== 0
      if (join) {
        const before = ((preceding >> 1) & 3) as 0 | 1 | 2
        if (before === 0) join = false
        else width = before
      }
      return (width << 1) | (join ? 1 : 0)
    },
  })
  term.unicode.activeVersion = "bun"
}

const COLOURS: Record<number, string> = { 10: "c0c0/caca/f5f5", 11: "1a1a/1b1b/2626" }

export function createScreen(opts: ScreenOptions) {
  const term = new Terminal({ cols: opts.cols, rows: opts.rows, allowProposedApi: true, scrollback: 200 })
  widths(term)
  // cursor position and device attributes are answered by xterm itself
  term.onData(opts.reply)
  term.parser.registerCsiHandler({ prefix: ">", final: "q" }, () => {
    opts.reply(`\x1bP>|${opts.floating ? "herdr(0.9.5)" : opts.kitty ? "kitty(0.40.0)" : "headless(6.0)"}\x1b\\`)
    return true
  })
  for (const [code, colour] of Object.entries(COLOURS)) {
    term.parser.registerOscHandler(Number(code), (data) => {
      if (data === "?") opts.reply(`\x1b]${code};rgb:${colour}\x1b\\`)
      return data === "?"
    })
  }
  term.parser.registerOscHandler(4, (data) => {
    const [index, value] = data.split(";")
    if (value === "?") opts.reply(`\x1b]4;${index};rgb:8080/8080/8080\x1b\\`)
    return value === "?"
  })

  function lines(): string[] {
    const buffer = term.buffer.active
    return Array.from({ length: term.rows }, (_, y) => buffer.getLine(buffer.baseY + y)?.translateToString(true) ?? "")
  }

  return { term, lines, text: () => lines().join("\n") }
}

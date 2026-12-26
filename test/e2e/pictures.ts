/** What a terminal that floats pictures above the text would be showing. */
import { Terminal } from "@xterm/headless"

export type Shown = { image: string; row: number; col: number; width: number; height: number }

const GRAPHICS = /\x1b_G([^;\x1b]*)[^\x1b]*\x1b\\/g
const MARK = 7777

/** Replays the output, noting the cursor wherever a picture is placed. */
export async function floatingPictures(output: string, cols: number, rows: number): Promise<Shown[]> {
  const term = new Terminal({ cols, rows, allowProposedApi: true })
  const alive = new Map<string, Shown>()
  term.parser.registerOscHandler(MARK, (data) => {
    const a = Object.fromEntries(data.split(",").map((pair) => pair.split("=")))
    const key = `${a.i}/${a.p}`
    if (a.a === "p" && a.p) {
      const { cursorX, cursorY } = term.buffer.active
      alive.set(key, { image: a.i, row: cursorY + 1, col: cursorX + 1, width: Number(a.c), height: Number(a.r) })
    } else if (a.a === "d") {
      if (a.d === "a" || a.d === "A") alive.clear()
      else if (a.p) alive.delete(key)
      else for (const other of alive.keys()) if (other.startsWith(`${a.i}/`)) alive.delete(other)
    }
    return true
  })
  await new Promise<void>((done) => term.write(output.replace(GRAPHICS, `\x1b]${MARK};$1\x07`), done))
  term.dispose()
  return [...alive.values()]
}

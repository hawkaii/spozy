/**
 * Keeps floating pictures where they belong.
 *
 * Terminals such as herdr, WezTerm and Konsole draw pictures above the text and
 * keep them until told otherwise. zaly 0.17 hides the command that places one
 * inside a row of text. That goes wrong twice: a popup cutting the row in two
 * repeats the command on its far side, which moves the picture there, and
 * nothing ever deletes a picture whose row has gone.
 *
 * So the commands are taken out of the rows here, and each frame places or
 * deletes pictures by position. kitty and ghostty draw pictures as text and
 * never come through this.
 */
import type { Renderer as ZalyRenderer } from "@zaly/tui"
import type { Renderer } from "./context"

type Frame = ReturnType<ZalyRenderer["frame"]["begin"]>
type Rect = { x: number; y: number; width: number; height: number }
export type Placed = Rect & { key: string; seq: string; layer: number }

const TMUX = "\x1bPtmux;"
// Inside tmux the whole command is wrapped, with every escape doubled.
const PLACE = /\x1bPtmux;\x1b\x1b_Ga=p,[^\x1b]*\x1b\x1b\\\x1b\\|\x1b_Ga=p,[^\x1b]*\x1b\\/g

const field = (seq: string, name: string) => new RegExp(`[,_G]${name}=(\\d+)`).exec(seq)?.[1]

/** Split a row into its text and the pictures it places. `x` and `y` are 1-based. */
export function takePictures(row: string, x: number, y: number, layer: number): { text: string; pictures: Placed[] } {
  if (!row.includes("_Ga=p,")) return { text: row, pictures: [] }
  const pictures: Placed[] = []
  const text = row.replace(PLACE, (seq, at: number) => {
    pictures.push({
      key: `${field(seq, "i")},p=${field(seq, "p")}`,
      seq,
      layer,
      x: x + Bun.stringWidth(row.slice(0, at)),
      y,
      width: Number(field(seq, "c") ?? 1),
      height: Number(field(seq, "r") ?? 1),
    })
    return ""
  })
  return { text, pictures }
}

export const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

function removal({ key, seq }: Placed): string {
  const command = `\x1b_Ga=d,d=i,i=${key},q=2\x1b\\`
  return seq.startsWith(TMUX) ? `${TMUX}${command.replaceAll("\x1b", "\x1b\x1b")}\x1b\\` : command
}

export function keepPicturesInPlace(renderer: Renderer): void {
  let shown = new Map<string, Placed>()
  let layers: Rect[] = []
  // zaly announces every layer, bottom first, right before drawing them in that order.
  renderer.overlay.on("render-node", ({ x, y, width, height }) => void layers.push({ x, y, width, height }))

  const begin = renderer.frame.begin.bind(renderer.frame)
  renderer.frame.begin = () => {
    const frame: Frame = begin()
    const pictures: Placed[] = []
    layers = []
    let layer = 0
    let drawn = 0

    // The mini player is drawn below all layers, so its rows come first.
    let scanned = false
    const scan = () => {
      if (scanned) return
      scanned = true
      for (let row = 1; row <= frame.terminal.rows; row++) {
        const taken = takePictures(frame.get(row), 1, row, -1)
        if (!taken.pictures.length) continue
        pictures.push(...taken.pictures)
        frame.set(row, taken.text)
      }
    }

    const overlay = frame.overlay.bind(frame)
    frame.overlay = (row, col, content) => {
      scan()
      while (layer < layers.length && drawn >= layers[layer]!.height) {
        layer++
        drawn = 0
      }
      drawn++
      const taken = takePictures(content, col, row, layer)
      pictures.push(...taken.pictures)
      overlay(row, col, taken.text)
    }

    const paint = frame.paint.bind(frame)
    frame.paint = (...args) => {
      scan()
      const next = new Map<string, Placed>()
      for (const picture of pictures) {
        if (!layers.some((rect, i) => i > picture.layer && overlaps(rect, picture))) next.set(picture.key, picture)
      }
      const commands: string[] = []
      for (const [key, old] of shown) if (!next.has(key)) commands.push(removal(old))
      for (const [key, { x, y, seq }] of next) {
        const old = shown.get(key)
        // Rewriting its first row may have wiped the picture, for instance after a resize.
        const rewritten = frame.current[y - 1] !== frame.get(y)
        if (old && old.x === x && old.y === y && old.seq === seq && !rewritten) continue
        commands.push(`\x1b7${frame.terminal.moveTo(y, x)}${seq}\x1b8`)
      }
      shown = next
      if (commands.length) {
        frame.flush()
        frame.queue((terminal) => terminal.write(commands.join("")))
      }
      return paint(...args)
    }
    return frame
  }
}

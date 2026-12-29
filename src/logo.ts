/** The spozy wordmark: half-block letters with a sleepy cat in headphones for the "o". */
export const LOGO = [
  "                z z",
  "▄▀▀▀ █▀▀▄ ╭/\\_/\\╮ ▀▀▀█ █  █",
  "▀▀▀▄ █▀▀  █- ω -█ ▄▀▀  ▀▀▀█",
  "▀▀▀  ▀     ╰───╯  ▀▀▀▀ ▀▀▀",
]

type Rgb = readonly [number, number, number]
const FROM: Rgb = [255, 95, 210]
const TO: Rgb = [139, 92, 246]
const HEADPHONES: Rgb = [255, 79, 163]
const FUR: Rgb = [255, 200, 154]
const SLEEP: Rgb = [154, 143, 176]
/** Columns the cat covers. */
export const CAT = { from: 10, to: 16 }
export const WIDTH = Math.max(...LOGO.map((row) => row.length))

/** Letters fade from pink to purple; the cat keeps its own colours. */
export function logoColour(row: number, column: number): Rgb {
  if (row === 0) return SLEEP
  if (column >= CAT.from && column <= CAT.to) return "█╭╮".includes(LOGO[row]![column]!) ? HEADPHONES : FUR
  const t = column / (WIDTH - 1)
  return [0, 1, 2].map((i) => Math.round(FROM[i]! + (TO[i]! - FROM[i]!) * t)) as unknown as Rgb
}

export function logo(colour = !process.env.NO_COLOR): string {
  if (!colour) return LOGO.join("\n")
  return LOGO.map((text, row) => {
    const cells = [...text].map((c, column) => (c === " " ? c : `\x1b[38;2;${logoColour(row, column).join(";")}m${c}`))
    return `${cells.join("")}\x1b[0m`
  }).join("\n")
}

/** For the top of a message: nothing when the output is piped to a file or another program. */
export const logoHeader = (tty = process.stdout.isTTY): string => (tty ? `\n${logo()}\n\n` : "")

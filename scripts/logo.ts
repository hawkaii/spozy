/** Draw the text logo as docs/media/logo.svg, in shapes, so it looks the same without the font. */
import { join } from "node:path"
import { LOGO, logoColour } from "../src/logo"

const W = 12
const H = 26
const PAD = 30
const width = Math.max(...LOGO.map((row) => row.length)) * W + PAD * 2
const height = LOGO.length * H + PAD * 2 - 8

/** Line characters as strokes inside a 12x26 cell. */
const STROKES: Record<string, string> = {
  "/": "M1 24L11 2",
  "\\": "M1 2L11 24",
  _: "M0 24H12",
  "-": "M2 13H10",
  "─": "M0 13H12",
  "╭": "M6 26V20Q6 13 12 13",
  "╮": "M0 13Q6 13 6 20V26",
  "╰": "M6 0V6Q6 13 12 13",
  "╯": "M0 13Q6 13 6 6V0",
  z: "M2 10H10L2 20H10",
  ω: "M3 10Q0 18 3.5 18Q6 18 6 13Q6 18 8.5 18Q12 18 9 10",
}
const BLOCKS: Record<string, [number, number]> = { "█": [0, H], "▀": [0, H / 2], "▄": [H / 2, H / 2] }

const shapes = LOGO.flatMap((text, row) =>
  [...text].flatMap((c, column) => {
    if (c === " ") return []
    const colour = `rgb(${logoColour(row, column).join(",")})`
    const [x, y] = [PAD + column * W, PAD - 8 + row * H]
    const block = BLOCKS[c]
    if (block) return `<rect x="${x}" y="${y + block[0]}" width="${W}" height="${block[1]}" fill="${colour}" shape-rendering="crispEdges"/>`
    const stroke = STROKES[c]
    if (!stroke) throw new Error(`no drawing for ${c}`)
    return `<path transform="translate(${x} ${y})" d="${stroke}" stroke="${colour}"/>`
  }),
)
await Bun.write(
  join(import.meta.dir, "../docs/media/logo.svg"),
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="spozy">
<rect width="${width}" height="${height}" rx="14" fill="#1a1426"/>
<g fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
${shapes.join("\n")}
</g>
</svg>
`,
)

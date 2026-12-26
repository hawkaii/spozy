/** Colours of a cover image. */
import { Vibrant } from "node-vibrant/node"

export type Palette = {
  /** The colour covering most of the image. */
  dominant: `#${string}`
  /** Vibrant first; some may be synthesised by node-vibrant. */
  colours: `#${string}`[]
}

const ORDER = ["Vibrant", "LightVibrant", "DarkVibrant", "Muted", "LightMuted", "DarkMuted"] as const

const cache = new Map<string, Promise<Palette>>()

async function extract(path: string): Promise<Palette> {
  const swatches = await Vibrant.from(path).getPalette()
  const found = ORDER.flatMap((name) => swatches[name] ?? [])
  const top = found.toSorted((a, b) => b.population - a.population)[0]
  if (!top) throw new Error(`no colours found in ${path}`)
  return { dominant: top.hex as `#${string}`, colours: found.map((s) => s.hex as `#${string}`) }
}

export function paletteFromCover(path: string): Promise<Palette> {
  let palette = cache.get(path)
  if (!palette) {
    palette = extract(path)
    cache.set(path, palette)
    palette.catch(() => cache.delete(path))
  }
  return palette
}

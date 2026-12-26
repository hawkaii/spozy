/** Cover art drawn on first use, one palette per album. */
import { existsSync, mkdirSync } from "node:fs"
import { rename } from "node:fs/promises"
import { basename, dirname } from "node:path"
import sharp from "sharp"

function svg(n: number): string {
  // golden angle: neighbouring albums never look alike
  const hue = (n * 137.5) % 360
  const colour = (shift: number, light: number) => `hsl(${(hue + shift) % 360},65%,${light}%)`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300">
    <defs><linearGradient id="g" x2="1" y2="1">
      <stop offset="0" stop-color="${colour(0, 25)}"/><stop offset="1" stop-color="${colour(60, 55)}"/>
    </linearGradient></defs>
    <rect width="300" height="300" fill="url(#g)"/>
    <circle cx="${90 + (n % 4) * 40}" cy="${110 + (n % 3) * 30}" r="${60 + (n % 5) * 10}" fill="${colour(180, 70)}"/>
    <rect x="0" y="${200 + (n % 3) * 20}" width="300" height="24" fill="${colour(300, 80)}"/>
  </svg>`
}

export async function cacheCover(url: string | undefined): Promise<string | undefined> {
  if (!url) return undefined
  if (existsSync(url)) return url
  const n = Number(/al(\d+)\.png$/.exec(basename(url))?.[1] ?? NaN)
  if (!Number.isFinite(n)) return undefined
  mkdirSync(dirname(url), { recursive: true })
  const temp = `${url}.${Math.random().toString(36).slice(2)}.tmp`
  await sharp(Buffer.from(svg(n))).png().toFile(temp)
  await rename(temp, url)
  return url
}

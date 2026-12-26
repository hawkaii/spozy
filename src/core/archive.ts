/** Unpack the Soloist `.tar.gz`, refusing anything that could write outside the target. */
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { gunzipSync } from "node:zlib"

const BLOCK = 512
const EXPANDED_LIMIT = 160 * 1024 * 1024
const WANTED = ["soloist", "CHANGELOG.md", "THIRD_PARTY_LICENSES.txt"]

export type TarEntry = { name: string; type: "file" | "dir"; data: Uint8Array }

const decoder = new TextDecoder()

function field(header: Uint8Array, start: number, length: number): string {
  const bytes = header.subarray(start, start + length)
  const end = bytes.indexOf(0)
  return decoder.decode(end < 0 ? bytes : bytes.subarray(0, end))
}

function checkName(name: string): void {
  if (!name || name.startsWith("/") || name.includes("\\") || name.split("/").includes("..")) {
    throw new Error(`unsafe path in archive: ${name}`)
  }
}

/** `path=` from a pax extended header. */
function paxPath(data: Uint8Array): string | undefined {
  const text = decoder.decode(data)
  if (/ (linkpath|size)=/.test(text)) throw new Error("unsupported pax header in archive")
  return /(?:^|\n)\d+ path=([^\n]*)/.exec(text)?.[1]
}

export function readTar(tar: Uint8Array): TarEntry[] {
  const entries: TarEntry[] = []
  let longName: string | undefined
  for (let at = 0; at + BLOCK <= tar.length; ) {
    const header = tar.subarray(at, at + BLOCK)
    if (header.every((b) => b === 0)) break
    const size = parseInt(field(header, 124, 12).trim() || "0", 8)
    if (!Number.isSafeInteger(size) || size < 0 || at + BLOCK + size > tar.length) {
      throw new Error("truncated or malformed archive")
    }
    const data = tar.subarray(at + BLOCK, at + BLOCK + size)
    at += BLOCK + Math.ceil(size / BLOCK) * BLOCK
    const type = field(header, 156, 1)
    if (type === "g") continue
    if (type === "x") longName = paxPath(data)
    else if (type === "L") longName = field(data, 0, data.length)
    else {
      const prefix = field(header, 257, 5) === "ustar" ? field(header, 345, 155) : ""
      const name = longName ?? (prefix ? `${prefix}/` : "") + field(header, 0, 100)
      longName = undefined
      checkName(name)
      if (type !== "" && type !== "0" && type !== "5") throw new Error(`link or special file in archive: ${name}`)
      entries.push({ name, type: type === "5" ? "dir" : "file", data })
    }
  }
  return entries
}

/** Write the executable and its notices flat into `dir`. */
export function extractSoloist(archive: Uint8Array, dir: string): void {
  const seen = new Set<string>()
  // Validate every entry before writing any.
  const wanted = readTar(gunzipSync(archive, { maxOutputLength: EXPANDED_LIMIT })).flatMap((entry) => {
    const name = entry.name.slice(entry.name.lastIndexOf("/") + 1)
    if (entry.type !== "file" || !WANTED.includes(name)) return []
    if (seen.has(name)) throw new Error(`duplicate entry in archive: ${name}`)
    seen.add(name)
    return [{ name, data: entry.data }]
  })
  if (!seen.has("soloist")) throw new Error("no soloist executable in archive")
  for (const { name, data } of wanted) {
    writeFileSync(join(dir, name), data, { flag: "wx", mode: name === "soloist" ? 0o700 : 0o600 })
  }
}

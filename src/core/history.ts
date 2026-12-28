/** What spozy remembers between runs: where you left off, and the playlists you played. */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import type { Media, Resume } from "../contracts"

export type History = {
  /** The song and position last left off at, or undefined. */
  resume(): Resume | undefined
  saveResume(value: Resume | undefined): void
  /** Recently played playlists and albums, newest first. */
  recent(): Media[]
  saveRecent(list: readonly Media[]): void
}

/** How many recently played playlists are kept. */
export const RECENT_LIMIT = 5

function read<T>(file: string): T | undefined {
  if (!existsSync(file)) return undefined
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T
  } catch {
    return undefined
  }
}

function write(file: string, value: unknown): void {
  try {
    mkdirSync(dirname(file), { recursive: true })
    const temp = `${file}.${process.pid}.tmp`
    writeFileSync(temp, JSON.stringify(value, null, 2))
    renameSync(temp, file)
  } catch {
    // A read-only or missing state folder must never stop the music.
  }
}

function isMedia(value: unknown): value is Media {
  const media = value as Media | undefined
  return (
    typeof media === "object" &&
    media !== null &&
    typeof media.uri === "string" &&
    typeof media.name === "string" &&
    typeof media.kind === "string"
  )
}

export function createHistory(dir: string): History {
  const resumeFile = join(dir, "continue.json")
  const recentFile = join(dir, "recent-contexts.json")
  return {
    resume() {
      const saved = read<Resume>(resumeFile)
      if (!saved || !isMedia(saved.track) || typeof saved.positionMs !== "number") return undefined
      return {
        track: saved.track,
        positionMs: Math.max(0, Math.round(saved.positionMs)),
        ...(isMedia(saved.context) ? { context: saved.context } : {}),
      }
    },
    saveResume(value) {
      if (value) write(resumeFile, value)
    },
    recent() {
      const list = read<Media[]>(recentFile)
      return Array.isArray(list) ? list.filter(isMedia).slice(0, RECENT_LIMIT) : []
    },
    saveRecent(list) {
      write(recentFile, list.slice(0, RECENT_LIMIT))
    },
  }
}

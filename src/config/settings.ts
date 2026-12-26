/** ~/.config/spozy/config.json, loaded, previewed and saved. */
import { randomUUID } from "node:crypto"
import { chmodSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { signal } from "@zaly/tui"
import type { DeepPartial, Settings, SettingsIssue, SettingsStore } from "../contracts.ts"
import { deepMerge, isObj, parseSettings, type Obj } from "./parse.ts"
import { configDir, type Env } from "./paths.ts"

export { defaultSettings } from "./parse.ts"

const chosen = new WeakSet<Settings>()

/** Whether `motion.level` came from the user rather than the default. */
export const motionLevelChosen = (settings: Settings) => chosen.has(settings)

type Read = { raw: Obj; broken?: string }

function read(file: string): Read {
  try {
    const raw: unknown = JSON.parse(readFileSync(file, "utf8"))
    return isObj(raw) ? { raw } : { raw: {}, broken: "the file is not a JSON object" }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { raw: {} }
    return { raw: {}, broken: (error as Error).message }
  }
}

function writeAtomic(path: string, text: string) {
  let file = path
  let mode = 0o600
  try {
    // Follow a symlinked config (dotfiles) so the link survives the rename.
    file = realpathSync(path)
    mode = statSync(file).mode & 0o777
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
  }
  mkdirSync(dirname(file), { recursive: true })
  const temp = `${file}.${randomUUID()}.tmp`
  try {
    writeFileSync(temp, text, { mode, flag: "wx" })
    chmodSync(temp, mode)
    renameSync(temp, file)
  } finally {
    rmSync(temp, { force: true })
  }
}

function build(raw: Obj) {
  const result = parseSettings(raw)
  const level = isObj(raw.motion) ? raw.motion.level : undefined
  if (level !== undefined && level === result.settings.motion.level) chosen.add(result.settings)
  return result
}

export function createSettings(opts: { env?: Env } = {}): SettingsStore {
  const file = join(configDir(opts.env), "config.json")
  const [current, setCurrent] = signal<Settings>(parseSettings({}).settings)
  const [issues, setIssues] = signal<readonly SettingsIssue[]>([])
  let disk: Read = { raw: {} }
  let previewed: Obj = {}
  let queue: Promise<unknown> = Promise.resolve()

  function refresh() {
    const problems = disk.broken ? [{ path: file, message: `using defaults: ${disk.broken}` }] : []
    setIssues([...problems, ...build(disk.raw).issues])
    setCurrent(build(deepMerge(disk.raw, previewed)).settings)
  }

  /** Throws when the patch itself holds a bad value. */
  function check(patch: Obj) {
    const bad = parseSettings(patch).issues
    if (bad.length) throw new Error(bad.map((i) => `${i.path}: ${i.message}`).join("; "))
  }

  function write(patch: Obj) {
    check(patch)
    const latest = read(file)
    if (latest.broken) {
      disk = latest
      refresh()
      throw new Error(`not saving, fix ${file} first: ${latest.broken}`)
    }
    const raw = deepMerge(latest.raw, patch)
    writeAtomic(file, JSON.stringify(raw, null, 2) + "\n")
    disk = { raw }
    previewed = {}
    refresh()
  }

  disk = read(file)
  refresh()

  return {
    current,
    issues,
    preview(patch: DeepPartial<Settings>) {
      // An invalid preview is ignored rather than shown as a default.
      if (parseSettings(patch as Obj).issues.length) return
      previewed = deepMerge(previewed, patch as Obj)
      refresh()
    },
    cancelPreview() {
      previewed = {}
      refresh()
    },
    save(patch: DeepPartial<Settings>) {
      const done = queue.then(() => write(patch as Obj))
      queue = done.catch(() => {})
      return done
    },
  }
}

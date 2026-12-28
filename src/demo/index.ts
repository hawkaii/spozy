/** `spozy --demo`: the real app and player against a fake Soloist and Web API. */
import { appendFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { createSettings } from "../config/settings"
import type { Lyrics, Media, Player, SettingsStore, SpotifyApi } from "../contracts"
import { createPlayer } from "../core/player"
import { createFakeApi } from "./api"
import { cacheCover } from "./covers"
import { parseFlags, type DemoFlags } from "./flags"
import { BIG_PLAYLIST, createLibrary, LIKED_CONTEXT } from "./library"
import { getLyrics } from "./lyrics"
import { createFakeSoloist, type FakeSoloist } from "./soloist"

export type DemoDeps = {
  player: Player
  api: SpotifyApi
  settings: SettingsStore
  getLyrics(media: Media, signal?: AbortSignal): Promise<Lyrics | undefined>
  cacheCover(url: string | undefined): Promise<string | undefined>
  /** The fake API answers the Home sections, so the demo is always logged in with them. */
  homeScopesMissing?: () => boolean
  mini?: boolean
  onQuit?: () => void
}

type RunApp = (deps: DemoDeps) => unknown

/** Point every XDG dir into the demo's own folder, so real files are never touched. */
function isolate(flags: DemoFlags): string {
  const dir = flags.dir ? resolve(flags.dir) : mkdtempSync(join(tmpdir(), "spozy-demo-"))
  for (const name of ["config", "state", "cache", "data"]) {
    mkdirSync(join(dir, name), { recursive: true })
    process.env[`XDG_${name.toUpperCase()}_HOME`] = join(dir, name)
  }
  process.env.SOLOIST_DATA_DIR = join(dir, "data", "soloist")
  delete process.env.SPOZY_CLIENT_ID
  if (!flags.dir) {
    process.on("exit", () => rmSync(dir, { recursive: true, force: true }))
    // "exit" does not fire for a killed process; give the app's own handlers a moment first
    for (const signal of ["SIGTERM", "SIGHUP"] as const) process.once(signal, () => setTimeout(() => process.exit(143), 100))
  }
  return dir
}

function startScene(soloist: FakeSoloist, flags: DemoFlags): void {
  if (flags.unpaired) return
  soloist.playback.playUri(flags.big ? BIG_PLAYLIST : LIKED_CONTEXT, flags.playing)
  if (flags.playing) soloist.playback.setActive(true)
}

function breakThings(soloist: FakeSoloist, flags: DemoFlags): void {
  const outage = (ms: number) => {
    soloist.drop()
    setTimeout(() => soloist.start(), ms).unref()
  }
  process.on("SIGUSR2", () => outage(1500))
  const { drop } = flags
  if (drop) setTimeout(() => outage(drop.forS * 1000), drop.afterS * 1000).unref()
}

export function createDemo(args: string[]) {
  const flags = parseFlags(args)
  const dir = isolate(flags)
  const record = flags.log ? (entry: object) => appendFileSync(flags.log!, JSON.stringify(entry) + "\n") : undefined
  const library = createLibrary(join(dir, "cache", "demo-covers"))
  const soloist = createFakeSoloist(library, { paired: !flags.unpaired, delayMs: flags.slow ? 400 : 0, record })
  if (!flags.unavailable) {
    soloist.start()
    startScene(soloist, flags)
    breakThings(soloist, flags)
  }

  const deps: DemoDeps = {
    player: createPlayer({
      discover: () => soloist.endpoints(),
      // never the real one: a fake that is forever "starting" while the server is away
      start: () =>
        flags.unavailable
          ? { missing: "Soloist is not installed (demo)" }
          : { pid: 0, exited: new Promise<number>(() => {}) },
    }),
    api: createFakeApi(library, soloist, {
      loggedOut: flags.loggedOut,
      rateLimited: flags.rateLimited,
      latencyMs: flags.slow ? 2000 : 0,
      record,
    }),
    settings: createSettings(),
    getLyrics,
    cacheCover,
  }

  return {
    deps,
    flags,
    soloist,
    library,
    stop(): void {
      deps.player.stop()
      soloist.stop()
    },
  }
}

async function loadApp(): Promise<RunApp> {
  const { runApp } = await import("../app")
  const { createPopups } = await import("../views/popups/index")
  // the popups fetch covers themselves, so they need the demo's too
  return (deps) => runApp({ ...deps, createPopups: (ctx) => createPopups(ctx, { cover: deps.cacheCover }) })
}

export async function runDemo(args: string[], app?: RunApp): Promise<void> {
  const demo = createDemo(args)
  const run = app ?? (await loadApp())
  await run({
    ...demo.deps,
    mini: demo.flags.mini,
    // The fake API answers the Home sections, so take the demo as logged in with them.
    homeScopesMissing: () => false,
    onQuit() {
      demo.stop()
      process.exit(0)
    },
  })
}

if (import.meta.main) await runDemo(process.argv.slice(2))

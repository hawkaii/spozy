/** A real renderer on a headless terminal, with a fake app around the popups. */
import { createRenderer, effect, signal } from "@zaly/tui"
import { box } from "@zaly/tui/widgets/box"
import { text } from "@zaly/tui/widgets/text"
import { Terminal } from "@xterm/headless"
import { expect } from "bun:test"
import { EventEmitter } from "node:events"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { defaultActions, type ActionHandlers } from "../../src/actions/defaults"
import { keyName } from "../../src/actions/keys"
import { createActions } from "../../src/actions/registry"
import { createSettings } from "../../src/config/settings"
import type { Media, Page, Settings, SpotifyApi } from "../../src/contracts"
import { createMotion } from "../../src/motion/motion"
import type { AppContext, MainView } from "../../src/views/context"
import { createPopups, type PopupOptions } from "../../src/views/popups"

export const sandbox = mkdtempSync(join(tmpdir(), "spozy-popups-"))
process.on("exit", () => rmSync(sandbox, { recursive: true, force: true }))
for (const name of ["CONFIG", "CACHE", "STATE", "DATA"]) process.env[`XDG_${name}_HOME`] = join(sandbox, name)

export const track = (name: string, extra: Partial<Media> = {}): Media => ({
  kind: "track",
  uri: `spotify:track:${name}`,
  name,
  subtitle: "Some Artist",
  durationMs: 215_000,
  ...extra,
})
export const playlist = (name: string, extra: Partial<Media> = {}): Media => ({
  kind: "playlist",
  uri: `spotify:playlist:${name}`,
  name,
  subtitle: "me",
  editable: true,
  ...extra,
})

export type Options = {
  cols?: number
  rows?: number
  api?: Partial<SpotifyApi>
  settings?: object
  motion?: "full" | "off"
  popups?: PopupOptions
}

export async function mount(opts: Options = {}) {
  let cols = opts.cols ?? 120
  let rows = opts.rows ?? 40
  const home = mkdtempSync(join(sandbox, "config-"))
  process.env.XDG_CONFIG_HOME = home
  const configFile = join(home, "spozy", "config.json")
  mkdirSync(join(home, "spozy"), { recursive: true })
  writeFileSync(configFile, JSON.stringify({ motion: { level: opts.motion ?? "off" }, ...opts.settings }))

  const term = new Terminal({ cols, rows, allowProposedApi: true })
  const stdin = Object.assign(new EventEmitter(), { isTTY: false, setEncoding() {}, resume() {}, pause() {} })
  const stdout = Object.assign(new EventEmitter(), { isTTY: false, columns: cols, rows, write: (s: string) => (term.write(s), true) })
  const renderer = await createRenderer({ stdin: stdin as any, stdout: stdout as any, hookSignals: false, altScreen: true })

  const log: string[] = []
  const settings = createSettings()
  const actions = createActions(settings.current)
  const view = signal<MainView>({ type: "home" })
  const page = async (): Promise<Page<Media>> => ({ items: [] })
  const api: SpotifyApi = {
    search: async () => [],
    likedSongs: page,
    playlists: page,
    playlistTracks: page,
    album: async () => ({ media: track("x"), tracks: [] }),
    artist: async () => ({ media: track("x"), songs: [], albums: [] }),
    createPlaylist: async (name) => (log.push(`create ${name}`), playlist(name)),
    addToPlaylist: async (uri, uris) => void log.push(`add ${uris.length} to ${uri}`),
    playInContext: async () => {},
    playContext: async () => {},
    playTracks: async () => {},
    recentlyPlayed: async () => [],
    topTracks: async () => [],
    topArtists: async () => [],
    ...opts.api,
  }

  let popups!: ReturnType<typeof createPopups>
  const ctx: AppContext = {
    renderer,
    player: {
      play: (uri?: string) => void log.push(`player play ${uri ?? ""}`),
      state: { track: signal<Media | undefined>(undefined).get, status: signal("idle").get },
    } as unknown as AppContext["player"],
    api,
    settings,
    actions,
    motion: createMotion(settings.current, { env: {} }),
    focus: signal<ReturnType<AppContext["focus"]>>(undefined).get,
    view: view.get,
    open: (next) => void log.push(`open ${next.type}`),
    playAll: async (media) => void log.push(`play all ${media.name}`),
    back: () => {},
    selection: signal<readonly Media[]>([]).get,
    lyrics: signal<ReturnType<AppContext["lyrics"]>>(undefined).get,
    playMedia: async (media) => void log.push(`play ${media.name}`),
    queueMedia: async (media) => void log.push(`queue ${media.map((m) => m.name).join(",")}`),
    addToPlaylist: (media) => {
      log.push(`pick ${media.map((m) => m.name).join(",")}`)
      popups.playlistPicker(media)
    },
    toast: (message, kind = "info") => {
      log.push(`toast ${kind} ${message}`)
      popups.toast(message, kind)
    },
    fail: (error) => ctx.toast((error as Error).message, "error"),
    quit: () => {},
  }
  popups = createPopups(ctx, { debounceMs: 10, copy: (text) => void log.push(`copy ${text}`), ...opts.popups })

  const handlers = new Proxy({} as ActionHandlers, {
    get: (_, name: string) => (arg?: unknown) => {
      if (name === "search") popups.search()
      else if (name === "help") popups.help()
      else if (name === "palette") popups.palette()
      else if (name === "settings") popups.settings()
      else if (name === "themes") popups.themes()
      else log.push(arg === undefined ? name : `${name}:${arg}`)
    },
  })
  for (const action of defaultActions(handlers)) actions.add(action)

  const root = box({ flexDirection: "column" }, text("spozy main view"))
  root.on("key-capture", ({ key }) => {
    if (renderer.input.focused !== root) return
    if (actions.handle(keyName(key as any), ["global", "list", "song"])) key.stop()
  })
  renderer.ui.add(() => root)
  renderer.start()
  renderer.input.focus(root)
  // What the app does: follow the theme setting.
  const themes: string[] = []
  const stopFollowing = effect(() => void themes.push(settings.current().theme))

  async function screen(): Promise<string> {
    await renderer.render()
    await Bun.sleep(5)
    await renderer.render()
    await new Promise<void>((done) => term.write("", done))
    const buffer = term.buffer.active
    return Array.from({ length: rows }, (_, i) => buffer.getLine(buffer.viewportY + i)?.translateToString(true) ?? "").join("\n")
  }

  /** Each argument is one key press or one typed string. */
  async function send(...input: string[]) {
    for (const bytes of input) {
      stdin.emit("data", bytes)
      await Bun.sleep(bytes === "\x1b" ? 40 : 2)
    }
  }

  return {
    ctx,
    popups,
    actions,
    settings,
    renderer,
    root,
    log,
    themes,
    configFile,
    send,
    screen,
    resize(nextCols: number, nextRows: number) {
      cols = nextCols
      rows = nextRows
      term.resize(cols, rows)
      stdout.columns = cols
      stdout.rows = rows
      stdout.emit("resize")
      process.emit("SIGWINCH")
    },
    /** Nothing may be wider or taller than the terminal. */
    fits() {
      for (const o of renderer.overlay.state) {
        expect(o.x).toBeGreaterThanOrEqual(1)
        expect(o.x + o.width - 1).toBeLessThanOrEqual(cols)
        expect(o.y).toBeGreaterThanOrEqual(1)
        expect(o.y + o.height - 1).toBeLessThanOrEqual(rows)
      }
    },
    focusedRoot: () => renderer.input.focused === root,
    stop() {
      stopFollowing()
      renderer.stop()
    },
  }
}

export const settingsOf = async (file: string) => (await Bun.file(file).json()) as Partial<Settings>

export const ESC = "\x1b"
export const ENTER = "\r"
export const UP = "\x1b[A"
export const DOWN = "\x1b[B"
export const RIGHT = "\x1b[C"
export const BACKSPACE = "\x7f"
export const TAB = "\t"

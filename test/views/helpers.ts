/** The real app on a fake terminal, player and API. Nothing here touches the real account. */
import { signal } from "@zaly/tui"
import { Terminal } from "@xterm/headless"
import { EventEmitter } from "node:events"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createSettings } from "../../src/config/settings"
import { createHistory } from "../../src/core/history"
import type { ConnectionState, DeepPartial, Media, Page, Player, PlayerState, QueueEntry, RepeatMode, Settings, SpotifyApi } from "../../src/contracts"
import { createApp, type AppDeps } from "../../src/views/app"
import type { AppContext, Popups } from "../../src/views/context"

const home = mkdtempSync(join(tmpdir(), "spozy-views-"))
for (const name of ["config", "state", "cache", "data"]) process.env[`XDG_${name.toUpperCase()}_HOME`] = join(home, name)

export const track = (n: number, extra: Partial<Media> = {}): Media => ({
  kind: "track",
  uri: `spotify:track:${n}`,
  name: `Song ${n}`,
  subtitle: `Artist ${n}`,
  album: `Record ${n}`,
  durationMs: 180_000 + n * 1000,
  ...extra,
})

export const playlist = (n: number, name = `Mix ${n}`): Media => ({
  kind: "playlist",
  uri: `spotify:playlist:p${n}`,
  name,
  subtitle: "Alice",
  editable: true,
})

export const tracks = (from: number, count: number) => Array.from({ length: count }, (_, i) => track(from + i))

export function fakePlayer() {
  const s = {
    connection: signal<ConnectionState>({ status: "connected", url: "ws://fake" }),
    loggedIn: signal(true),
    deviceName: signal("spozy"),
    active: signal(true),
    status: signal<"idle" | "playing" | "paused" | "buffering">("idle"),
    track: signal<Media | undefined>(undefined),
    context: signal<Media | undefined>(undefined),
    volume: signal(50),
    shuffle: signal(false),
    repeat: signal<RepeatMode>("off"),
    quality: signal<string | undefined>(undefined),
    previous: signal<readonly QueueEntry[]>([]),
    upcoming: signal<readonly QueueEntry[]>([]),
    lastError: signal<string | undefined>(undefined),
  }
  const calls: string[] = []
  const rejected = new Set<string>()
  let position = 0
  let since = Date.now()
  const positionMs = () => {
    const at = position + (s.status.get() === "playing" ? Date.now() - since : 0)
    return Math.min(at, s.track.get()?.durationMs ?? at)
  }
  const at = (ms: number) => {
    position = ms
    since = Date.now()
  }
  const state = Object.fromEntries(Object.entries(s).map(([key, value]) => [key, value.get])) as unknown as PlayerState
  state.positionMs = positionMs
  const log = (entry: string) => void calls.push(entry)
  const player: Player = {
    state,
    start: () => log("start"),
    stop: () => log("stop"),
    play: (uri) => log(`play ${uri ?? ""}`.trim()),
    pause: () => log("pause"),
    activate: () => (s.active.set(true), log("activate")),
    toggle: () => log("toggle"),
    next: () => log("next"),
    prev: () => log("prev"),
    seekTo: (ms) => (at(ms), log(`seekTo ${ms}`)),
    seekBy: (ms) => (at(positionMs() + ms), log(`seekBy ${ms}`)),
    setVolume: (v) => (s.volume.set(v), log(`volume ${v}`)),
    setShuffle: (on) => (s.shuffle.set(on), log(`shuffle ${on}`)),
    setRepeat: (mode) => (s.repeat.set(mode), log(`repeat ${mode}`)),
    addToQueue: async (uri) => (log(`queue ${uri}`), !rejected.has(uri)),
  }
  return { player, s, calls, rejected, at }
}

export type FakeApi = ReturnType<typeof fakeApi>

export function fakeApi(data: {
  liked?: Media[]
  playlists?: Media[]
  tracks?: Record<string, Media[]>
  size?: number
  recentlyPlayed?: Media[]
  topTracks?: Media[]
  topArtists?: Media[]
} = {}) {
  const size = data.size ?? 50
  const calls: string[] = []
  /** Method name -> what it should do instead, once or for ever. */
  const override = new Map<string, () => Promise<any>>()
  const pageOf = (items: Media[], cursor?: string): Page<Media> => {
    const start = Number(cursor ?? 0)
    const next = start + size < items.length ? String(start + size) : undefined
    return { items: items.slice(start, start + size), next, total: items.length }
  }
  const run = async <T>(name: string, detail: string, value: () => T): Promise<T> => {
    calls.push(`${name} ${detail}`.trim())
    const other = override.get(name)
    return other ? other() : value()
  }
  const api: SpotifyApi = {
    search: () => run("search", "", () => []),
    likedSongs: (cursor) => run("likedSongs", cursor ?? "", () => pageOf(data.liked ?? tracks(1, 8), cursor)),
    playlists: (cursor) =>
      run("playlists", cursor ?? "", () => pageOf(data.playlists ?? [playlist(1, "Road Trip"), playlist(2, "Focus")], cursor)),
    playlistTracks: (uri, cursor) =>
      run("playlistTracks", `${uri} ${cursor ?? ""}`, () => pageOf(data.tracks?.[uri] ?? tracks(100, 5), cursor)),
    album: (uri) => run("album", uri, () => ({ media: { kind: "album" as const, uri, name: "An Album", subtitle: "Band" }, tracks: tracks(200, 4) })),
    artist: (uri) =>
      run("artist", uri, () => ({
        media: { kind: "artist" as const, uri, name: "Band", subtitle: "artist" },
        songs: [track(301), track(302)],
        albums: [
          { kind: "album" as const, uri: "spotify:album:a1", name: "First Record", subtitle: "Band", year: "2019" },
          { kind: "album" as const, uri: "spotify:album:a2", name: "Loose Single", subtitle: "Band", year: "2021", albumType: "single" as const },
        ],
      })),
    createPlaylist: (name) => run("createPlaylist", name, () => playlist(9, name)),
    addToPlaylist: (uri, uris) => run("addToPlaylist", `${uri} ${uris.join(",")}`, () => undefined),
    playInContext: (o) => run("playInContext", `${o.contextUri} ${o.trackUri} ${o.deviceName}`, () => undefined),
    playContext: (o) => run("playContext", `${o.contextUri} ${o.deviceName}`, () => undefined),
    playTracks: (o) => run("playTracks", `${o.startUri} ${o.trackUris.length}`, () => undefined),
    recentlyPlayed: () => run("recentlyPlayed", "", () => data.recentlyPlayed ?? tracks(401, 6)),
    topTracks: () => run("topTracks", "", () => data.topTracks ?? [track(501), track(502), track(503)]),
    topArtists: () => run("topArtists", "", () => data.topArtists ?? [
      { kind: "artist" as const, uri: "spotify:artist:top1", name: "Top Artist", subtitle: "artist" },
    ]),
  }
  return { api, calls, override }
}

export function stubPopups() {
  const toasts: string[] = []
  const opened: string[] = []
  const open = signal(false)
  let ctx!: AppContext
  const create = (context: AppContext): Popups => {
    ctx = context
    return {
      search: () => void opened.push("search"),
      playlistPicker: (songs) => void opened.push(`picker ${songs.map((s) => s.name).join(",")}`),
      options: (media) => void opened.push(`options ${media.name}`),
      help: () => void opened.push("help"),
      pinMix: () => void opened.push("pinMix"),
      palette: () => void opened.push("palette"),
      settings: () => void opened.push("settings"),
      themes: () => void opened.push("themes"),
      toast: (message) => void toasts.push(message),
      mountLeaderMenu: () => void opened.push("leader"),
      isOpen: open.get,
    }
  }
  return { create, toasts, opened, open, ctx: () => ctx }
}

export type MountOptions = {
  cols?: number
  rows?: number
  settings?: DeepPartial<Settings>
  data?: Parameters<typeof fakeApi>[0]
  deps?: Partial<AppDeps>
  before?: (parts: { player: ReturnType<typeof fakePlayer>; api: FakeApi }) => void
}

let run = 0

export async function mount(opts: MountOptions = {}) {
  const cols = opts.cols ?? 160
  const rows = opts.rows ?? 45
  const dir = join(home, `run${++run}`)
  mkdirSync(join(dir, "spozy"), { recursive: true })
  writeFileSync(join(dir, "spozy", "config.json"), JSON.stringify({ motion: { level: "off" }, ...opts.settings }))
  const env = { XDG_CONFIG_HOME: dir }

  const term = new Terminal({ cols, rows, allowProposedApi: true })
  const widest = { value: 0 }
  let written = 0
  let pending = Promise.resolve()
  const stdin = Object.assign(new EventEmitter(), { isTTY: false, setEncoding() {}, resume() {}, pause() {} })
  const stdout = Object.assign(new EventEmitter(), {
    isTTY: false,
    columns: cols,
    rows,
    write(data: string) {
      // Autowrap is off, so overflow would be invisible on screen: measure each painted row.
      for (const chunk of data.split(/(?=\x1b\[\d+;\d+H)/)) {
        if (!/^\x1b\[\d+;\d+H/.test(chunk)) continue
        widest.value = Math.max(widest.value, Bun.stringWidth(Bun.stripANSI(chunk)))
      }
      written++
      pending = pending.then(() => new Promise<void>((done) => term.write(data, done)))
      return true
    },
  })

  const player = fakePlayer()
  const api = fakeApi(opts.data)
  const popups = stubPopups()
  opts.before?.({ player, api })
  const settings = createSettings({ env })
  const app = await createApp({
    player: player.player,
    api: api.api,
    settings,
    env,
    homeScopesMissing: () => false,
    history: createHistory(join(dir, "state")),
    createPopups: popups.create,
    cacheCover: async () => undefined,
    getLyrics: async () => undefined,
    renderer: { stdin: stdin as any, stdout: stdout as any, hookSignals: false },
    ...opts.deps,
  })

  async function settle(ms = 30): Promise<void> {
    await Bun.sleep(ms)
    await app.ctx.renderer.waitForPaint()
    await pending
  }

  function lines(): string[] {
    const buffer = term.buffer.active
    return Array.from({ length: term.rows }, (_, i) => buffer.getLine(buffer.viewportY + i)?.translateToString(true) ?? "")
  }

  async function press(...keys: string[]): Promise<void> {
    for (const key of keys) {
      stdin.emit("data", BYTES[key] ?? key)
      // A lone esc is only sent on once the decoder gives up waiting for more.
      await settle(key === "esc" ? 60 : 5)
    }
    await settle()
  }

  async function resize(nextCols: number, nextRows: number): Promise<void> {
    widest.value = 0
    term.resize(nextCols, nextRows)
    stdout.columns = nextCols
    stdout.rows = nextRows
    process.emit("SIGWINCH")
    await settle()
  }

  await settle()
  return {
    app,
    width: () => cols,
    ctx: app.ctx,
    player,
    api,
    popups,
    settings,
    press,
    settle,
    resize,
    lines,
    text: () => lines().join("\n"),
    widest: () => widest.value,
    writes: () => written,
    stop: () => app.quit(),
  }
}

const BYTES: Record<string, string> = {
  enter: "\r", tab: "\t", "shift-tab": "\x1b[Z", esc: "\x1b", space: " ",
  "ctrl-o": "\x0f", "ctrl-d": "\x04", "ctrl-u": "\x15", "ctrl-c": "\x03",
  delete: "\x1b[3~",
}

/** Make `name` hang until the returned function is called. */
export function hold(api: FakeApi, name: string) {
  let release!: (value: unknown) => void
  const gate = new Promise((resolve) => (release = resolve))
  api.override.set(name, () => gate)
  return release
}

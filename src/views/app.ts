/** Builds the one AppContext and wires it to the terminal. */
import {
  createRenderer,
  effect,
  memo,
  signal,
  toAccessor,
  untrack,
  type RendererOptions,
} from "@zaly/tui"
import { defaultActions } from "../actions/defaults"
import { keyName } from "../actions/keys"
import { createActions } from "../actions/registry"
import { getLyrics as fetchLyrics } from "../api/lyrics"
import { createSpotifyApi } from "../api/spotify"
import { homeScopesMissing as tokenMissingHomeScopes } from "../auth"
import { createSettings } from "../config/settings"
import { resolveTheme } from "../config/theme"
import type { Env } from "../config/paths"
import type { Lyrics, Media, PaneName, Player, SettingsStore, SpotifyApi } from "../contracts"
import { createPlayer } from "../core/player"
import { cacheCover as downloadCover, coverForUri } from "../covers"
import { createMotion } from "../motion/motion"
import type { AppContext, CreatePopups, Popups, ToastKind } from "./context"
import { createHandlers } from "./handlers"
import { createMediaActions } from "./media"
import { createHistory } from "../core/history"
import { stateDir } from "../config/paths"
import { createModel } from "./model"
import { createNowPlaying } from "./nowplaying"
import { problem } from "./problems"
import { keepPicturesInPlace } from "./pictures"
import { createScreen } from "./screen"
import { createTheming } from "./theming"

export type AppDeps = {
  player?: Player
  api?: SpotifyApi
  settings?: SettingsStore
  renderer?: RendererOptions
  mini?: boolean
  getLyrics?: (media: Media, signal?: AbortSignal) => Promise<Lyrics | undefined>
  cacheCover?: (url: string | undefined) => Promise<string | undefined>
  createPopups?: CreatePopups
  /** True when the saved login lacks the Home sections' permissions. */
  homeScopesMissing?: () => boolean
  /** Replaces the state folder; tests and the demo keep their own. */
  history?: ReturnType<typeof createHistory>
  env?: Env
  /** Runs after the terminal is restored. Exits the process unless the terminal was injected. */
  onQuit?: () => void
}

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"]
const SPINNER_MS = 100

export async function createApp(deps: AppDeps = {}) {
  const settings = deps.settings ?? createSettings({ env: deps.env })
  const player = deps.player ?? createPlayer()
  const api = deps.api ?? createSpotifyApi()
  const mini = deps.mini ?? false
  const first = await resolveTheme(settings.current(), { env: deps.env })
  const renderer = await createRenderer({
    altScreen: !mini,
    theme: first.theme,
    transparent: first.transparent,
    defaultStyle: first.defaultStyle,
    ...deps.renderer,
  })
  keepPicturesInPlace(renderer)

  const motion = createMotion(settings.current, { env: deps.env })
  const history = deps.history ?? createHistory(stateDir(deps.env))
  const model = createModel(player, api, {
    settings: settings.current,
    scopesMissing: deps.homeScopesMissing ?? (() => tokenMissingHomeScopes()),
    history,
  })
  let popups: Popups | undefined
  let quit = () => {}
  let finished!: () => void
  const done = new Promise<void>((resolve) => (finished = resolve))

  const toast = (message: string, kind: ToastKind = "info") => popups?.toast(message, kind)
  const fail = (error: unknown) => {
    const { message, hint } = problem(error)
    toast(`${message}. ${hint}`, "error")
  }
  const actions = createActions(settings.current, { onError: fail })

  /** The focused pane, even when the settings have just hidden it. */
  const pane = (): PaneName => {
    const all = settings.current().layout.panes
    const wanted = model.pane.get()
    return all.includes(wanted) ? wanted : all.includes("main") ? "main" : all[0]!
  }
  const open: AppContext["open"] = (view) => {
    model.zen.set(false)
    model.open(view)
    if (settings.current().layout.panes.includes("main")) model.pane.set("main")
  }
  const media = createMediaActions({ player, api, open, toast })

  let cells = () => 0
  const now = createNowPlaying({
    player,
    motion,
    settings,
    cacheCover: deps.cacheCover ?? downloadCover,
    // Looking a cover up uses the real login, so never for an injected player.
    coverForUri: deps.player ? undefined : coverForUri,
    getLyrics: deps.getLyrics ?? fetchLyrics,
    lyricsWanted: () => model.view.get().type === "lyrics" && settings.current().lyrics,
    cells: () => cells(),
  })

  const spin = signal(0)
  const busy = memo(() => {
    model.rev.get()
    const state = player.state
    const connection = state.connection().status
    const loading = model.library.loading || model.page().list.loading
    return (
      loading ||
      now.lyricsState() === "loading" ||
      state.status() === "buffering" ||
      connection === "connecting" ||
      connection === "starting" ||
      connection === "reconnecting"
    )
  })
  const still = () => settings.current().motion.level === "off"
  const spinner = memo(() => (still() ? "…" : SPINNER[spin.get()]!))
  const stopSpinner = motion.ticker(
    memo(() => busy() && !still()),
    (at) => spin.set(Math.floor(at / SPINNER_MS) % SPINNER.length),
  )

  const shimmerAt = signal(0)
  let shimmerFrom = 0
  const stopShimmer = motion.ticker(
    memo(() => {
      const on = now.coverLoading() && !still()
      if (!on) shimmerFrom = 0
      return on
    }),
    (at) => shimmerAt.set(at - (shimmerFrom ||= at)),
  )

  const screen = createScreen({
    renderer,
    settings,
    model,
    now,
    spinner,
    shimmerAt: toAccessor(() => (still() ? undefined : shimmerAt.get())),
    keyFor: (id) => actions.keysFor(id)[0],
    cacheCover: deps.cacheCover ?? downloadCover,
    motion,
    mini,
  })
  cells = screen.cells

  let reloadLibrary = false
  const ctx: AppContext = {
    renderer,
    player,
    api,
    settings,
    actions,
    motion,
    focus: toAccessor(() => (popups?.isOpen() ? undefined : pane())),
    view: model.view.get,
    open,
    back() {
      if (model.zen.get()) return model.zen.set(false)
      model.back()
    },
    selection: toAccessor((): readonly Media[] => {
      model.rev.get()
      if (pane() === "main" && model.page().view.type === "lyrics") return []
      return model.listFor(pane()).selection()
    }),
    lyrics: now.lyrics,
    playMedia: media.playMedia,
    playAll: media.playAll,
    queueMedia: media.queueMedia,
    addToPlaylist(songs) {
      const playable = songs.filter(media.playable)
      if (!playable.length) {
        if (songs.length) toast("Only songs can go in a playlist. Open it and choose songs", "info")
        return
      }
      reloadLibrary = true
      popups?.playlistPicker(playable)
    },
    toast,
    fail,
    quit: () => quit(),
  }

  const handlers = createHandlers({ ctx, model, media, popups: () => popups!, pane, seeked: now.update })
  for (const action of defaultActions(handlers)) actions.add(action)

  const create = deps.createPopups ?? (await import("./popups/index")).createPopups
  popups = create(ctx)
  popups.mountLeaderMenu()

  const root = screen.build()
  root.on("key-capture", ({ key }) => {
    if (renderer.input.focused !== root) return
    const name = keyName(key)
    if (name === "ctrl-c") {
      key.stop()
      return quit()
    }
    // Mini shows no lists, so keys must not act on rows nobody can see.
    if (actions.handle(name, mini ? ["global"] : ["global", "list", "song"])) return key.stop()
    if (name !== "esc") return
    // Home: esc closes the open section before anything else.
    if (pane() === "main" && model.page().view.type === "home" && model.home.close()) {
      model.changed()
      return key.stop()
    }
    const list = model.listFor(pane())
    if (list.marks.size) list.marks.clear()
    else if (model.zen.get()) model.zen.set(false)
    else model.zoom.set(false)
    model.changed()
    key.stop()
  })

  if (mini) renderer.ui.add(() => root)
  else {
    // A plain box rather than overlay(): that one closes itself on esc.
    root.state.set({ x: 1, y: 1, zIndex: -100 } as object)
    renderer.overlay.add((() => root) as unknown as Parameters<typeof renderer.overlay.add>[0])
    for (const picture of screen.pictures()) {
      renderer.overlay.add((() => picture) as unknown as Parameters<typeof renderer.overlay.add>[0])
    }
  }

  const disposers = [
    effect(() => {
      const upcoming = player.state.upcoming()
      const context = player.state.context()
      untrack(() => model.syncQueue(upcoming, context))
    }),
    effect(() => {
      const error = player.state.lastError()
      if (error) untrack(() => toast(`Soloist: ${error}`, "error"))
    }),
    effect(() => {
      for (const issue of settings.issues()) untrack(() => toast(`Settings: ${issue.path}: ${issue.message}`, "error"))
    }),
    effect(() => {
      const open = popups!.isOpen()
      untrack(() => {
        if (open || !renderer.running) return
        if (!renderer.input.focused) root.focus()
        if (!reloadLibrary) return
        reloadLibrary = false
        void model.library.reload()
      })
    }),
    effect(() => {
      // Pins live in settings: change one and Home is redrawn without asking Spotify.
      settings.current().pins
      untrack(() => model.homeSettingsChanged())
    }),
    effect(() => {
      const context = player.state.context()
      untrack(() => model.recordContext(context))
    }),
    effect(() => {
      // The song and its playlist are saved whenever either changes.
      player.state.track()
      player.state.context()
      untrack(() => model.recordResume())
    }),
    effect(() => {
      // Pausing, stopping and leaving all land here too.
      if (player.state.status() !== "playing") untrack(() => model.recordResume())
    }),
  ]

  let theming: ReturnType<typeof createTheming> | undefined
  let stopped = false
  quit = () => {
    if (stopped) return
    stopped = true
    actions.cancel()
    for (const dispose of disposers) dispose()
    theming?.stop()
    stopSpinner()
    stopShimmer()
    now.stop()
    model.recordResume()
    screen.stop()
    // Only disconnects: Soloist keeps playing.
    player.stop()
    renderer.stop()
    finished()
    // Open sockets and image workers would keep a finished app alive.
    if (deps.onQuit) deps.onQuit()
    else if (!deps.renderer?.stdin) process.exit(0)
  }

  renderer.start()
  theming = createTheming({
    renderer,
    settings,
    motion,
    cover: now.cover,
    env: deps.env,
    onIssue: (message) => toast(message, "error"),
  })
  root.focus()
  player.start()
  void model.library.load()
  if (!mini) void model.refreshHome()

  return { ctx, model, popups, root, done, quit }
}

export type App = Awaited<ReturnType<typeof createApp>>

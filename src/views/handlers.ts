/** What each named action does. */
import type { ActionHandlers, Direction, Step } from "../actions/defaults"
import type { Media, PaneName, Settings } from "../contracts"
import type { AppContext, Popups } from "./context"
import { MAIN_MIN } from "./layout"
import { problem } from "./problems"
import type { MediaActions } from "./media"
import type { Model } from "./model"

export type HandlerOptions = {
  ctx: AppContext
  model: Model
  media: MediaActions
  popups: () => Popups
  /** The pane keys act on. */
  pane: () => PaneName
  /** Redraw the progress bar after a seek. */
  seeked: () => void
}

const SEEK_MS = 10_000
const VOLUME_STEP = 5
const WIDTH_STEP = 2
const HALF_PAGE = 5

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high))

export function createHandlers(opts: HandlerOptions): ActionHandlers {
  const { ctx, model, media, popups, pane } = opts
  const { player, settings, renderer } = ctx
  const list = () => model.listFor(pane())
  const panes = () => settings.current().layout.panes
  const onLyrics = () => pane() === "main" && model.page().view.type === "lyrics"

  function play(): void | Promise<void> {
    if (onLyrics()) return
    if (pane() === "main" && model.page().view.type === "home") return playHome()
    const current = list()
    if (current.error) return void current.load()
    const item = current.current
    if (!item) {
      if (current.loaded) void current.reload()
      return
    }
    if (pane() === "queue") return playHere(item)
    const marked = current.selection()
    if (current.marks.size > 1) {
      current.marks.clear()
      model.changed()
      return media.playMedia(marked[0]!, { tracks: marked })
    }
    return playHere(item)
  }

  /** On Home: a heading opens or closes its section, a row plays or opens. */
  function playHome(): void | Promise<void> {
    const home = model.home
    if (home.error || (!home.sections.length && home.loaded)) return void model.refreshHome()
    if (!home.sections.length) return
    const heading = home.heading
    if (heading) {
      home.toggle(heading.key)
      model.changed()
      return
    }
    const item = home.current
    if (!item) return
    if (item.resumeMs !== undefined) return resumeSong(item)
    return playHere(item)
  }

  /** Continue playing: the song resumes inside its playlist or album at the saved position. */
  async function resumeSong(item: Media): Promise<void> {
    if (!media.connected()) return
    const context = item.resumeIn
    const deviceName = player.state.deviceName() || "spozy"
    const positionMs = item.resumeMs
    const inside = context && (context.kind === "album" || context.kind === "playlist")
    const start = () =>
      inside
        ? ctx.api.playInContext({ contextUri: context.uri, trackUri: item.uri, deviceName, positionMs })
        : ctx.api.playTracks({ trackUris: [item.uri], deviceName, positionMs })
    try {
      await start()
      ctx.toast(`Continuing “${item.name}”`, "success")
    } catch (error) {
      const { message, hint } = problem(error)
      ctx.player.play(item.uri)
      ctx.toast(`Continuing “${item.name}”. ${message}. ${hint}`, "info")
    }
  }

  /** Play it within the page it is listed on, so the page carries on after it. */
  function playHere(item: Media): Promise<void> {
    const current = list()
    if (pane() === "main" && model.page().view.type === "home" && item.pinned) {
      // A pinned mix has no song list to open: its link plays straight through Soloist.
      if (!media.connected()) return Promise.resolve()
      ctx.player.play(item.uri)
      ctx.toast(`Playing “${item.name}”. Spotify shares no songs for a mix, so it plays from its link`, "info")
      return Promise.resolve()
    }
    if (pane() === "queue") {
      const entry = model.queueEntry(current.items.indexOf(item))
      return media.playMedia(item, { context: entry?.source === "context" ? player.state.context() : undefined })
    }
    const page = model.page()
    if (pane() === "main" && page.view.type === "artist") return media.playMedia(item, { tracks: current.items })
    const inPage = pane() === "main" && (page.view.type === "liked" || page.view.type === "playlist" || page.view.type === "album")
    if (!inPage) return media.playMedia(item)
    return media.playMedia(item, { context: page.view.type === "liked" ? undefined : page.media, tracks: current.items })
  }

  async function queue(): Promise<void> {
    const current = list()
    const added = await media.queue(ctx.selection())
    for (const track of added) current.marks.delete(track.uri)
    model.changed()
  }

  /** Playback keys do nothing silently without Soloist, so say why. */
  const playback = (run: () => void) => () => {
    if (media.connected()) run()
  }

  const nowPlaying = (): Media[] => {
    const track = player.state.track()
    if (track) return [track]
    ctx.toast("Nothing is playing", "info")
    return []
  }

  function focusStep(step: number, wrap: boolean): void {
    const all = panes()
    const next = all.indexOf(pane()) + step
    model.pane.set(all[wrap ? (next + all.length) % all.length : clamp(next, 0, all.length - 1)]!)
  }

  /** Move the focused pane's edge in the given direction. */
  function resize(direction: Direction): void {
    if (direction === "up" || direction === "down") return
    const all = panes()
    const focused = pane()
    const right = direction === "right" ? 1 : -1
    let target: "library" | "queue"
    let delta: number
    if (focused === "library") [target, delta] = ["library", right]
    else if (focused === "queue") [target, delta] = ["queue", -right]
    else if (all.includes("queue")) [target, delta] = ["queue", -right]
    else if (all.includes("library")) [target, delta] = ["library", -right]
    else return
    const layout = settings.current().layout
    const key = target === "library" ? "libraryWidth" : "queueWidth"
    const other = target === "library" ? "queue" : "library"
    const otherWidth = all.includes(other) ? layout[other === "queue" ? "queueWidth" : "libraryWidth"] : 0
    const max = clamp(renderer.terminal.cols - MAIN_MIN - otherWidth, 12, 120)
    const value = clamp(layout[key] + delta * WIDTH_STEP, 12, max)
    void settings.save({ layout: { [key]: value } as Partial<Settings["layout"]> }).catch(ctx.fail)
  }

  function move(step: number): void {
    if (onLyrics()) {
      model.page().scroll += step
      return model.changed()
    }
    list().move(step)
  }

  /** Take the pinned mix at the cursor off Home. */
  async function unpin(): Promise<void> {
    const item = list().current
    if (!item?.pinned) return
    const pins = settings.current().pins.filter((pin) => pin.uri !== item.uri)
    try {
      await settings.save({ pins })
      ctx.toast(`Unpinned “${item.name}” from Home`, "success")
    } catch (error) {
      ctx.fail(error)
    }
  }

  return {
    play,
    queue,
    addToPlaylist: () => ctx.addToPlaylist(ctx.selection()),
    mark() {
      list().toggleMark()
      model.changed()
    },
    options() {
      const item = onLyrics() ? nowPlaying()[0] : list().current
      if (item) popups().options(item, onLyrics() ? undefined : () => void playHere(item))
    },
    listMove: (step: Step) => move(step),
    listEdge: (edge) => {
      if (onLyrics()) return move(edge === "top" ? -1e9 : 1e9)
      if (pane() === "main" && model.page().view.type === "home") return model.home.to(edge === "top" ? 0 : model.home.length - 1)
      list().to(edge === "top" ? 0 : list().items.length - 1)
    },
    listHalfPage: (step: Step) => move(step * Math.max(1, Math.floor(list().want / 2) || HALF_PAGE)),

    toggle: playback(() => {
      const status = player.state.status()
      if (status !== "playing" && status !== "buffering" && player.state.active?.() === false) player.activate?.()
      player.toggle()
    }),
    next: playback(() => player.next()),
    previous: playback(() => player.prev()),
    seek: (step: Step) =>
      playback(() => {
        player.seekBy(step * SEEK_MS)
        opts.seeked()
      })(),
    volume: (step: Step) => playback(() => player.setVolume(player.state.volume() + step * VOLUME_STEP))(),
    shuffle: playback(() => {
      const on = !player.state.shuffle()
      player.setShuffle(on)
      ctx.toast(on ? "Shuffle on" : "Shuffle off", "info")
    }),
    repeat: playback(() => {
      const next = { off: "context", context: "track", track: "off" } as const
      const mode = next[player.state.repeat()]
      player.setRepeat(mode)
      ctx.toast({ off: "Repeat off", context: "Repeat all", track: "Repeat this song" }[mode], "info")
    }),

    search: () => popups().search(),
    help: () => popups().help(),
    palette: () => popups().palette(),
    quit: () => ctx.quit(),
    paneCycle: (step: Step) => focusStep(step, true),
    back: () => ctx.back(),
    paneFocus(direction) {
      if (direction === "left" || direction === "right") focusStep(direction === "left" ? -1 : 1, false)
    },
    paneResize: resize,
    view(number) {
      if (number === 1) return ctx.open({ type: "home" })
      if (number === 2) return ctx.open({ type: "liked" })
      if (number === 3) return ctx.open({ type: "lyrics" })
      const playlist = model.library.items[number - 3]
      if (playlist) ctx.open({ type: "playlist", media: playlist })
      else ctx.toast(`No playlist for view ${number}`, "info")
    },
    zoom: () => model.zoom.set((on) => !on),
    zen: () => model.zen.set((on) => !on),
    find: () => popups().search(),
    queuePlaying: () => ctx.queueMedia(nowPlaying()),
    addPlayingToPlaylist: () => ctx.addToPlaylist(nowPlaying()),
    playingOptions() {
      const [item] = nowPlaying()
      if (item) popups().options(item)
    },
    playPage() {
      const { view, media: loaded, list: songs } = model.page()
      if (view.type === "liked" && songs.items[0]) return media.playMedia(songs.items[0], { tracks: songs.items })
      if ("media" in view) return media.playAll(loaded ?? view.media)
      ctx.toast("Open an artist, album or playlist first", "info")
    },
    unpin,
    pinMix: () => popups().pinMix(),
    themes: () => popups().themes(),
    settings: () => popups().settings(),
    lyrics() {
      if (model.page().view.type === "lyrics") return ctx.back()
      ctx.open({ type: "lyrics" })
    },
  }
}

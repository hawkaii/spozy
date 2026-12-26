/** Things that follow the playing song: cover file, lyrics and the moving position. */
import { effect, memo, signal, untrack } from "@zaly/tui"
import type { Lyrics, Media, Motion, Player, SettingsStore } from "../contracts"
import { progressBar, type BarStyle } from "../motion/bar"

export type NowOptions = {
  player: Player
  motion: Motion
  settings: SettingsStore
  cacheCover: (url: string | undefined) => Promise<string | undefined>
  coverForUri?: (uri: string) => Promise<string | undefined>
  getLyrics: (media: Media, signal?: AbortSignal) => Promise<Lyrics | undefined>
  lyricsWanted: () => boolean
  /** Cells the progress bar currently has, for how often it visibly changes. */
  cells: () => number
}

const IDLE_MS = 1000
/** Long enough to read as a transition, and to hide a terminal that draws pictures late. */
const SWAP_MS = 250

export function createNowPlaying(opts: NowOptions) {
  const { player, motion, settings } = opts
  const uri = memo(() => player.state.track()?.uri)
  const cover = signal<string | undefined>(undefined)
  /** True from a song change until its picture is ready. `cover` keeps the old one meanwhile, for the theme. */
  const coverLoading = signal(false)
  const lyrics = signal<Lyrics | undefined>(undefined)
  const lyricsState = signal<"loading" | "ready" | "none">("none")
  const lyricLine = signal(-1)
  /** Changes only when the progress row would look different. */
  const tick = signal("")

  function update(): void {
    const track = player.state.track()
    if (!track) return
    const position = player.state.positionMs()
    const duration = track.durationMs ?? 0
    const style: BarStyle = settings.current().look.progress
    const { filled } = progressBar(duration ? position / duration : 0, opts.cells(), style)
    tick.set(`${Math.floor(position / 1000)} ${filled}`)
    const lines = lyrics.get()?.synced ?? []
    let line = -1
    while (line + 1 < lines.length && lines[line + 1]!.atMs <= position) line++
    lyricLine.set(line)
  }

  // Seeks made while paused raise no signal, so look now and then. Unchanged values redraw nothing.
  const idle = setInterval(() => untrack(update), IDLE_MS)
  idle.unref()
  const stopTicker = motion.ticker(
    memo(() => player.state.status() === "playing" && uri() !== undefined),
    () => update(),
  )

  let coverRun = 0
  let shownUrl: string | undefined
  // A memo, since pausing also sends the song again and must not reload its cover.
  const knownUrl = memo(() => player.state.track()?.coverUrl)
  const stopCover = effect(() => {
    const current = uri()
    const known = knownUrl()
    untrack(() => {
      const run = ++coverRun
      update()
      if (!current) {
        coverLoading.set(false)
        shownUrl = undefined
        return cover.set(undefined)
      }
      // The next song of an album has the same picture.
      if (known && known === shownUrl) return coverLoading.set(false)
      coverLoading.set(true)
      const swap = settings.current().motion.level === "off" ? undefined : Bun.sleep(SWAP_MS)
      void (async () => {
        const url = known ?? (await opts.coverForUri?.(current))
        return opts.cacheCover(url)
      })()
        .catch(() => undefined)
        .then(async (path) => {
          await swap
          // A slow cover from an earlier song must not win.
          if (run !== coverRun) return
          cover.set(path)
          shownUrl = path ? known : undefined
          coverLoading.set(false)
        })
    })
  })

  // Have the neighbours' covers ready, so skipping either way is quick.
  const nearby = memo(() =>
    [player.state.upcoming()[0], player.state.previous()[0]].map((entry) => entry?.media.coverUrl ?? "").join("\n"),
  )
  const stopPrefetch = effect(() => {
    const urls = nearby().split("\n").filter(Boolean)
    // The playing song's own cover goes first.
    if (coverLoading.get()) return
    untrack(() => urls.forEach((url) => void opts.cacheCover(url).catch(() => undefined)))
  })

  let lyricsFor: string | undefined
  let abort: AbortController | undefined
  const stopLyrics = effect(() => {
    const current = uri()
    const wanted = opts.lyricsWanted()
    untrack(() => {
      if (current !== lyricsFor) {
        abort?.abort()
        abort = undefined
        lyricsFor = undefined
        lyrics.set(undefined)
        lyricsState.set("none")
        lyricLine.set(-1)
      }
      const track = player.state.track()
      if (!wanted || !track || lyricsFor === current) return
      lyricsFor = current
      const mine = (abort = new AbortController())
      lyricsState.set("loading")
      void opts
        .getLyrics(track, mine.signal)
        .catch(() => undefined)
        .then((found) => {
          if (mine.signal.aborted) return
          lyrics.set(found)
          lyricsState.set("ready")
          update()
        })
    })
  })

  return {
    cover: cover.get,
    coverLoading: coverLoading.get,
    lyrics: lyrics.get,
    lyricsState: lyricsState.get,
    lyricLine: lyricLine.get,
    tick: tick.get,
    update,
    stop() {
      coverRun++
      abort?.abort()
      clearInterval(idle)
      stopTicker()
      stopCover()
      stopPrefetch()
      stopLyrics()
    },
  }
}

export type NowPlaying = ReturnType<typeof createNowPlaying>

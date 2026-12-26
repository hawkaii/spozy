/** The fake Soloist's player: a clock, a context and a user queue. No sockets here. */
import type { Media, RepeatMode } from "../contracts"
import { LIKED_CONTEXT, type Library } from "./library"

export type Status = "idle" | "playing" | "paused" | "buffering"
export type Entry = { uid: string; source: "context" | "queue" | "autoplay"; media: Media }
export type Change = "track" | "status" | "position" | "queue" | "context" | "volume" | "options" | "device"

/** How far ahead the queue reaches, however long the context is. */
const LOOKAHEAD = 50

export function createPlayback(library: Library, emit: (changes: Change[]) => void) {
  let context: string | undefined
  let tracks: Media[] = []
  /** Play order as indexes into `tracks`, and where we are in it. */
  let order: number[] = []
  let at = 0
  let current: Entry | undefined
  const queued: Entry[] = []
  const history: Entry[] = []
  let status: Status = "idle"
  let anchor = { position_ms: 0, timestamp_ms: Date.now() }
  let volume = 60
  let shuffle = false
  let repeat: RepeatMode = "off"
  let active = false
  let uids = 0
  let end: ReturnType<typeof setTimeout> | undefined

  const entry = (media: Media, source: Entry["source"]): Entry => ({ uid: `u${uids++}`, source, media })

  function position(now = Date.now()): number {
    const moved = status === "playing" ? now - anchor.timestamp_ms : 0
    return Math.min(anchor.position_ms + moved, current?.media.durationMs ?? 0)
  }

  function setPosition(ms: number): void {
    anchor = { position_ms: Math.max(0, ms), timestamp_ms: Date.now() }
    clearTimeout(end)
    if (status !== "playing" || !current) return
    end = setTimeout(finished, Math.max(0, (current.media.durationMs ?? 0) - ms))
  }

  function setStatus(next: Status): void {
    const at = position()
    status = next
    setPosition(at)
  }

  function reorder(first: number): void {
    order = tracks.map((_, i) => i)
    if (!shuffle) return void (at = first)
    // seeded, so a demo run is repeatable
    let seed = 7
    for (let i = order.length - 1; i > 0; i--) {
      seed = (seed * 48271) % 2147483647
      const j = seed % (i + 1)
      ;[order[i], order[j]] = [order[j]!, order[i]!]
    }
    order.splice(order.indexOf(first), 1)
    order.unshift(first)
    at = 0
  }

  function autoplay(count: number): Media[] {
    const from = library.liked.findIndex((m) => m.uri === current?.media.uri)
    return Array.from({ length: count }, (_, i) => library.liked[(from + 3 + i * 7) % library.liked.length]!)
  }

  function upcoming(): Entry[] {
    const rest: Entry[] = []
    for (let i = at + 1; i < order.length && rest.length < LOOKAHEAD; i++) {
      rest.push({ uid: `c${order[i]}`, source: "context", media: tracks[order[i]!]! })
    }
    if (repeat === "context") {
      for (let i = 0; i <= at && rest.length < LOOKAHEAD && order.length; i++) {
        rest.push({ uid: `c${order[i]}`, source: "context", media: tracks[order[i]!]! })
      }
    } else if (current && rest.length < 5) {
      rest.push(...autoplay(5).map((media, i): Entry => ({ uid: `a${i}`, source: "autoplay", media })))
    }
    return [...queued, ...rest]
  }

  function start(next: Entry, playing: boolean): void {
    current = next
    status = playing ? "playing" : "paused"
    setPosition(0)
    emit(["track", "status", "position", "queue"])
  }

  function remember(): void {
    if (current) history.unshift(current)
    history.length = Math.min(history.length, LOOKAHEAD)
  }

  function next(playing = status === "playing"): void {
    if (!current) return
    remember()
    const mine = queued.shift()
    if (mine) return start(mine, playing)
    if (at + 1 < order.length) at++
    else if (repeat === "context" && order.length) at = 0
    else {
      const media = autoplay(1)[0]!
      return start(entry(media, "autoplay"), playing)
    }
    start(entry(tracks[order[at]!]!, "context"), playing)
  }

  function finished(): void {
    if (repeat !== "track") return next(true)
    setPosition(0)
    emit(["position"])
  }

  function previous(): void {
    if (!current) return
    const back = history[0]
    if (position() > 3000 || !back) {
      setPosition(0)
      return emit(["position"])
    }
    history.shift()
    if (back.source === "context") {
      const found = order.findIndex((i) => tracks[i]!.uri === back.media.uri)
      if (found >= 0) at = found
    }
    start(back, status === "playing")
  }

  function load(uri: string, list: Media[], first: number, playing: boolean): void {
    context = uri
    tracks = list
    reorder(first)
    remember()
    start(entry(tracks[first]!, "context"), playing)
    emit(["context"])
  }

  /** A track, album, playlist or artist URI. */
  function playUri(uri: string, playing = true): boolean {
    const own = library.tracksOf(uri)
    if (own?.length) return load(uri, own, 0, playing), true
    const media = library.byUri.get(uri)
    if (media?.kind === "artist") {
      const album = library.albums.find((a) => a.media.artistUri === uri)!
      return load(album.media.uri, album.tracks, 0, playing), true
    }
    if (media?.kind !== "track") return false
    const list = library.tracksOf(media.albumUri ?? "") ?? []
    const i = list.findIndex((t) => t.uri === uri)
    if (i >= 0) load(media.albumUri!, list, i, playing)
    else load(LIKED_CONTEXT, library.liked, Math.max(0, library.liked.indexOf(media)), playing)
    return true
  }

  return {
    position,
    next: () => next(),
    previous,
    playUri,
    /** Used by the fake Web API, which can start anywhere in a list. */
    playList(uri: string | undefined, list: Media[], startUri?: string): boolean {
      const first = startUri ? list.findIndex((t) => t.uri === startUri) : 0
      if (first < 0 || !list.length) return false
      load(uri ?? "", list, first, true)
      return true
    },
    resume(): void {
      if (!current) return void playUri(LIKED_CONTEXT)
      setStatus("playing")
      emit(["status", "position"])
    },
    pause(): void {
      if (status !== "playing") return
      setStatus("paused")
      emit(["status", "position"])
    },
    seek(ms: number): boolean {
      if (!current) return false
      setPosition(Math.min(ms, current.media.durationMs ?? ms))
      emit(["position"])
      return true
    },
    setVolume(next: number): void {
      volume = next
      emit(["volume"])
    },
    setShuffle(on: boolean): void {
      if (on === shuffle) return
      shuffle = on
      if (tracks.length) reorder(order[at] ?? 0)
      emit(["options", "queue"])
    },
    setRepeat(mode: "context" | "track", on: boolean): void {
      repeat = on ? mode : repeat === mode ? "off" : repeat
      emit(["options", "queue"])
    },
    add(uri: string): boolean {
      const media = library.byUri.get(uri)
      if (media?.kind !== "track") return false
      queued.push(entry(media, "queue"))
      emit(["queue"])
      return true
    },
    setActive(on: boolean): void {
      if (on === active) return
      active = on
      emit(["device"])
    },
    stop: () => clearTimeout(end),
    get state() {
      return { context, current, status, volume, shuffle, repeat, active }
    },
    previousEntries: () => history,
    upcomingEntries: upcoming,
  }
}

export type Playback = ReturnType<typeof createPlayback>

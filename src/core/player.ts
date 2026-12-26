/** The `Player` the UI talks to: commands out, Soloist events in. */
import type { Player, RepeatMode } from "../contracts"
import { discoverEndpoints, SoloistClient, type Endpoint, type SoloistEvent } from "../soloist"
import { spawnSoloist, type StartResult } from "../start-soloist"
import { createAddQueue } from "./adds"
import { systemClock, type Clock } from "./clock"
import { createConnection, type SoloistSocket } from "./connection"
import { createState } from "./state"

export type PlayerOptions = {
  createClient?: () => SoloistSocket
  discover?: () => Endpoint[]
  start?: () => StartResult
  clock?: Clock
  addTimeoutMs?: number
}

/** Broadcast queues are cut off at this length. */
const BROADCAST_LIMIT = 10

const REPEAT_COMMANDS: Record<RepeatMode, [string, boolean][]> = {
  off: [["set_repeat_track", false], ["set_repeat_context", false]],
  context: [["set_repeat_track", false], ["set_repeat_context", true]],
  track: [["set_repeat_context", false], ["set_repeat_track", true]],
}

export function createPlayer(opts: PlayerOptions = {}): Player {
  const clock = opts.clock ?? systemClock
  const state = createState(clock)
  let queueRequested = false
  let assumed = false

  const connection = createConnection({
    clock,
    createClient: opts.createClient ?? (() => new SoloistClient()),
    discover: opts.discover ?? (() => discoverEndpoints()),
    start: opts.start ?? (() => spawnSoloist()),
    onState: state.setConnection,
    // Soloist greets with auth_state, and refuses other queries until logged in.
    // This covers a greeting that arrived before the connection was ready to send.
    onOpen() {
      if (state.view.loggedIn()) refresh()
    },
    onEvent,
    onLost() {
      queueRequested = assumed = false
      adds.clear()
      state.offline()
    },
  })
  const send = (command: string, fields?: Record<string, unknown>) => connection.send(command, fields)
  const adds = createAddQueue(clock, (uri) => send("add_to_queue", { uri }), opts.addTimeoutMs ?? 5000)

  function requestQueue(): void {
    queueRequested = send("get_queue")
  }

  function refresh(): void {
    send("get_state")
    requestQueue()
  }

  // get_queue is answered with queue_changed too: the flag tells its reply apart
  // from a broadcast, so a queue of exactly 10 cannot loop.
  function onQueue(event: SoloistEvent): void {
    if (queueRequested) {
      queueRequested = false
      return
    }
    const cut = [event.previous, event.upcoming].some((l) => Array.isArray(l) && l.length === BROADCAST_LIMIT)
    if (cut) requestQueue()
  }

  function onError(): void {
    queueRequested = false
    adds.settle(false)
    // The guess we showed may be wrong; ask for the truth once.
    if (assumed) send("get_state")
    assumed = false
  }

  function onEvent(event: SoloistEvent): void {
    const wasLoggedIn = state.view.loggedIn()
    state.apply(event)
    if (event.type === "queue_changed") onQueue(event)
    else if (event.type === "error") onError()
    else if (event.type === "command_result" && event.command === "add_to_queue") adds.settle(true)
    else if (event.type === "auth_state" && !wasLoggedIn && event.logged_in === true) refresh()
  }

  function seekTo(ms: number): void {
    const duration = state.view.track()?.durationMs ?? Infinity
    const position_ms = Math.round(Math.max(0, Math.min(ms, duration)))
    if (!Number.isFinite(position_ms) || !send("seek", { position_ms })) return
    state.assumePosition(position_ms)
    assumed = true
  }

  function setVolume(percent: number): void {
    const volume = Math.round(Math.max(0, Math.min(100, percent)))
    if (!Number.isFinite(volume) || !send("set_volume", { volume })) return
    state.assumeVolume(volume)
    assumed = true
  }

  const playing = () => state.view.status() === "playing" || state.view.status() === "buffering"

  return {
    state: state.view,
    start: connection.start,
    stop: connection.stop,
    play: (uri) => void send("play", uri ? { uri } : {}),
    pause: () => void send("pause"),
    activate: () => void send("activate"),
    toggle: () => void send(playing() ? "pause" : "play"),
    next: () => void send("skip_next"),
    prev: () => void send("skip_prev"),
    seekTo,
    seekBy: (ms) => seekTo(state.view.positionMs() + ms),
    setVolume,
    setShuffle: (on) => void send("set_shuffle", { enabled: on }),
    setRepeat(mode) {
      for (const [command, enabled] of REPEAT_COMMANDS[mode]) send(command, { enabled })
    },
    addToQueue: (uri) => (uri.startsWith("spotify:track:") ? adds.add(uri) : Promise.resolve(false)),
  }
}

/**
 * Keeps one Soloist connection alive: reconnects with backoff, and starts
 * (or restarts) Soloist when nothing is listening.
 */
import type { ConnectionState } from "../contracts"
import { wsUrl, type Endpoint, type SoloistEvent } from "../soloist"
import type { SoloistProcess, StartResult } from "../start-soloist"
import type { Clock } from "./clock"

export interface SoloistSocket {
  readonly connected: boolean
  connect(url: string): Promise<void>
  send(command: string, fields?: Record<string, unknown>): void
  on(listener: (event: SoloistEvent) => void): () => void
  onClose(listener: () => void): () => void
  close(): void
}

export type ConnectionDeps = {
  clock: Clock
  createClient: () => SoloistSocket
  discover: () => Endpoint[]
  start: () => StartResult
  onState: (state: ConnectionState) => void
  onOpen: () => void
  onEvent: (event: SoloistEvent) => void
  onLost: () => void
}

export const RESTART_DELAYS_MS = [2000, 10_000, 30_000]
const MAX_BACKOFF_MS = 4000
const STABLE_MS = 60_000
const START_GRACE_MS = 30_000
const EXIT_EXPIRED = 10

export function createConnection(deps: ConnectionDeps) {
  const { clock } = deps
  let running = false
  let generation = 0
  let client: SoloistSocket | undefined
  let attempts = 0
  let connectedAt = 0
  let retryTimer: unknown
  let restartTimer: unknown

  // Supervision of the Soloist we started ourselves.
  let child: SoloistProcess | undefined
  let launched = false
  let launchedAt = 0
  let restarts = 0
  let fatal: string | undefined
  let missing: string | undefined

  function launch(): void {
    if (child || fatal) return
    let result: StartResult
    try {
      result = deps.start()
    } catch (error) {
      result = { missing: `could not start Soloist: ${error instanceof Error ? error.message : String(error)}` }
    }
    if ("missing" in result) {
      missing = result.missing
      return
    }
    missing = undefined
    launched = true
    launchedAt = clock.now()
    const started = result
    child = started
    void started.exited.then((code) => onExit(started, code))
  }

  function onExit(process: SoloistProcess, code: number): void {
    if (child !== process) return
    child = undefined
    if (code === EXIT_EXPIRED) {
      fatal = "the Soloist build has expired; install a newer one"
    } else if (restarts >= RESTART_DELAYS_MS.length) {
      fatal = `Soloist keeps exiting (code ${code}) after ${restarts} restarts`
    } else if (running) {
      restartTimer = clock.setTimeout(restart, RESTART_DELAYS_MS[restarts++]!)
    } else {
      launched = false
    }
    if (fatal && running && !client?.connected) deps.onState({ status: "unavailable", reason: fatal })
  }

  function restart(): void {
    restartTimer = undefined
    if (client?.connected) launched = false
    else launch()
    if (!client?.connected) report()
  }

  function report(): void {
    const stuck = child && clock.now() - launchedAt > START_GRACE_MS
    const reason = fatal ?? missing ?? (stuck ? "Soloist is running but its WebSocket is not reachable" : undefined)
    if (reason) deps.onState({ status: "unavailable", reason })
    else if (child) deps.onState({ status: "starting" })
    else deps.onState({ status: "reconnecting", attempt: attempts })
  }

  function scheduleRetry(): void {
    const delay = Math.min(250 * 2 ** attempts, MAX_BACKOFF_MS)
    attempts++
    report()
    retryTimer = clock.setTimeout(() => void attempt(), delay)
  }

  /** Try one endpoint. Returns false when the next one should be tried. */
  async function open(url: string, mine: number): Promise<boolean> {
    const socket = deps.createClient()
    socket.on((event) => {
      if (mine === generation) deps.onEvent(event)
    })
    try {
      await socket.connect(url)
    } catch {
      socket.close()
      return false
    }
    if (mine !== generation) {
      socket.close()
      return true
    }
    accept(socket, url)
    return true
  }

  function accept(socket: SoloistSocket, url: string): void {
    client = socket
    attempts = 0
    fatal = undefined
    missing = undefined
    connectedAt = clock.now()
    socket.onClose(() => drop(socket))
    deps.onState({ status: "connected", url })
    deps.onOpen()
  }

  function drop(socket: SoloistSocket): void {
    if (client !== socket) return
    client = undefined
    generation++
    if (clock.now() - connectedAt >= STABLE_MS) restarts = 0
    // Allow one fresh start, unless a child or a pending restart already covers it.
    if (!child && restartTimer === undefined) launched = false
    deps.onLost()
    scheduleRetry()
  }

  function endpoints(): Endpoint[] {
    try {
      return deps.discover()
    } catch {
      return []
    }
  }

  async function attempt(): Promise<void> {
    retryTimer = undefined
    const mine = generation
    // Read afresh each time: a restarted Soloist may use another port.
    for (const endpoint of endpoints()) {
      if (await open(wsUrl(endpoint), mine)) return
      if (mine !== generation) return
    }
    if (!launched) launch()
    scheduleRetry()
  }

  return {
    start(): void {
      if (running) return
      running = true
      attempts = 0
      deps.onState({ status: "connecting" })
      void attempt()
    },
    stop(): void {
      if (!running) return
      running = false
      generation++
      clock.clearTimeout(retryTimer)
      clock.clearTimeout(restartTimer)
      if (restartTimer !== undefined) launched = false
      retryTimer = restartTimer = undefined
      client?.close()
      client = undefined
      deps.onLost()
    },
    /** Returns false when offline. */
    send(command: string, fields?: Record<string, unknown>): boolean {
      if (!client?.connected) return false
      client.send(command, fields)
      return true
    },
  }
}

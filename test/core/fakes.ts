import type { Endpoint } from "../../src/soloist"
import type { StartResult } from "../../src/start-soloist"
import type { Clock } from "../../src/core/clock"
import { createPlayer, type PlayerOptions } from "../../src/core/player"

export function fakeClock() {
  let now = 1_000_000
  let id = 0
  const timers = new Map<number, { at: number; fn: () => void }>()
  const clock: Clock = {
    now: () => now,
    setTimeout: (fn, ms) => (timers.set(++id, { at: now + ms, fn }), id),
    clearTimeout: (handle) => void timers.delete(handle as number),
  }
  /** Move time on, letting real socket I/O settle after each timer. */
  async function advance(ms: number): Promise<void> {
    const end = now + ms
    for (;;) {
      await settle()
      const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
      if (!due) break
      timers.delete(due[0])
      now = due[1].at
      due[1].fn()
    }
    now = end
  }
  return { clock, advance }
}

export const settle = () => Bun.sleep(5)

export async function until(check: () => boolean, label = "condition"): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (check()) return
    await Bun.sleep(5)
  }
  throw new Error(`timed out waiting for ${label}`)
}

export type Command = { command: string } & Record<string, unknown>

export function fakeSoloist(port = 0, loggedIn = true) {
  const received: Command[] = []
  const sockets = new Set<Bun.ServerWebSocket<undefined>>()
  let onCommand: (command: Command) => void = () => {}
  const server = Bun.serve<undefined>({
    hostname: "127.0.0.1",
    port,
    fetch: (req, s) => (s.upgrade(req, { data: undefined }) ? undefined : new Response("no", { status: 400 })),
    websocket: {
      open(ws) {
        sockets.add(ws)
        // Documented: auth_state is the first message on every connection.
        ws.send(JSON.stringify({ type: "auth_state", logged_in: loggedIn, is_active: loggedIn, device_name: "spozy" }))
      },
      close: (ws) => void sockets.delete(ws),
      message(_, data) {
        const command = JSON.parse(String(data)) as Command
        received.push(command)
        onCommand(command)
      },
    },
  })
  return {
    received,
    endpoint: { addr: "127.0.0.1", port: server.port! } as Endpoint,
    names: () => received.map((c) => c.command),
    on: (fn: (command: Command) => void) => void (onCommand = fn),
    emit(event: Record<string, unknown>) {
      for (const ws of sockets) ws.send(JSON.stringify(event))
    },
    stop: () => server.stop(true),
  }
}

export function fakeProcess() {
  let exit!: (code: number) => void
  const exited = new Promise<number>((resolve) => (exit = resolve))
  return { pid: 1, exited, exit }
}

export function setup(options: PlayerOptions & { endpoints?: () => Endpoint[] } = {}) {
  const time = fakeClock()
  const starts: ReturnType<typeof fakeProcess>[] = []
  const start = (): StartResult => {
    const process = fakeProcess()
    starts.push(process)
    return process
  }
  const player = createPlayer({ clock: time.clock, discover: options.endpoints, start, ...options })
  return { player, starts, ...time }
}

export function entity(id: string, extra: Record<string, unknown> = {}) {
  return {
    uri: `spotify:track:${id}`,
    entity_type: "track",
    decorations: { identity: { name: `Song ${id}` }, playback: { duration_ms: 200_000 }, ...extra },
  }
}

export const queueOf = (n: number, prefix = "q") =>
  Array.from({ length: n }, (_, i) => ({ uid: `${prefix}${i}`, source: "context", item: entity(`${prefix}${i}`) }))

/**
 * A stand-in for Soloist's WebSocket API, on a free loopback port.
 * https://developer.spotify.com/personal/documentation/soloist/reference/websocket-api
 */
import type { Media } from "../contracts"
import type { Endpoint } from "../soloist"
import { LIKED_CONTEXT, type Library } from "./library"
import { createPlayback, type Change, type Entry } from "./playback"

export const DEVICE_NAME = "spozy demo"
const BROADCAST_LIMIT = 10

type Command = { type?: string; command?: string } & Record<string, unknown>
type Socket = Bun.ServerWebSocket<undefined>

function entity(library: Library, media: Media) {
  const named = (uri: string | undefined, name: string) => ({ entity: { uri, decorations: { identity: { name } } } })
  return {
    uri: media.uri,
    entity_type: media.kind,
    decorations: {
      identity: { name: media.name },
      creators: media.kind === "playlist" ? [] : [named(media.artistUri, media.subtitle)],
      parent: media.album ? named(media.albumUri, media.album) : undefined,
      playback: media.durationMs ? { duration_ms: media.durationMs } : undefined,
      visual_identity: media.coverUrl ? { cover: [{ url: media.coverUrl, size: "large" }] } : undefined,
    },
  }
}

export type FakeSoloistOptions = { paired: boolean; delayMs?: number; record?: (entry: object) => void }

export function createFakeSoloist(library: Library, opts: FakeSoloistOptions) {
  const sockets = new Set<Socket>()
  let server: ReturnType<typeof serve> | undefined

  const playback = createPlayback(library, (changes) => {
    for (const change of new Set(changes)) broadcast(events[change]())
  })

  const item = () => (playback.state.current ? entity(library, playback.state.current.media) : undefined)
  const context = () => {
    const uri = playback.state.context ?? ""
    const liked: Media = { kind: "playlist", uri, name: "Liked Songs", subtitle: "" }
    const media = uri === LIKED_CONTEXT ? liked : library.byUri.get(uri)
    return media ? entity(library, media) : undefined
  }
  const options = () => ({ shuffle: playback.state.shuffle, repeat: playback.state.repeat })
  const position = () => ({
    position_ms: Math.round(playback.position()),
    timestamp_ms: Date.now(),
    speed: playback.state.status === "playing" ? 1 : 0,
  })
  const entries = (list: Entry[], limit: number) =>
    list.slice(0, limit || undefined).map((e) => ({ uid: e.uid, source: e.source, item: entity(library, e.media) }))

  const events: Record<Change, () => object> = {
    track: () => ({ type: "track_changed", item: item() }),
    status: () => ({ type: "playback_changed", status: playback.state.status }),
    position: () => ({ type: "position_sync", position: position() }),
    queue: () => queue(BROADCAST_LIMIT),
    context: () => ({ type: "context_changed", context: context() }),
    volume: () => ({ type: "volume_changed", volume: playback.state.volume }),
    options: () => ({ type: "options_changed", options: options() }),
    device: () => ({ type: "device_changed", is_active: playback.state.active, device_name: DEVICE_NAME }),
  }

  const queue = (limit: number) => ({
    type: "queue_changed",
    previous: entries(playback.previousEntries(), limit),
    upcoming: entries(playback.upcomingEntries(), limit),
  })
  const auth = () => ({
    type: "auth_state",
    logged_in: opts.paired,
    is_active: playback.state.active,
    device_name: DEVICE_NAME,
  })
  const snapshot = () => ({
    type: "playback_state",
    status: playback.state.status,
    item: item(),
    context: context(),
    position: position(),
    volume: playback.state.volume,
    is_active: playback.state.active,
    options: options(),
    audio_quality: { tier: "lossless", source_bit_depth: 24 },
  })

  function broadcast(event: object): void {
    if (!opts.paired) return
    for (const ws of sockets) ws.send(JSON.stringify(event))
    // track and status changes also bring a full snapshot
    const type = (event as { type: string }).type
    if (type === "track_changed" || type === "playback_changed") {
      for (const ws of sockets) ws.send(JSON.stringify(snapshot()))
    }
  }

  /** Returns an error message, or nothing when the command was carried out. */
  function control(c: Command): string | undefined {
    const p = playback
    const flag = typeof c.enabled === "boolean" ? c.enabled : undefined
    switch (c.command) {
      case "play":
        p.setActive(true)
        if (c.uri === undefined) return void p.resume()
        return p.playUri(String(c.uri)) ? undefined : "unknown uri"
      case "pause":
        return void p.pause()
      case "skip_next":
        return void p.next()
      case "skip_prev":
        return void p.previous()
      case "seek":
        if (typeof c.position_ms !== "number" || c.position_ms < 0) return "invalid position_ms"
        return p.seek(c.position_ms) ? undefined : "nothing to seek"
      case "set_volume":
        if (typeof c.volume !== "number" || c.volume < 0 || c.volume > 100) return "invalid volume"
        return void p.setVolume(c.volume)
      case "set_shuffle":
        return flag === undefined ? "invalid enabled" : void p.setShuffle(flag)
      case "set_repeat_context":
        return flag === undefined ? "invalid enabled" : void p.setRepeat("context", flag)
      case "set_repeat_track":
        return flag === undefined ? "invalid enabled" : void p.setRepeat("track", flag)
      case "add_to_queue":
        return p.add(String(c.uri)) ? undefined : "add_to_queue needs a track uri"
      case "activate":
        return void p.setActive(true)
      case "deactivate":
        p.pause()
        return void p.setActive(false)
      default:
        return "unknown command"
    }
  }

  function answer(ws: Socket, raw: string): void {
    const reply = (event: object) => void ws.send(JSON.stringify(event))
    let command: Command
    try {
      command = JSON.parse(raw) as Command
    } catch {
      return reply({ type: "error", message: "malformed JSON" })
    }
    opts.record?.(command)
    if (command?.type !== "command") return reply({ type: "error", message: "unknown message type" })
    if (command.command === "get_auth_state") return reply(auth())
    if (!opts.paired) return reply({ type: "error", message: "not logged in" })
    if (command.command === "get_state") return reply(snapshot())
    if (command.command === "get_queue") return reply(queue(Number(command.limit) || 0))
    const error = control(command)
    reply(error ? { type: "error", message: error } : { type: "command_result", command: command.command })
  }

  function serve() {
    return Bun.serve<undefined>({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (req, s) => (s.upgrade(req, { data: undefined }) ? undefined : new Response("no", { status: 400 })),
      websocket: {
        open(ws) {
          sockets.add(ws)
          ws.send(JSON.stringify(auth()))
          if (opts.paired) ws.send(JSON.stringify(snapshot()))
        },
        close: (ws) => void sockets.delete(ws),
        message(ws, data) {
          if (opts.delayMs) setTimeout(() => answer(ws, String(data)), opts.delayMs)
          else answer(ws, String(data))
        },
      },
    })
  }

  return {
    playback,
    /** Listen again; like a restarted Soloist, usually on another port. */
    start(): void {
      server ??= serve()
    },
    drop(): void {
      void server?.stop(true)
      server = undefined
      sockets.clear()
    },
    endpoints(): Endpoint[] {
      return server ? [{ addr: "127.0.0.1", port: server.port! }] : []
    },
    stop(): void {
      playback.stop()
      void server?.stop(true)
      server = undefined
    },
  }
}

export type FakeSoloist = ReturnType<typeof createFakeSoloist>

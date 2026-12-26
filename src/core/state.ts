/** Player state as signals, updated by merging Soloist events into it. */
import { signal } from "@zaly/tui"
import type { ConnectionState, Media, PlayerState, QueueEntry, RepeatMode } from "../contracts"
import type { SoloistEvent } from "../soloist"
import type { Clock } from "./clock"
import { createMediaReader, type Entity } from "./media"

type Status = ReturnType<PlayerState["status"]>
type Position = { position_ms: number; timestamp_ms: number; speed: number }
type Options = { shuffle?: boolean; repeat?: string }
type Quality = { tier?: string; source_bit_depth?: number | null }

function qualityLabel(quality: Quality | undefined): string | undefined {
  if (!quality?.tier || quality.tier === "unknown") return undefined
  const tier = quality.tier.replaceAll("_", " ")
  return quality.source_bit_depth ? `${tier} ${quality.source_bit_depth}-bit` : tier
}

export function createState(clock: Clock) {
  const reader = createMediaReader()
  const connection = signal<ConnectionState>({ status: "connecting" })
  const loggedIn = signal(false)
  const deviceName = signal("")
  const active = signal(false)
  const status = signal<Status>("idle")
  const track = signal<Media | undefined>(undefined)
  const context = signal<Media | undefined>(undefined)
  const volume = signal(0)
  const shuffle = signal(false)
  const repeat = signal<RepeatMode>("off")
  const quality = signal<string | undefined>(undefined)
  const previous = signal<readonly QueueEntry[]>([])
  const upcoming = signal<readonly QueueEntry[]>([])
  const lastError = signal<string | undefined>(undefined)
  let anchor: Position = { position_ms: 0, timestamp_ms: 0, speed: 0 }

  function positionMs(now: number = clock.now()): number {
    const at = anchor.position_ms + (now - anchor.timestamp_ms) * anchor.speed
    return Math.max(0, Math.min(at, track.get()?.durationMs ?? Infinity))
  }

  function setAnchor(ms: number, speed: number): void {
    anchor = { position_ms: ms, timestamp_ms: clock.now(), speed }
  }

  function syncPosition(position: unknown): void {
    const p = position as Partial<Position> | undefined
    if (typeof p?.position_ms !== "number") return
    anchor = { position_ms: p.position_ms, timestamp_ms: p.timestamp_ms ?? clock.now(), speed: p.speed ?? 0 }
  }

  function setStatus(next: unknown): void {
    if (typeof next !== "string") return
    // Freeze or thaw the clock until the matching position_sync arrives.
    if (next !== "playing") setAnchor(positionMs(), 0)
    else if (anchor.speed === 0) setAnchor(positionMs(), 1)
    status.set(next as Status)
  }

  function setTrack(item: Entity | undefined): boolean {
    const changed = item?.uri !== track.get()?.uri
    track.set(reader.media(item))
    if (changed) quality.set(undefined)
    return changed
  }

  function setOptions(options: unknown): void {
    const o = options as Options | undefined
    if (typeof o?.shuffle === "boolean") shuffle.set(o.shuffle)
    if (o?.repeat === "off" || o?.repeat === "context" || o?.repeat === "track") repeat.set(o.repeat)
  }

  function setActive(event: SoloistEvent): void {
    if (typeof event.is_active === "boolean") active.set(event.is_active)
  }

  function setDevice(event: SoloistEvent): void {
    setActive(event)
    if (typeof event.device_name === "string") deviceName.set(event.device_name)
  }

  function clearSession(): void {
    setTrack(undefined)
    context.set(undefined)
    previous.set([])
    upcoming.set([])
    status.set("idle")
    setAnchor(0, 0)
  }

  /** `playback_state` is a full snapshot: an absent item or context means none. */
  function snapshot(event: SoloistEvent): void {
    setTrack(event.item as Entity | undefined)
    context.set(reader.media(event.context as Entity | undefined))
    quality.set(qualityLabel(event.audio_quality as Quality | undefined))
    setActive(event)
    if (typeof event.volume === "number") volume.set(event.volume)
    setOptions(event.options)
    if (typeof event.status === "string") status.set(event.status as Status)
    if (event.position) syncPosition(event.position)
    else setAnchor(0, 0)
  }

  const handlers: Record<string, (event: SoloistEvent) => void> = {
    auth_state(event) {
      setDevice(event)
      loggedIn.set(event.logged_in === true)
      if (event.logged_in === true) lastError.set(undefined)
      else {
        active.set(false)
        clearSession()
      }
    },
    playback_state: snapshot,
    track_changed(event) {
      if (setTrack(event.item as Entity | undefined)) setAnchor(0, status.get() === "playing" ? 1 : 0)
    },
    playback_changed: (event) => setStatus(event.status),
    volume_changed(event) {
      if (typeof event.volume === "number") volume.set(event.volume)
    },
    position_sync: (event) => syncPosition(event.position),
    queue_changed(event) {
      if (event.previous) previous.set(reader.queue(event.previous))
      if (event.upcoming) upcoming.set(reader.queue(event.upcoming))
    },
    context_changed: (event) => context.set(reader.media(event.context as Entity | undefined)),
    options_changed: (event) => setOptions(event.options),
    device_changed: setDevice,
    command_result: () => lastError.set(undefined),
    error: (event) => lastError.set(String(event.message ?? "unknown error")),
  }

  const view: PlayerState = {
    connection: connection.get,
    loggedIn: loggedIn.get,
    deviceName: deviceName.get,
    active: active.get,
    status: status.get,
    track: track.get,
    context: context.get,
    volume: volume.get,
    shuffle: shuffle.get,
    repeat: repeat.get,
    quality: quality.get,
    previous: previous.get,
    upcoming: upcoming.get,
    lastError: lastError.get,
    positionMs,
  }

  return {
    view,
    apply: (event: SoloistEvent) => handlers[event.type]?.(event),
    setConnection: (next: ConnectionState) => connection.set(next),
    /** Show a command's effect before Soloist confirms it, so key repeat accumulates. */
    assumeVolume: (percent: number) => volume.set(percent),
    assumePosition: (ms: number) => setAnchor(ms, anchor.speed),
    /** Keep the last track on screen, but stop its clock. */
    offline(): void {
      setAnchor(positionMs(), 0)
      status.set("idle")
      loggedIn.set(false)
      active.set(false)
    },
  }
}

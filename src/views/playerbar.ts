/** The text half of the player: title, artist, progress and flags. */
import type { StyleBuilder } from "./style"
import type { Player, Settings } from "../contracts"
import { progressBar } from "../motion/bar"
import type { IconName } from "./context"
import { connectionStatus } from "./status"
import { padStart, time, truncate, width, wrap } from "./text"

export type BarContext = {
  player: Player
  settings: Settings
  style: StyleBuilder
  icons: Record<IconName, string>
  spinner: string
}

/** Cells of the progress bar in a row `room` wide. Also sets how often it needs redrawing. */
export const barCells = (room: number, durationMs = 0) =>
  Math.max(0, room - 2 * Math.max(4, time(durationMs).length) - 2)

/** `left` truncated so that `right` fits at the end of the row. */
function ends(left: string, right: string, room: number, paint: (s: string) => string, faint: (s: string) => string) {
  const space = room - width(right) - 2
  if (!right || space < 12) return paint(truncate(left, room))
  const shown = truncate(left, space)
  return paint(shown) + padStart(faint(right), room - width(shown))
}

function progressRow(ctx: BarContext, room: number): string {
  const { player, style, settings } = ctx
  const duration = player.state.track()?.durationMs ?? 0
  const position = player.state.positionMs()
  const label = Math.max(4, time(duration).length)
  const cells = barCells(room, duration)
  const { filled, empty } = progressBar(duration ? position / duration : 0, cells, settings.look.progress)
  return `${style.muted(padStart(time(position), label))} ${style.primary(filled)}${style.muted(empty)} ${style.muted(time(duration).padStart(label))}`
}

function flags(ctx: BarContext, room: number): string {
  const { player, style, icons } = ctx
  const { shuffle, repeat, volume, quality, deviceName, active } = player.state
  const on = (lit: boolean, text: string) => (lit ? style.accent(text) : style.muted(text))
  const mode = repeat()
  const parts = [
    [`${icons.shuffle} shuffle`, shuffle()],
    [`${mode === "track" ? icons.repeatOne : icons.repeat} ${mode === "track" ? "repeat one" : "repeat"}`, mode !== "off"],
    [`${icons.volume} ${volume()}%`, false],
  ] as const
  let out = ""
  let used = 0
  for (const [text, lit] of parts) {
    const gap = used ? 3 : 0
    if (used + gap + width(text) > room) break
    out += " ".repeat(gap) + on(lit, text)
    used += gap + width(text)
  }
  const elsewhere = active?.() === false ? "playing elsewhere" : ""
  const right = [elsewhere || deviceName(), quality()].filter(Boolean).join(" · ")
  if (right && used + 3 + width(right) <= room) out += padStart(style.muted(right), room - used)
  return out
}

/** Exactly `lines` rows, each at most `room` cells. */
export function barLines(ctx: BarContext, room: number, lines: number): string[] {
  const { player, style, icons } = ctx
  const state = player.state
  const track = state.track()
  const status = connectionStatus(state.connection(), state.loggedIn(), state.deviceName())
  const blank = Array<string>(lines).fill("")

  if (!track) {
    const title = status?.title ?? "Nothing playing"
    const hint = status?.hint ?? "Press / to search, or pick something from the library"
    const paint = status?.bad ? style.error : style.bold
    const head = truncate(status?.busy ? `${ctx.spinner} ${title}` : title, room)
    return [paint(head), ...wrap(hint, room).map((l) => style.muted(l)), ...blank].slice(0, lines)
  }

  const playing = state.status()
  const icon = playing === "buffering" ? ctx.spinner : playing === "playing" ? icons.playing : icons.paused
  // A lost connection keeps the last song on screen, so say why it stopped.
  const warning = status ? status.title : ""
  const title = `${style.primary(icon)} ${style.bold(truncate(track.name, Math.max(0, room - 2 - (warning ? Math.min(width(warning) + 2, room / 2) : 0))))}`
  const top = warning
    ? title + padStart(style.warn(truncate(warning, room - width(title) - 2)), room - width(title))
    : title
  const artist = [track.subtitle, track.album].filter(Boolean).join(" — ")
  const volume = `${icons.volume} ${state.volume()}%`
  if (lines < 4) {
    return [top, ends(artist, volume, room, style.accent, style.muted), progressRow(ctx, room)].slice(0, lines)
  }
  const spare = blank.slice(4)
  return [top, style.accent(truncate(artist, room)), ...spare, progressRow(ctx, room), flags(ctx, room)]
}

/**
 * What every view and popup receives. Types only, no runtime code.
 *
 * views/app.ts builds the one AppContext; popups/ and panes only consume it.
 */
import type { Accessor, createRenderer } from "@zaly/tui"
import type { Lyrics, Media, Motion, PaneName, Player, Settings, SettingsStore, SpotifyApi } from "../contracts"
import type { SpozyActions } from "../actions/registry"

export type Renderer = Awaited<ReturnType<typeof createRenderer>>

/** What the main pane shows. Each one opened is a step `back` can undo. */
export type MainView =
  | { type: "home" }
  | { type: "liked" }
  | { type: "playlist" | "album" | "artist"; media: Media }
  | { type: "lyrics" }

export type ToastKind = "success" | "info" | "error"

export interface AppContext {
  renderer: Renderer
  player: Player
  api: SpotifyApi
  settings: SettingsStore
  actions: SpozyActions
  motion: Motion

  /** Focused pane, or undefined while a popup is open. */
  focus: Accessor<PaneName | undefined>
  view: Accessor<MainView>
  open(view: MainView): void
  back(): void

  /** Song keys act on these: the marked songs, else the highlighted one. */
  selection: Accessor<readonly Media[]>
  lyrics: Accessor<Lyrics | undefined>

  /** Shared song actions, so search and panes behave the same. They toast and never throw. */
  playMedia(media: Media, from?: { context?: Media; tracks?: readonly Media[] }): Promise<void>
  /** Play a whole artist, album or playlist. */
  playAll(media: Media): Promise<void>
  queueMedia(media: readonly Media[]): Promise<void>
  /** Opens the playlist picker for these songs. */
  addToPlaylist(media: readonly Media[]): void

  toast(message: string, kind?: ToastKind): void
  /** Turn any thrown value into a toast that says what to do next. */
  fail(error: unknown): void
  quit(): void
}

/** Icons for the chosen `look.icons`. */
export type IconName =
  | "track" | "album" | "artist" | "playlist" | "liked" | "queue" | "playing" | "paused"
  | "shuffle" | "repeat" | "repeatOne" | "volume" | "search" | "marked" | "success" | "error" | "info"

export type Icons = (settings: Settings) => Record<IconName, string>

/** Implemented in views/popups/index.ts, used by views/app.ts. */
export interface Popups {
  search(): void
  playlistPicker(songs: readonly Media[]): void
  /** What can be done with this one; `play` plays it where it is listed. */
  options(media: Media, play?: () => void): void
  help(): void
  pinMix(): void
  palette(): void
  settings(): void
  themes(): void
  toast(message: string, kind: ToastKind): void
  /** Shows itself whenever `actions.pending` is set by the leader. */
  mountLeaderMenu(): void
  /** True while a popup owns the keyboard. */
  isOpen: Accessor<boolean>
}

export type CreatePopups = (ctx: AppContext) => Popups

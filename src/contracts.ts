/**
 * Shared types between modules. Types only, no runtime code.
 *
 *   core/    Soloist connection, player state, updater
 *   api/     Spotify Web API, lyrics
 *   config/  settings file, themes
 *   motion/  animation
 *   actions/ named actions, keymap, leader
 *   views/   everything drawn on screen
 */
import type { Accessor } from "@zaly/tui"

// -- music ------------------------------------------------------------------

export type MediaKind = "track" | "album" | "artist" | "playlist" | "episode"

/** One song, album, artist or playlist, whichever API it came from. */
export type Media = {
  kind: MediaKind
  uri: string
  name: string
  /** Artists of a track or album, owner of a playlist. */
  subtitle: string
  album?: string
  albumUri?: string
  /** The first artist. `artists` has all of them, when known. */
  artistUri?: string
  artists?: { name: string; uri: string }[]
  /** Release year of a song or album. */
  year?: string
  /** What sort of record an album is. */
  albumType?: "album" | "single" | "compilation"
  durationMs?: number
  coverUrl?: string
  /** Playlists: whether the user may add songs. */
  editable?: boolean
  /** A mix pinned to Home: plays straight from its link, since Spotify lists no songs. */
  pinned?: boolean
  /** A Continue playing row: resumes this song at this position in ms. */
  resumeMs?: number
  /** Continue playing's song: the playlist or album to resume it inside. */
  resumeIn?: Media
}

/** Where playback was left: a song, its position, and the playlist or album it came from. */
export type Resume = { track: Media; positionMs: number; context?: Media }

export type QueueEntry = {
  uid: string
  /** `queue` = the user added it, `context` = from the playing album/playlist. */
  source: "context" | "queue" | "autoplay"
  media: Media
}

export type RepeatMode = "off" | "context" | "track"

export type ConnectionState =
  | { status: "connecting" }
  | { status: "starting" }
  | { status: "connected"; url: string }
  | { status: "reconnecting"; attempt: number }
  | { status: "unavailable"; reason: string }

// -- core -------------------------------------------------------------------

export interface PlayerState {
  connection: Accessor<ConnectionState>
  loggedIn: Accessor<boolean>
  deviceName: Accessor<string>
  /** Whether Soloist is the active Spotify Connect device. */
  active: Accessor<boolean>
  status: Accessor<"idle" | "playing" | "paused" | "buffering">
  track: Accessor<Media | undefined>
  context: Accessor<Media | undefined>
  volume: Accessor<number>
  shuffle: Accessor<boolean>
  repeat: Accessor<RepeatMode>
  /** e.g. "lossless 24-bit", or undefined when unknown. */
  quality: Accessor<string | undefined>
  previous: Accessor<readonly QueueEntry[]>
  upcoming: Accessor<readonly QueueEntry[]>
  lastError: Accessor<string | undefined>
  /** Interpolated position now, in ms, clamped to the duration. */
  positionMs(now?: number): number
}

export interface Player {
  state: PlayerState
  /** Connect and keep reconnecting until `stop()`. Never throws. */
  start(): void
  stop(): void
  play(uri?: string): void
  pause(): void
  /** Make Soloist the active Spotify Connect device. */
  activate(): void
  toggle(): void
  next(): void
  prev(): void
  seekTo(ms: number): void
  seekBy(ms: number): void
  setVolume(percent: number): void
  setShuffle(on: boolean): void
  setRepeat(mode: RepeatMode): void
  /** Tracks only. Resolves false if Soloist rejects or is offline. */
  addToQueue(uri: string): Promise<boolean>
}

// -- api --------------------------------------------------------------------

export type Page<T> = { items: T[]; next?: string; total?: number }

export type LyricLine = { atMs: number; text: string }
export type Lyrics = { synced: LyricLine[]; plain?: string }

/** Throws `ApiError` on failure; `kind` tells the UI what to say. */
export type ApiErrorKind = "login" | "permission" | "rate-limit" | "not-found" | "network" | "other"

export interface SpotifyApi {
  search(query: string, signal?: AbortSignal): Promise<Media[]>
  likedSongs(cursor?: string): Promise<Page<Media>>
  playlists(cursor?: string): Promise<Page<Media>>
  playlistTracks(uri: string, cursor?: string): Promise<Page<Media>>
  album(uri: string): Promise<{ media: Media; tracks: Media[] }>
  /** `songs` come from search, since Spotify has no list of an artist's top songs. */
  artist(uri: string): Promise<{ media: Media; songs: Media[]; albums: Media[] }>
  createPlaylist(name: string): Promise<Media>
  addToPlaylist(playlistUri: string, trackUris: string[]): Promise<void>
  /** Play a track inside its album or playlist, on the named Connect device; resumes at `positionMs`. */
  playInContext(opts: { contextUri: string; trackUri: string; deviceName: string; positionMs?: number }): Promise<void>
  /** Play a whole artist, album or playlist from the start. */
  playContext(opts: { contextUri: string; deviceName: string }): Promise<void>
  /** Play a plain list of songs, for Liked Songs and marked songs, starting at `startUri` (and `positionMs`). */
  playTracks(opts: { trackUris: string[]; startUri?: string; deviceName: string; positionMs?: number }): Promise<void>
  /** Recently played songs, newest first; the same song may appear more than once. */
  recentlyPlayed(): Promise<Media[]>
  /** Top songs over about the last four weeks. */
  topTracks(): Promise<Media[]>
  /** Top artists over about the last four weeks. */
  topArtists(): Promise<Media[]>
}

// -- config -----------------------------------------------------------------

export type PaneName = "library" | "main" | "queue"

export type Settings = {
  /** Built-in name, a file in ~/.config/spozy/themes, "terminal" or "album-art". */
  theme: string
  background: "solid" | "transparent" | "album-art"
  layout: {
    /** Left to right. A pane left out is hidden. */
    panes: PaneName[]
    libraryWidth: number
    queueWidth: number
    player: "top" | "bottom"
    density: "compact" | "roomy"
    /** Cover and facts of the highlighted row, above the queue. */
    details: boolean
  }
  look: {
    border: "rounded" | "single" | "double" | "heavy" | "none"
    icons: "nerd" | "unicode" | "ascii"
    progress: "line" | "block" | "dots"
    artSize: "small" | "medium" | "large" | "off"
  }
  motion: { level: "full" | "reduced" | "off"; speed: number }
  visualizer: boolean
  lyrics: boolean
  leader: string
  leaderTimeoutMs: number
  /** Action id -> keys. An empty list turns the binding off. */
  keys: Record<string, string[]>
  /** Mixes pinned to Home, in the order shown. */
  pins: Pin[]
}

/** A mix pinned to Home by its link. Spotify lists no songs for it, so spozy only plays it. */
export type Pin = { name: string; uri: string }

export type SettingsIssue = { path: string; message: string }

export interface SettingsStore {
  current: Accessor<Settings>
  issues: Accessor<readonly SettingsIssue[]>
  /** Show a value without saving it. */
  preview(patch: DeepPartial<Settings>): void
  cancelPreview(): void
  /** Validate, apply and write. Keeps unknown keys such as `clientId`. */
  save(patch: DeepPartial<Settings>): Promise<void>
}

export type DeepPartial<T> = T extends readonly unknown[] ? T : T extends object ? { [K in keyof T]?: DeepPartial<T[K]> } : T

// -- motion -----------------------------------------------------------------

export interface Motion {
  /** Animate a number towards each new target. Jumps when motion is off. */
  spring(initial: number, opts?: { durationMs?: number }): { value: Accessor<number>; to(target: number): void; stop(): void }
  /** Fade a hex colour towards each new target. */
  colour(initial: string, opts?: { durationMs?: number }): { value: Accessor<string>; to(target: string): void; stop(): void }
  /** Calls `fn` about 30 times a second while `active` is true. */
  ticker(active: Accessor<boolean>, fn: (nowMs: number) => void): () => void
}

// -- actions ----------------------------------------------------------------

/** Where a binding applies. `global` works unless a text field has focus. */
export type ActionScope = "global" | "list" | "song"

export type SpozyAction = {
  id: string
  title: string
  scope: ActionScope
  /** Default keys. `<leader>` is allowed, e.g. "<leader> t" or "g g". */
  keys: string[]
  run: () => void | Promise<void>
}

export type PendingKeys = { typed: string[]; next: { key: string; title: string }[] }

export interface ActionRegistry {
  add(action: SpozyAction): () => void
  list(): readonly SpozyAction[]
  run(id: string): void
  /** Resolved keys for an action, after user settings. */
  keysFor(id: string): string[]
  /** Set while a sequence is half typed, for the leader menu. */
  pending: Accessor<PendingKeys | undefined>
  /** Feed one key. Returns true if it was consumed. */
  handle(key: string, scopes: readonly ActionScope[]): boolean
  cancel(): void
}

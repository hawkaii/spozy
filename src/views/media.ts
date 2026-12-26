/** Song actions shared by keys, panes and popups. They toast and never throw. */
import type { Media, Player, SpotifyApi } from "../contracts"
import type { MainView, ToastKind } from "./context"
import { viewFor } from "./model"
import { kindOf, problem } from "./problems"

export type MediaOptions = {
  player: Player
  api: SpotifyApi
  open: (view: MainView) => void
  toast: (message: string, kind?: ToastKind) => void
}

/** The Web API starts a list at its first song, so send the chosen one and what follows. */
const LIMIT = 100

/** How long to wait for Soloist to report a shuffle change, and the chosen song. */
const SHUFFLE_MS = 1000
const STARTED_MS = 4000
/** After a server error: how long the music may still take to start by itself. */
const ANYWAY_MS = 1500
/** How long an idle player gets to become the active device. */
const AWAKE_MS = 1500

async function until(check: () => boolean, ms: number): Promise<void> {
  for (const end = Date.now() + ms; !check() && Date.now() < end; ) await Bun.sleep(25)
}

/** Errors where Spotify may have done it anyway, and where trying again can help. */
function unsure(error: unknown): boolean {
  const { status, kind } = (error ?? {}) as { status?: number; kind?: string }
  // A device that has just woken up can be "not found" for a moment.
  return (status !== undefined && status >= 500) || kind === "network" || kind === "not-found"
}

const playable = (media: Media) => media.kind === "track" || media.kind === "episode"
const songs = (count: number) => `${count} song${count === 1 ? "" : "s"}`

export function createMediaActions(opts: MediaOptions) {
  const { player, api, toast } = opts

  function connected(): boolean {
    if (player.state.connection().status !== "connected") {
      toast("Soloist is not connected yet. Try again in a moment", "error")
      return false
    }
    if (player.state.loggedIn()) return true
    toast("The player is not paired yet. This is separate from bun run login: play a song in Spotify on your phone, then pick “spozy” from its device list", "error")
    return false
  }

  function playAlone(media: Media): void {
    if (player.state.active?.() === false) player.activate?.()
    player.play(media.uri)
  }

  /** Spotify refuses or loses play requests for a player that has gone idle. */
  async function wake(): Promise<void> {
    if (player.state.active?.() !== false) return
    player.activate?.()
    await until(() => player.state.active(), AWAKE_MS)
  }

  /** Goes up with each choice, so a slow earlier one never takes over from a newer one. */
  let choice = 0

  /**
   * Spotify sometimes answers a play request with 502 although the music
   * starts. So look before believing it, then try once more. Starting the
   * same song twice does no harm.
   */
  async function insist(send: () => Promise<void>, started: () => boolean): Promise<void> {
    const mine = choice
    await wake()
    if (mine !== choice) return
    // Something already playing cannot tell us that the request worked.
    const before = started()
    for (let attempt = 1; ; attempt++) {
      try {
        return await send()
      } catch (error) {
        if (!unsure(error)) throw error
        await until(() => mine !== choice || (!before && started()), ANYWAY_MS)
        if (mine !== choice || (!before && started())) return
        if (attempt === 2) throw error
      }
    }
  }

  let restoreShuffle = false
  let listRun = 0

  /**
   * With shuffle on, Spotify starts a plain list at a random song. So start it
   * unshuffled, then shuffle again once the chosen song is playing.
   */
  async function playList(trackUris: string[], startUri: string, deviceName: string): Promise<void> {
    const run = ++listRun
    const { state } = player
    await wake()
    if (state.shuffle()) {
      restoreShuffle = true
      player.setShuffle(false)
      await until(() => !state.shuffle(), SHUFFLE_MS)
    }
    try {
      // A newer choice made while waiting takes over, and restores shuffle itself.
      if (run !== listRun) return
      await insist(() => api.playTracks({ trackUris, startUri, deviceName }), () => state.track()?.uri === startUri)
      if (restoreShuffle) await until(() => run !== listRun || state.track()?.uri === startUri, STARTED_MS)
    } finally {
      if (run === listRun && restoreShuffle) {
        restoreShuffle = false
        player.setShuffle(true)
      }
    }
  }

  async function playMedia(media: Media, from?: { context?: Media; tracks?: readonly Media[] }): Promise<void> {
    const view = viewFor(media)
    if (view) return opts.open(view)
    if (!connected()) return
    const mine = ++choice
    const deviceName = player.state.deviceName() || "spozy"
    const context = from?.context
    const list = from?.tracks?.filter(playable) ?? []
    try {
      if (context?.kind === "album" || context?.kind === "playlist") {
        await insist(
          () => api.playInContext({ contextUri: context.uri, trackUri: media.uri, deviceName }),
          () => player.state.track()?.uri === media.uri,
        )
      } else if (list.length > 1) {
        const at = Math.max(0, list.findIndex((m) => m.uri === media.uri))
        const trackUris = list.slice(at, at + LIMIT).map((m) => m.uri)
        await playList(trackUris, media.uri, deviceName)
      } else {
        playAlone(media)
      }
      if (mine === choice) toast(`Playing “${media.name}”`, "success")
    } catch (error) {
      if (mine !== choice) return
      try {
        playAlone(media)
        const { message, hint } = problem(error)
        const yours = ["login", "permission", "rate-limit"].includes(kindOf(error) ?? "")
        const why = yours ? `${message}. ${hint}` : "Spotify could not start your list"
        // Spotify's autoplay takes over after a song played by itself.
        toast(`Playing “${media.name}” and similar songs. ${why}`, "info")
      } catch (failure) {
        toast(problem(failure).message, "error")
      }
    }
  }

  /** Play a whole artist, album or playlist. */
  async function playAll(media: Media): Promise<void> {
    if (!connected()) return
    choice++
    try {
      // Soloist takes albums and playlists itself; an artist needs the Web API.
      if (media.kind === "artist") {
        const deviceName = player.state.deviceName() || "spozy"
        await insist(() => api.playContext({ contextUri: media.uri, deviceName }), () => player.state.context()?.uri === media.uri)
      } else playAlone(media)
      toast(`Playing “${media.name}”`, "success")
    } catch (error) {
      const { message, hint } = problem(error)
      toast(`${message}. ${hint}`, "error")
    }
  }

  /** Returns the songs that made it, so their marks can be cleared. */
  async function queueMedia(media: readonly Media[]): Promise<void> {
    await queue(media)
  }

  async function queue(media: readonly Media[]): Promise<Media[]> {
    const tracks = media.filter((m) => m.kind === "track")
    if (!tracks.length) {
      if (media.length) toast("Only songs can be queued. Open it and choose songs", "info")
      return []
    }
    if (!connected()) return []
    const added: Media[] = []
    const failed: Media[] = []
    for (const track of tracks) {
      const ok = await player.addToQueue(track.uri).catch(() => false)
      ;(ok ? added : failed).push(track)
    }
    const skipped = media.length - tracks.length
    const note = skipped ? ` (${skipped} skipped: only songs can be queued)` : ""
    const what = added.length === 1 ? `“${added[0]!.name}”` : songs(added.length)
    if (!failed.length) toast(`Queued ${what}${note}`, "success")
    else {
      const names = failed.length === 1 ? `“${failed[0]!.name}”` : songs(failed.length)
      toast(`Queued ${added.length} of ${tracks.length}. Not added: ${names}. Press a to try again${note}`, "error")
    }
    return added
  }

  return { playMedia, playAll, queueMedia, queue, connected, playable }
}

export type MediaActions = ReturnType<typeof createMediaActions>

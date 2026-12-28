/** Everything the views draw from. Mutate, then call `changed()`. */
import { signal } from "@zaly/tui"
import type { Media, PaneName, Player, QueueEntry, Resume, Settings, SpotifyApi } from "../contracts"
import type { MainView } from "./context"
import { continueRows, jumpBack, LIKED, pinMedia, SECTION_ROWS, SectionList, uniqueSongs, type Section } from "./home"
import { List } from "./list"
import { createPage, sameView, type Page } from "./pages"
import { kindOf } from "./problems"
import { LIKED_URI } from "./rows"

/** The view a list row opens, or undefined for songs. */
export function viewFor(media: Media): MainView | undefined {
  if (media.uri === LIKED_URI) return { type: "liked" }
  if (media.kind === "album" || media.kind === "playlist" || media.kind === "artist") return { type: media.kind, media }
  return undefined
}

export type ModelOptions = {
  /** Current settings, for the pinned mixes. */
  settings?: () => Settings
  /** True when the stored login lacks the permissions the Home sections need. */
  scopesMissing?: () => boolean
  /** Where Continue playing and recently played playlists are kept between runs. */
  history?: {
    resume(): Resume | undefined
    saveResume(value: Resume | undefined): void
    recent(): Media[]
    saveRecent(list: readonly Media[]): void
  }
}

export function createModel(player: Player, api: SpotifyApi, opts: ModelOptions = {}) {
  const rev = signal(0)
  const changed = () => rev.set((n) => n + 1)
  const pane = signal<PaneName>("main")
  const view = signal<MainView>({ type: "home" })
  const zoom = signal(false)
  const zen = signal(false)

  const home = new SectionList(changed)
  // What the sections are built from; each may stay empty if its request failed.
  let recent: Media[] = []
  let topTracks: Media[] = []
  let topArtists: Media[] = []
  let playlists: Media[] = []
  let likedTotal: number | undefined
  let needsLogin = false
  let homeRun = 0
  let homeLoading = false
  let recentContexts: Media[] = []
  let resume: Resume | undefined

  // True while the Library pane is on screen; Home shows playlists only without it.
  let libraryOnScreen = true

  function sections(): Section[] {
    const pins = (opts.settings?.().pins ?? []).map(pinMedia)
    return [
      { key: "continue", title: "Continue playing", items: continueRows(resume) },
      { key: "recent-playlists", title: "Recently played playlists", items: recentContexts },
      { key: "liked", title: "Liked Songs", items: [LIKED] },
      { key: "jump-back", title: "Jump back in", items: jumpBack(recent, SECTION_ROWS) },
      { key: "recent", title: "Recently played", items: uniqueSongs(recent, SECTION_ROWS) },
      { key: "repeat", title: "On repeat this month", items: uniqueSongs(topTracks, SECTION_ROWS) },
      { key: "artists", title: "Your top artists", items: topArtists.slice(0, SECTION_ROWS) },
      { key: "pins", title: "Made for you", items: pins },
      ...(libraryOnScreen ? [] : [{ key: "playlists", title: "Your playlists", items: playlists.slice(0, SECTION_ROWS) }]),
    ].filter((section) => section.items.length > 0)
  }

  /** Rebuild the headings from the loaded sections, keeping the cursor where it was. */
  function rebuildHome(keepCursor: boolean): void {
    home.setSections(sections(), keepCursor)
    changed()
  }

  /** Soloist reports the playlist or album being played: remember it, newest first. */
  function recordContext(context: Media | undefined): void {
    if (!context?.uri) return
    const kind = context.kind
    if (kind !== "playlist" && kind !== "album") return
    // Liked Songs has its own heading.
    if (context.uri.includes(":collection")) return
    if (recentContexts[0]?.uri === context.uri) return
    recentContexts = [context, ...recentContexts.filter((m) => m.uri !== context.uri)].slice(0, 5)
    opts.history?.saveRecent(recentContexts)
    if (page().view.type === "home") rebuildHome(true)
  }

  /** Save where playback was left, so Home can offer to continue it later. */
  function recordResume(): void {
    if (!opts.history) return
    const track = player.state.track()
    if (!track) return
    const context = player.state.context()
    const before = `${resume?.track.uri ?? ""}|${resume?.context?.uri ?? ""}`
    resume = { track, positionMs: Math.round(player.state.positionMs()), ...(context ? { context } : {}) }
    opts.history.saveResume(resume)
    // Only a different song or source changes the rows; a moving position does not.
    const after = `${resume.track.uri}|${resume.context?.uri ?? ""}`
    if (before !== after && page().view.type === "home") rebuildHome(true)
  }

  /**
   * Load every section on its own. Empty or failed ones are left out; the
   * login hint stands in for the recent and top ones without the permissions.
   */
  async function refreshHome(): Promise<void> {
    const run = ++homeRun
    homeLoading = true
    home.loading = true
    home.error = undefined
    changed()
    const missing = opts.scopesMissing?.() ?? false
    const none = Promise.resolve<Media[]>([])
    const [recentResult, tracksResult, artistsResult, listsResult] = await Promise.allSettled([
      missing ? none : api.recentlyPlayed(),
      missing ? none : api.topTracks(),
      missing ? none : api.topArtists(),
      api.playlists(),
    ])
    if (run !== homeRun) return
    const value = (result: PromiseSettledResult<Media[]>) => (result.status === "fulfilled" ? result.value : [])
    const errors = [recentResult, tracksResult, artistsResult, listsResult].flatMap((result) =>
      result.status === "rejected" ? [result.reason] : [],
    )
    recent = value(recentResult)
    topTracks = value(tracksResult)
    topArtists = value(artistsResult)
    playlists =
      listsResult.status === "fulfilled" ? listsResult.value.items.filter((m) => m.uri !== LIKED_URI) : []
    if (listsResult.status === "fulfilled") likedTotal = listsResult.value.total
    needsLogin = missing || errors.some((error) => kindOf(error) === "permission")
    homeLoading = false
    home.loading = false
    home.loaded = true
    rebuildHome(true)
    // Nothing came from Spotify at all, and not because of a permission: the error stands in.
    const nothingRemote = !recent.length && !topTracks.length && !topArtists.length && !playlists.length
    if (nothingRemote && !needsLogin && errors.length) home.error = errors[0]
    changed()
  }

  const library: List = new List(
    () => {
      changed()
    },
    (cursor) => api.playlists(cursor),
    [LIKED],
  )
  const queue = new List(changed)
  let entries: QueueEntry[] = []

  const first: Page = { view: { type: "home" }, list: home as unknown as List, scroll: 0 }
  const stack: Page[] = [first]
  const page = () => stack[stack.length - 1]!

  recentContexts = opts.history?.recent() ?? []
  resume = opts.history?.resume()
  home.setSections(sections(), false)

  function open(next: MainView): void {
    if (!sameView(page().view, next)) {
      stack.push(next.type === "home" ? first : createPage(next, api, changed))
      view.set(next)
    }
    if (next.type === "home") void refreshHome()
    changed()
  }

  function back(): void {
    if (stack.length === 1) return
    stack.pop()
    view.set(page().view)
    if (page().view.type === "home") void refreshHome()
    changed()
  }

  /** The Library pane came or went. Does not refresh: the playlists are already loaded. */
  function setLibraryVisible(on: boolean): void {
    if (libraryOnScreen === on) return
    libraryOnScreen = on
    if (page().view.type === "home") rebuildHome(true)
  }

  /** Songs the user queued come first, then the rest of what is playing. */
  function syncQueue(upcoming: readonly QueueEntry[], context: Media | undefined): void {
    const queued = upcoming.filter((e) => e.source === "queue")
    const rest = upcoming.filter((e) => e.source !== "queue")
    const at = entries[queue.cursor]?.uid
    entries = [...queued, ...rest]
    queue.items = entries.map((e) => e.media)
    const from = rest[0]?.source === "autoplay" ? "Autoplay" : (context?.name ?? "")
    queue.headings = [
      ...(queued.length ? [{ at: 0, text: "Queued" }] : []),
      ...(rest.length ? [{ at: queued.length, text: from ? `Next from ${from}` : "Next up" }] : []),
    ]
    // Someone browsing the queue keeps their row; otherwise it shows what is next.
    const found = pane.get() === "queue" ? entries.findIndex((e) => e.uid === at) : -1
    queue.cursor = Math.max(0, found)
    changed()
  }

  const listFor = (name: PaneName): List => (name === "library" ? library : name === "queue" ? queue : page().list)

  /** The row the user is on, in whichever pane they are in. */
  const hovered = (): Media | undefined =>
    (pane.get() === "main" && page().view.type === "lyrics" ? undefined : listFor(pane.get()).current) ?? player.state.track()

  return {
    hovered,
    player,
    rev,
    changed,
    pane,
    view,
    zoom,
    zen,
    home,
    recordContext,
    recordResume,
      /** The heading the Details box shows a glimpse of, when Home is focused on one. */
    glimpse: () => (pane.get() === "main" && page().view.type === "home" ? home.heading : undefined),
    refreshHome,
    /** Settings changed the pins: redraw Home without asking Spotify again. */
    homeSettingsChanged: () => rebuildHome(true),
    setLibraryVisible,
    homeNeedsLogin: () => needsLogin,
    /** Why Home has nothing to show, if a load failed. */
    homeFailed: () => Boolean(home.error),
    homeLoading: () => homeLoading,
    library,
    queue,
    page,
    open,
    back,
    syncQueue,
    listFor,
    queueEntry: (index: number) => entries[index],
  }
}

export type Model = ReturnType<typeof createModel>

/** Everything the views draw from. Mutate, then call `changed()`. */
import { signal } from "@zaly/tui"
import type { Media, PaneName, Player, QueueEntry, SpotifyApi } from "../contracts"
import type { MainView } from "./context"
import { List } from "./list"
import { createPage, sameView, type Page } from "./pages"
import { LIKED_URI } from "./rows"

export const LIKED: Media = { kind: "playlist", uri: LIKED_URI, name: "Liked Songs", subtitle: "" }

/** The view a list row opens, or undefined for songs. */
export function viewFor(media: Media): MainView | undefined {
  if (media.uri === LIKED_URI) return { type: "liked" }
  if (media.kind === "album" || media.kind === "playlist" || media.kind === "artist") return { type: media.kind, media }
  return undefined
}

export function createModel(player: Player, api: SpotifyApi) {
  const rev = signal(0)
  const changed = () => rev.set((n) => n + 1)
  const pane = signal<PaneName>("main")
  const view = signal<MainView>({ type: "home" })
  const zoom = signal(false)
  const zen = signal(false)

  const home: List = new List(
    () => {
      // Home shows the library's rows, so reaching its end pages the library.
      if (home.items.length - home.cursor <= 10 && library.next && !library.error) void library.load()
      changed()
    },
    undefined,
    [LIKED],
  )
  const library: List = new List(
    () => {
      home.items = library.items
      changed()
    },
    (cursor) => api.playlists(cursor),
    [LIKED],
  )
  const queue = new List(changed)
  let entries: QueueEntry[] = []

  const first: Page = { view: { type: "home" }, list: home, scroll: 0 }
  const stack: Page[] = [first]
  const page = () => stack[stack.length - 1]!

  function open(next: MainView): void {
    if (!sameView(page().view, next)) {
      stack.push(next.type === "home" ? first : createPage(next, api, changed))
      view.set(next)
    }
    changed()
  }

  function back(): void {
    if (stack.length === 1) return
    stack.pop()
    view.set(page().view)
    changed()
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

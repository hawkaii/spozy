/**
 * spozy — a terminal music player for Spotify Soloist.
 *
 * Search (Spotify Web API) → play (Soloist WebSocket).
 */
import { createRenderer, effect, signal } from "@zaly/tui"
import { box } from "@zaly/tui/widgets/box"
import { text } from "@zaly/tui/widgets/text"
import { progress } from "@zaly/tui/widgets/progress"
import { input } from "@zaly/tui/widgets/input"
import { picker, type PickerItem } from "@zaly/tui/widgets/picker"
import { overlay } from "@zaly/tui/widgets/overlay"
import { discoverEndpoint, wsUrl, SoloistClient, type SoloistEvent } from "./soloist"
import { startSoloist } from "./start-soloist"
import { search, type SearchResult } from "./search"
import { ensureToken, login } from "./auth"

type Entity = {
  uri?: string
  entity_type?: string
  decorations?: {
    identity?: { name?: string }
    creators?: { entity?: { decorations?: { identity?: { name?: string } } } }[]
    parent?: { entity?: { decorations?: { identity?: { name?: string } } } }
    playback?: { duration_ms?: number }
  }
}

type PlaybackState = {
  status?: "idle" | "playing" | "paused" | "buffering"
  item?: Entity
  context?: Entity
  position?: { position_ms: number; timestamp_ms: number; speed: number }
  volume?: number
  is_active?: boolean
  options?: { shuffle?: boolean; repeat?: string }
}

function fmtTime(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) ms = 0
  const total = Math.floor(ms / 1000)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`
}

function trackName(item?: Entity): string {
  return item?.decorations?.identity?.name ?? "Nothing playing"
}

function trackArtist(item?: Entity): string {
  return (item?.decorations?.creators ?? [])
    .map((c) => c.entity?.decorations?.identity?.name)
    .filter((n): n is string => Boolean(n))
    .join(", ")
}

function trackAlbum(item?: Entity): string {
  return item?.decorations?.parent?.entity?.decorations?.identity?.name ?? ""
}

// -- state -----------------------------------------------------------------

const playback = signal<PlaybackState>({})
const nowTitle = signal<string>("Nothing playing")
const nowArtist = signal<string>("")
const nowAlbum = signal<string>("")
const fraction = signal<number>(0)
const durationMs = signal<number>(0)
const timeLabel = signal<string>("0:00 / 0:00")
const statusLine = signal<string>("connecting to soloist…")

const client = new SoloistClient()

function updateTrack(state: PlaybackState): void {
  nowTitle.set(trackName(state.item))
  nowArtist.set(trackArtist(state.item))
  nowAlbum.set(trackAlbum(state.item))
  durationMs.set(state.item?.decorations?.playback?.duration_ms ?? 0)
}

function applyEvent(event: SoloistEvent): void {
  switch (event.type) {
    case "auth_state":
      statusLine.set(
        event.logged_in
          ? `${event.device_name ?? "soloist"} · active: ${event.is_active ? "yes" : "no"}`
          : "not logged in — pair with Spotify Connect",
      )
      break
    case "playback_state": {
      const state = event as unknown as PlaybackState
      playback.set(state)
      updateTrack(state)
      break
    }
    case "track_changed": {
      const next = { ...playback.get(), item: event.item as Entity | undefined }
      playback.set(next)
      updateTrack(next)
      break
    }
    case "playback_changed":
      playback.set({ ...playback.get(), status: event.status as PlaybackState["status"] })
      break
    case "position_sync": {
      const pos = event.position as PlaybackState["position"] | undefined
      if (pos) playback.set({ ...playback.get(), position: pos })
      break
    }
    case "volume_changed":
      playback.set({ ...playback.get(), volume: event.volume as number })
      break
    case "options_changed":
      playback.set({ ...playback.get(), options: event.options as PlaybackState["options"] })
      break
    case "command_result":
      if (event.command === "play") statusLine.set("playing")
      break
    case "error":
      statusLine.set(`error: ${String(event.message ?? "unknown")}`)
      break
  }
}

// -- search overlay ---------------------------------------------------------

type SearchItem = PickerItem & { result: SearchResult }

const KIND_ICON: Record<string, string> = {
  track: "♪",
  artist: "👤",
  album: "▣",
  playlist: "☰",
}

function searchOverlay(renderer: Awaited<ReturnType<typeof createRenderer>>) {
  const query = signal<string>("")
  const items = signal<SearchItem[]>([])
  const loading = signal<boolean>(false)

  let debounce: ReturnType<typeof setTimeout> | undefined
  let requestId = 0

  async function runSearch(q: string): Promise<void> {
    const id = ++requestId
    if (!q.trim()) {
      items.set([])
      loading.set(false)
      return
    }
    loading.set(true)
    try {
      const results = await search(q)
      if (id !== requestId) return
      items.set(
        results.map((r) => ({
          text: r.name,
          name: `${KIND_ICON[r.kind] ?? "•"} ${r.name}`,
          desc: `${r.subtitle}${r.duration_ms ? ` · ${fmtTime(r.duration_ms)}` : ""}`,
          result: r,
        })),
      )
    } catch (err) {
      if (id !== requestId) return
      items.set([])
      statusLine.set(String(err instanceof Error ? err.message : err))
    } finally {
      if (id === requestId) loading.set(false)
    }
  }

  const field = input({
    placeholder: "search songs, artists, albums…",
    value: "",
  })
  field.on("mount", () => renderer.input.focus(field))

  effect(() => {
    const value = field.state.value ?? ""
    query.set(value)
    clearTimeout(debounce)
    debounce = setTimeout(() => void runSearch(value), 180)
  })

  const list = picker<SearchItem>({
    items: items.get,
    input: field,
    maxHeight: 12,
    counter: true,
  })

  const panel = overlay(
    {
      x: 2,
      y: 2,
      zIndex: 10,
      width: "fill",
      flexDirection: "column",
      border: "rounded",
      borderTitle: "search",
      padding: [0, 1],
    },
    field,
    box(
      { height: 1 },
      text(() => (loading.get() ? "searching…" : items.get().length ? `${items.get().length} results` : "type to search")),
    ),
    list,
  )

  panel.on("close", () => {
    clearTimeout(debounce)
  })

  list.on("accept", ({ item }) => {
    const result = item.result
    if (!result) return
    client.send("play", { uri: result.uri })
    statusLine.set(`→ ${result.name}`)
    panel.close()
  })

  return panel
}

// -- main -------------------------------------------------------------------

async function main(): Promise<void> {
  const renderer = await createRenderer()
  client.on(applyEvent)

  renderer.ui.add(
    () =>
      box(
        { border: "rounded", padding: [0, 1], flexDirection: "column" },
        box(
          { flexDirection: "row", gap: 1 },
          text(() => `▶ ${nowTitle.get()}`),
          text(() => (nowArtist.get() ? `· ${nowArtist.get()}` : "")),
          text(() => (nowAlbum.get() ? `· ${nowAlbum.get()}` : "")),
        ),
        progress({ value: fraction.get, label: () => timeLabel.get(), width: "fill" }),
        text(
          () =>
            `⏮ ⏯ ⏭  vol ${playback.get().volume ?? 0}%  ` +
            `shuffle ${playback.get().options?.shuffle ? "on" : "off"}  ` +
            `repeat ${playback.get().options?.repeat ?? "off"}  ${statusLine.get()}   / search`,
        ),
      ),
  )

  renderer.start()

  // Interpolate position from position_sync and update the bar.
  setInterval(() => {
    const state = playback.get()
    const pos = state.position
    const dur = durationMs.get()
    if (!pos || dur <= 0) {
      fraction.set(0)
      timeLabel.set("0:00 / 0:00")
      return
    }
    const current = Math.max(0, Math.min(dur, pos.position_ms + (Date.now() - pos.timestamp_ms) * pos.speed))
    fraction.set(current / dur)
    timeLabel.set(`${fmtTime(current)} / ${fmtTime(dur)}`)
  }, 250)

  renderer.bind({
    id: "spozy.toggle",
    keys: "space",
    fn: () => client.send(playback.get().status === "playing" ? "pause" : "play"),
  })
  renderer.bind({ id: "spozy.next", keys: "n", fn: () => client.send("skip_next") })
  renderer.bind({ id: "spozy.prev", keys: "p", fn: () => client.send("skip_prev") })

  // "/" opens the search overlay.
  renderer.bind({
    id: "spozy.search",
    keys: "/",
    fn: () => {
      if (renderer.input.focused) return
      void openSearch()
    },
  })

  async function openSearch(): Promise<void> {
    const token = await ensureToken()
    if (!token) {
      statusLine.set("search needs Spotify login — run `bun run src/login.ts`")
      return
    }
    statusLine.set("search: type, ↑↓, enter to play, esc to close")
    renderer.overlay.open(() => searchOverlay(renderer))
  }

  // Connect to Soloist, retrying while it is not running. If nothing is
  // listening, spozy starts Soloist itself (using the stored API key).
  let connectedUrl: string | undefined
  let startedAttempt = false
  async function connectLoop(): Promise<void> {
    const endpoint = discoverEndpoint()
    if (!endpoint) {
      if (!startedAttempt) {
        startedAttempt = true
        statusLine.set("starting soloist…")
        const pid = startSoloist()
        if (pid === undefined) {
          statusLine.set("no soloist: set ~/.config/spozy/soloist-key")
          return
        }
      }
      return
    }
    const url = wsUrl(endpoint)
    try {
      await client.connect(url)
      connectedUrl = url
      statusLine.set(`connected to ${url}`)
      client.send("get_state")
    } catch {
      if (!startedAttempt) {
        startedAttempt = true
        statusLine.set("starting soloist…")
        startSoloist()
      } else {
        statusLine.set(`waiting for soloist at ${url}…`)
      }
    }
  }

  await connectLoop()
  setInterval(() => {
    const endpoint = discoverEndpoint()
    if (!endpoint) return
    const url = wsUrl(endpoint)
    if (url === connectedUrl && client.connected) return
    if (client.connected) return
    void connectLoop()
  }, 3000)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})

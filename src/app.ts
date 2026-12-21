/**
 * spozy — a terminal music player for Spotify Soloist.
 *
 * Search (Spotify Web API) → play (Soloist WebSocket).
 * The UI mirrors zaly: a theme-bound footer, vim-friendly keys, and
 * Kitty-graphics cover art when the terminal supports it.
 */
import { createRenderer, effect, signal, memo, type Node, type RenderCtx } from "@zaly/tui"
import { loadTheme } from "@zaly/tui/themes"
import { box } from "@zaly/tui/widgets/box"
import { text } from "@zaly/tui/widgets/text"
import { progress } from "@zaly/tui/widgets/progress"
import { input } from "@zaly/tui/widgets/input"
import { image } from "@zaly/tui/widgets/image"
import { picker, type PickerItem } from "@zaly/tui/widgets/picker"
import { each } from "@zaly/tui/widgets/each"
import { overlay } from "@zaly/tui/widgets/overlay"
import { divider } from "@zaly/tui/widgets/divider"
import { discoverEndpoint, wsUrl, SoloistClient, type SoloistEvent } from "./soloist"
import { startSoloist } from "./start-soloist"
import { search, type SearchResult } from "./search"
import { ensureToken } from "./auth"
import { cacheCover, coverForUri } from "./covers"
import { keymap, loadConfig } from "./keymap"

type Entity = {
  uri?: string
  entity_type?: string
  decorations?: {
    identity?: { name?: string }
    creators?: { entity?: { decorations?: { identity?: { name?: string } } } }[]
    parent?: { entity?: { decorations?: { identity?: { name?: string } } } }
    playback?: { duration_ms?: number }
    visual_identity?: { cover?: { url?: string; size?: string }[] }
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

function trackCover(item?: Entity): string | undefined {
  const covers = item?.decorations?.visual_identity?.cover ?? []
  const ranked = covers.filter((c) => c?.url).sort((a, b) => (a.size === "large" ? -1 : 1))
  return ranked[0]?.url
}

// -- state -----------------------------------------------------------------

const playback = signal<PlaybackState>({})
const nowTitle = signal<string>("Nothing playing")
const nowArtist = signal<string>("")
const nowAlbum = signal<string>("")
const coverPath = signal<string | undefined>(undefined)
const fraction = signal<number>(0)
const durationMs = signal<number>(0)
const timeLabel = signal<string>("0:00 / 0:00")
const statusLine = signal<string>("connecting to soloist…")
const hasCover = signal<boolean>(false)
/** Signal list holding the current cover path (0 or 1 element). */
const coverItems = memo<readonly string[]>(() => (coverPath.get() ? [coverPath.get()!] : []))

const client = new SoloistClient()
let rendererRef: Awaited<ReturnType<typeof createRenderer>> | undefined



let trackSeq = 0

async function updateTrack(state: PlaybackState): Promise<void> {
  const seq = ++trackSeq
  nowTitle.set(trackName(state.item))
  nowArtist.set(trackArtist(state.item))
  nowAlbum.set(trackAlbum(state.item))
  durationMs.set(state.item?.decorations?.playback?.duration_ms ?? 0)

  const uri = state.item?.uri
  let url = trackCover(state.item)
  // Soloist may omit cover URLs (e.g. local/queued items); resolve from the URI.
  if (!url && uri) url = await coverForUri(uri)
  if (seq !== trackSeq) return
  if (!url) {
    coverPath.set(undefined)
    hasCover.set(false)
    return
  }
  // Only ever point the image widget at a local, cached file. Download first,
  // then swap the path so the keyed `each` remounts with the real picture.
  const local = await cacheCover(url)
  if (seq !== trackSeq) return
  if (local) {
    // Inline KGP (Ghostty) keeps the previous picture painted on the cells
    // until something clears it. Delete placed images before swapping so the
    // new cover repaints cleanly.
    rendererRef?.terminal.deleteImages()
    coverPath.set(local)
    hasCover.set(true)
  }
}

function applyEvent(event: SoloistEvent): void {
  switch (event.type) {
    case "auth_state":
      statusLine.set(
        event.logged_in
          ? `${event.device_name ?? "soloist"}${event.is_active ? " · active" : ""}`
          : "not logged in — connect spozy in Spotify",
      )
      break
    case "playback_state": {
      const state = event as unknown as PlaybackState
      playback.set(state)
      void updateTrack(state)
      break
    }
    case "track_changed": {
      const next = { ...playback.get(), item: event.item as Entity | undefined }
      playback.set(next)
      void updateTrack(next)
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
    case "error":
      statusLine.set(`error: ${String(event.message ?? "unknown")}`)
      break
  }
}

// -- search overlay ---------------------------------------------------------

type SearchItem = PickerItem & { result: SearchResult }

const KIND_ICON: Record<string, string> = {
  track: "♪",
  artist: "◉",
  album: "▣",
  playlist: "☰",
}

function searchOverlay(renderer: Awaited<ReturnType<typeof createRenderer>>) {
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
          name: r.name,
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
    placeholder: "Search songs, artists, albums…",
    value: "",
  })
  field.on("mount", () => renderer.input.focus(field))

  effect(() => {
    const value = field.state.value ?? ""
    clearTimeout(debounce)
    debounce = setTimeout(() => void runSearch(value), 180)
  })

  const previewPath = signal<string | undefined>(undefined)
  const previewItems = memo<readonly string[]>(() => (previewPath.get() ? [previewPath.get()!] : []))

  const list = picker<SearchItem>({
    items: items.get,
    input: field,
    maxHeight: 14,
    counter: true,
    render: (item, ctx) => {
      const s = ctx.style
      const kind = item.result?.kind ?? "track"
      const icon = s.muted(KIND_ICON[kind] ?? "•")
      const title = ctx.active ? s.accent.bold(item.name ?? item.text) : s.primary(item.name ?? item.text)
      const desc = s.comment(item.desc ?? "")
      return `${icon} ${title}  ${desc}`
    },
  })

  const panel = overlay(
    {
      x: 0,
      y: 2,
      zIndex: 10,
      horizontalAnchor: "center",
      width: "80%",
      flexDirection: "column",
      border: "rounded",
      borderTitle: " search ",
      borderTitleAlign: "left",
      padding: [0, 1],
    },
    field,
    box(
      { flexDirection: "row", height: 1, columnGap: 1, padding: [0, 0] },
      text(() => (loading.get() ? "searching…" : items.get().length ? `${items.get().length} results` : "type to search"), {
        fg: "comment",
      }),
      text(() => (items.get().length ? " · ↑↓ move · enter play · esc close" : ""), { fg: "comment" }),
    ),
    box(
      { flexDirection: "row", columnGap: 2 },
      box({ flexGrow: 1 }, list),
      each({
        items: previewItems,
        key: (p) => p,
        children: (p) => image({ src: p, width: 12, height: 6, alt: "" }),
      }),
    ),
  )

  list.on("changed", ({ item }) => {
    const url = item?.result?.cover
    if (!url) {
      previewPath.set(undefined)
      return
    }
    previewPath.set(url)
    void cacheCover(url).then((local) => {
      if (local) previewPath.set(local)
    })
  })

  panel.on("close", () => clearTimeout(debounce))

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
  const config = loadConfig()
  const keys = keymap(config)

  const renderer = await createRenderer()
  rendererRef = renderer
  if (config.theme) {
    try {
      renderer.theme = await loadTheme(config.theme)
    } catch {
      /* fall back to the default theme */
    }
  }
  client.on(applyEvent)

  renderer.ui.add(
    () =>
      box(
        { flexDirection: "column", padding: [0, 1], style: "ui", width: "fill" },
        divider(),
        box(
          { flexDirection: "row", columnGap: 2 },
          // Cover art (falls back to nothing when the terminal lacks graphics)
          each({
            items: coverItems,
            key: (p) => p,
            children: (p) => image({ src: p, width: 12, height: 6, alt: "" }),
          }),
          box(
            { flexDirection: "column", flexGrow: 1 },
            text(({ style: s }) => s.bold(nowTitle.get()), { fg: "primary" }),
            text(() => (nowArtist.get() ? nowArtist.get() : ""), { fg: "fg" }),
            text(() => (nowAlbum.get() ? nowAlbum.get() : ""), { fg: "comment" }),
          ),
        ),
        progress({
          value: fraction.get,
          label: () => timeLabel.get(),
          width: "fill",
          complete: "━",
          incomplete: "─",
          color: "accent",
          trackColor: "selection",
        }),
        text(({ style: s }) => {
          const p = playback.get()
          const vol = `${s.comment("vol")} ${p.volume ?? 0}%`
          const shuf = p.options?.shuffle ? s.accent("shuffle on") : s.comment("shuffle off")
          const rep = p.options?.repeat && p.options.repeat !== "off" ? s.accent(`repeat ${p.options.repeat}`) : s.comment("repeat off")
          return `${vol}  ${shuf}  ${rep}  ${s.comment(statusLine.get())}`
        }),
        divider(),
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

  const seek = (delta: number) => {
    const state = playback.get()
    const pos = state.position
    if (!pos || durationMs.get() <= 0) return
    const current = Math.max(0, Math.min(durationMs.get(), pos.position_ms + (Date.now() - pos.timestamp_ms) * pos.speed))
    client.send("seek", { position_ms: Math.round(current + delta) })
  }
  const nudgeVolume = (delta: number) => {
    const v = Math.max(0, Math.min(100, (playback.get().volume ?? 50) + delta))
    client.send("set_volume", { volume: v })
  }
  const cycleRepeat = () => {
    const modes = ["off", "context", "track"]
    const cur = playback.get().options?.repeat ?? "off"
    const next = modes[(modes.indexOf(cur) + 1) % modes.length] ?? "off"
    if (next === "off") {
      client.send("set_repeat_context", { enabled: false })
      client.send("set_repeat_track", { enabled: false })
    } else if (next === "context") {
      client.send("set_repeat_track", { enabled: false })
      client.send("set_repeat_context", { enabled: true })
    } else {
      client.send("set_repeat_context", { enabled: false })
      client.send("set_repeat_track", { enabled: true })
    }
  }

  const bindAll = (name: string, fn: () => void) => {
    for (const key of keys[name] ?? []) {
      renderer.bind({ id: `spozy.${name}.${key}`, keys: key, fn })
    }
  }

  bindAll("search", () => {
    if (renderer.input.focused) return
    void openSearch()
  })
  bindAll("toggle", () => client.send(playback.get().status === "playing" ? "pause" : "play"))
  bindAll("next", () => client.send("skip_next"))
  bindAll("prev", () => client.send("skip_prev"))
  bindAll("seekForward", () => seek(5000))
  bindAll("seekBackward", () => seek(-5000))
  bindAll("volumeUp", () => nudgeVolume(5))
  bindAll("volumeDown", () => nudgeVolume(-5))
  bindAll("shuffle", () => {
    const on = !playback.get().options?.shuffle
    client.send("set_shuffle", { enabled: on })
  })
  bindAll("repeat", cycleRepeat)
  bindAll("quit", () => renderer.stop())

  async function openSearch(): Promise<void> {
    const token = await ensureToken()
    if (!token) {
      statusLine.set("search needs Spotify login — run `bun run login`")
      return
    }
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
        startSoloist()
      }
      return
    }
    const url = wsUrl(endpoint)
    try {
      await client.connect(url)
      connectedUrl = url
      statusLine.set(`connected · ${url}`)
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
    if (client.connected) return
    if (url === connectedUrl) return
    void connectLoop()
  }, 3000)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})

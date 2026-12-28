/** The node tree: panes, player and zen mode, sized from the layout. */
import { effect, memo, signal, untrack, type Accessor, type Node } from "@zaly/tui"
import { box, type Box } from "@zaly/tui/widgets/box"
import { each } from "@zaly/tui/widgets/each"
import { image } from "@zaly/tui/widgets/image"
import { text } from "@zaly/tui/widgets/text"
import type { Motion, SettingsStore } from "../contracts"
import { BORDERS, innerSize } from "./chrome"
import type { Renderer } from "./context"
import { icons } from "./icons"
import { computeLayout, type Layout } from "./layout"
import type { Model } from "./model"
import type { NowPlaying } from "./nowplaying"
import { artistHeader, drawPanes, PHOTO } from "./panes"
import { barCells, barLines, type BarContext } from "./playerbar"
import { createPreview } from "./preview"
import { shimmer } from "./shimmer"
import { centre, pad } from "./text"

export type ScreenOptions = {
  renderer: Renderer
  settings: SettingsStore
  model: Model
  now: NowPlaying
  spinner: Accessor<string>
  /** Time in ms that moves while a cover loads, or undefined to keep still. */
  shimmerAt: Accessor<number | undefined>
  /** The first key bound to an action, for hints. */
  keyFor: (action: string) => string | undefined
  cacheCover: (url: string) => Promise<string | undefined>
  motion: Motion
  mini: boolean
}

const ZEN_WIDTH = 60
const GAP = 2

export function createScreen(opts: ScreenOptions) {
  const { renderer, settings, model, now, mini } = opts
  const measure = () => ({ cols: renderer.terminal.cols, rows: renderer.terminal.rows })
  const size = signal(measure())
  const offResize = renderer.terminal.onResize(() => size.set(measure()))
  const layout = memo<Layout>(() =>
    computeLayout({ ...size.get(), settings: settings.current(), focus: model.pane.get(), zoom: model.zoom.get(), mini }),
  )
  let cells = 0
  const disposers: (() => void)[] = [offResize]
  // Home shows a playlists section only when the Library pane is not on screen.
  disposers.push(
    effect(() => {
      const shown = layout().panes.some((pane) => pane.name === "library")
      untrack(() => model.setLibraryVisible(shown))
    }),
  )

  const barContext = (style: BarContext["style"]): BarContext => ({
    player: model.player,
    settings: settings.current(),
    style,
    icons: icons(settings.current()),
    spinner: opts.spinner(),
  })

  /** Text rows of the player, redrawn when the position visibly moves. */
  function progressLines(style: BarContext["style"], room: number, lines: number): string[] {
    now.tick()
    cells = barCells(room, model.player.state.track()?.durationMs)
    return barLines(barContext(style), room, lines)
  }

  /** The cover, or a quiet note where it would be. */
  function cover(artSize: Accessor<{ width: number; height: number }>): Node {
    const key = memo(() => {
      const { width, height } = artSize()
      return width ? JSON.stringify([now.coverLoading() ? "" : (now.cover() ?? ""), width, height]) : ""
    })
    return each({
      items: memo(() => (key() ? [key()] : [])),
      children: (item: string) => {
        const [path, width, height] = JSON.parse(item) as [string, number, number]
        if (path) return box({ width }, image(path, { width, height, alt: centre("♪", width) }))
        return box(
          { width },
          text(
            ({ style }) => {
              const at = now.coverLoading() ? opts.shimmerAt() : undefined
              const moving = at === undefined ? undefined : shimmer(style, renderer.theme, width, height, at)
              if (moving) return moving
              return Array.from({ length: height }, (_, i) =>
                style.muted(pad(i === Math.floor((height - 1) / 2) ? centre("♪", width) : "", width)),
              ).join("\n")
            },
            { wrap: "none" },
          ),
        )
      },
    })
  }

  function player(): Box {
    const art = memo(() => ({ width: layout().bar.artWidth, height: layout().bar.artHeight }))
    const room = () => {
      const { cols, bar } = layout()
      const chrome = BORDERS[settings.current().look.border] ? 4 : 2
      return Math.max(0, cols - chrome - (bar.artWidth ? bar.artWidth + GAP : 0))
    }
    const info = box(
      { width: 0 },
      text(({ style }) => progressLines(style, room(), layout().bar.lines).join("\n"), { wrap: "none" }),
    )
    const picture = box({ width: 0, visible: memo(() => art().width > 0) }, cover(art))
    const node = box({ borderTitleStyle: "muted" }, box({ flexDirection: "row" }, picture, info))
    disposers.push(
      effect(() => {
        const { bar } = layout()
        const current = settings.current()
        const chars = BORDERS[current.look.border]
        const columns = room()
        untrack(() => {
          info.state.width = columns
          picture.state.width = bar.artWidth + GAP
          node.state.border = chars
          node.state.height = bar.height
          node.state.padding = chars ? [0, 1] : current.layout.player === "top" ? [0, 1, 1, 1] : [1, 1, 0, 1]
        })
      }),
    )
    return node
  }

  function panes(): Node {
    return text(
      ({ style }) => {
        model.rev.get()
        const current = settings.current()
        const shape = layout()
        return drawPanes(
          {
            model,
            settings: current,
            style,
            icons: icons(current),
            spinner: opts.spinner(),
            keyFor: opts.keyFor,
            lyrics: now.lyrics(),
            lyricLine: now.lyricLine(),
            lyricsState: now.lyricsState(),
            focused: current.layout.panes.includes(model.pane.get()) ? model.pane.get() : "main",
          },
          shape,
        ).join("\n")
      },
      { wrap: "none", visible: memo(() => !model.zen.get() && layout().panes.length > 0) },
    )
  }

  /** Fills the height the panes would take when the terminal only fits the player. */
  function filler(): Node {
    return text(() => Array<string>(layout().bodyHeight).fill(" ").join("\n"), {
      wrap: "none",
      visible: memo(() => !model.zen.get() && layout().panes.length === 0 && layout().bodyHeight > 0),
    })
  }

  function zen(): Node {
    const art = memo(() => {
      const { cols, rows } = size.get()
      const height = Math.max(0, Math.min(rows - 9, Math.floor((cols - 4) / 2), 20))
      const off = settings.current().look.artSize === "off" || height < 3
      return off ? { width: 0, height: 0 } : { width: height * 2, height }
    })
    const column = () => Math.min(ZEN_WIDTH, size.get().cols - 4)
    const margin = (width: number) => Math.max(0, Math.floor((size.get().cols - width) / 2))
    const top = () => Math.max(0, Math.floor((size.get().rows - art().height - 6) / 2))
    const picture = box({ visible: memo(() => art().width > 0) }, cover(art))
    const info = box(
      {},
      text(
        ({ style }) =>
          [
            "",
            ...progressLines(style, column(), 4).map((line) => centre(line, column())),
            ...Array<string>(size.get().rows).fill(""),
          ].join("\n"),
        { wrap: "none" },
      ),
    )
    const node = box(
      { visible: memo(() => model.zen.get() && !mini) },
      text(() => Array<string>(top()).fill(" ").join("\n"), { wrap: "none", visible: memo(() => top() > 0) }),
      picture,
      info,
    )
    disposers.push(
      effect(() => {
        const left = margin(art().width)
        const textLeft = margin(column())
        const rows = size.get().rows
        const used = top() + art().height
        untrack(() => {
          picture.state.padding = [0, 0, 0, left]
          // Keep the text in place while the picture loads or cannot be shown.
          picture.state.height = art().height
          info.state.padding = [0, 0, 0, textLeft]
          info.state.height = Math.max(0, rows - used)
        })
      }),
    )
    return node
  }

  type Spot = { x: number; y: number; width: number; height: number; url?: string }

  /** A picture in a layer of its own, since one cannot share a row with text to its left. */
  function pictureLayer(where: () => Spot | undefined): Box {
    const place = memo(() => {
      model.rev.get()
      return model.zen.get() ? "" : JSON.stringify(where() ?? "")
    })
    const spot = () => (place().length > 2 ? (JSON.parse(place()) as Spot) : undefined)
    const picture = createPreview(
      { renderer, settings, motion: opts.motion },
      { size: () => spot() ?? { width: 1, height: 1 }, load: opts.cacheCover, alt: "♪" },
    )
    const node = box({}, picture.node)
    node.state.set({ x: 1, y: 1, zIndex: -50, visible: false } as object)
    disposers.push(
      effect(() => {
        const at = spot()
        untrack(() => {
          picture.setRoom(!!at)
          picture.show(at?.url)
          // Without a width of its own the layer would blank the rest of each row.
          if (at) node.state.set({ x: at.x, y: at.y, width: at.width } as object)
        })
      }),
      effect(() => {
        node.state.visible = !!spot() && picture.shown()
      }),
      () => picture.stop(),
    )
    return node
  }

  /** Top left cell inside a pane's frame. */
  function corner(name: "main" | "queue") {
    const { panes, bodyHeight, bar } = layout()
    const at = panes.findIndex((p) => p.name === name)
    if (at < 0) return undefined
    const current = settings.current()
    const inner = innerSize(panes[at]!.width, bodyHeight, current)
    const border = BORDERS[current.look.border] ? 1 : 0
    return {
      x: panes.slice(0, at).reduce((sum, p) => sum + p.width, 1) + border + inner.padding,
      y: (current.layout.player === "top" ? bar.height : 0) + 2 + inner.padding,
      inner,
    }
  }

  const pictures = (): Box[] => [
    // The artist's photo in the page header.
    pictureLayer(() => {
      const page = model.page()
      const at = page.view.type === "artist" ? corner("main") : undefined
      if (!at || !artistHeader(at.inner, settings.current()).photo) return undefined
      return { x: at.x, y: at.y, ...PHOTO, url: page.media?.coverUrl }
    }),
    // The cover of the highlighted row. A heading on Home shows a glimpse instead.
    pictureLayer(() => {
      const { details } = layout()
      const at = details?.artHeight ? corner("queue") : undefined
      if (!at || !details || model.glimpse()) return undefined
      const { artWidth: width, artHeight: height } = details
      return { x: at.x + Math.floor((at.inner.width - width) / 2), y: at.y, width, height, url: model.hovered()?.coverUrl }
    }),
  ]

  function build(): Box {
    const bar = player()
    if (mini) return box({ flexDirection: "column" }, bar)
    const body = panes()
    const empty = filler()
    const quiet = zen()
    const root = box({ flexDirection: "column" })
    const top = memo(() => settings.current().layout.player === "top")
    disposers.push(
      effect(() => {
        const first = top()
        untrack(() => root.splice(0, root.children.length, ...(first ? [bar, empty, body, quiet] : [body, empty, bar, quiet])))
      }),
    )
    disposers.push(
      effect(() => {
        const hidden = model.zen.get()
        untrack(() => (bar.state.visible = !hidden))
      }),
    )
    return root
  }

  return {
    build,
    pictures,
    layout,
    cells: () => cells,
    stop() {
      for (const dispose of disposers.splice(0)) dispose()
    },
  }
}

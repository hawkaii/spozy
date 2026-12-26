/** One picture that changes now and then, with a shimmer while it loads. */
import { memo, signal, type Node } from "@zaly/tui"
import { box } from "@zaly/tui/widgets/box"
import { each } from "@zaly/tui/widgets/each"
import { image } from "@zaly/tui/widgets/image"
import { text } from "@zaly/tui/widgets/text"
import type { AppContext } from "./context"
import { shimmer } from "./shimmer"
import { centre } from "./text"

/** Rest this long on a result before its cover is fetched, so passing by costs nothing. */
const REST_MS = 120

export type Preview = {
  node: Node
  /** False when there is nothing to show, not even a shimmer. */
  shown(): boolean
  /** Told whether the popup has space, so nothing animates unseen. */
  setRoom(room: boolean): void
  show(url: string | undefined): void
  stop(): void
}

export function createPreview(
  ctx: Pick<AppContext, "renderer" | "settings" | "motion">,
  opts: { size(): { width: number; height: number }; load(url: string): Promise<string | undefined>; alt?: string },
): Preview {
  /** "" while loading, a path when ready, undefined for nothing. */
  const [path, setPath] = signal<string | undefined>(undefined)
  const [at, setAt] = signal(0)
  const [room, setRoom] = signal(false)
  let wanted: string | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  const moving = memo(() => path() === "" && room() && ctx.settings.current().motion.level !== "off")
  const stopTicker = ctx.motion.ticker(moving, (ms) => void setAt(ms))

  const node = box(
    {},
    each({
      items: memo(() => (path() === undefined ? [] : [JSON.stringify([path(), opts.size().width, opts.size().height])])),
      key: (item) => item,
      children: (item) => {
        const [src, width, height] = JSON.parse(item) as [string, number, number]
        return src
          ? image({ src, width, height, alt: opts.alt ? centre(opts.alt, width) : " " })
          : text(
              ({ style }) =>
                (moving() && shimmer(style, ctx.renderer.theme, width, height, at())) ||
                Array<string>(height).fill(" ".repeat(width)).join("\n"),
              { wrap: "none" },
            )
      },
    }),
  )

  return {
    node,
    shown: () => path() !== undefined,
    setRoom: (next) => void setRoom(next),
    show(url) {
      if (url === wanted) return
      wanted = url
      clearTimeout(timer)
      setPath(url ? "" : undefined)
      if (!url) return
      timer = setTimeout(() => {
        void opts
          .load(url)
          .catch(() => undefined)
          // A slow cover of an earlier result must not win.
          .then((file) => void (wanted === url && setPath(file || undefined)))
      }, REST_MS)
    },
    stop() {
      wanted = undefined
      clearTimeout(timer)
      stopTicker()
    },
  }
}

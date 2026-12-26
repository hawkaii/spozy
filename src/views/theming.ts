/** Apply settings and cover art to the renderer's theme, fading accents between songs. */
import { effect, memo, untrack, type Accessor, type Theme } from "@zaly/tui"
import type { Motion, Settings, SettingsStore } from "../contracts"
import { isHex } from "../config/colour"
import { resolveTheme, type ResolvedTheme } from "../config/theme"
import type { Env } from "../config/paths"
import type { Renderer } from "./context"

const FADED = ["primary", "accent", "bg"] as const

const usesCover = (s: Settings) => s.theme === "album-art" || s.background === "album-art"

export type ThemingOptions = {
  renderer: Renderer
  settings: SettingsStore
  motion: Motion
  cover: Accessor<string | undefined>
  onIssue: (message: string) => void
  env?: Env
}

export function createTheming(opts: ThemingOptions) {
  const { renderer, settings, motion } = opts
  let run = 0
  let shown = ""
  let base: Theme = renderer.theme
  let queued = false
  let fading: { slot: (typeof FADED)[number]; colour: ReturnType<Motion["colour"]> }[] = []
  let unwatch: (() => void) | undefined

  /** All colours move on one frame, so assign the theme once. */
  function paint(): void {
    if (queued) return
    queued = true
    queueMicrotask(() => {
      queued = false
      const next: Record<string, unknown> = { ...base }
      for (const fade of fading) next[fade.slot] = fade.colour.value()
      renderer.theme = next as Theme
    })
  }

  function halt(): void {
    unwatch?.()
    unwatch = undefined
    for (const fade of fading) fade.colour.stop()
    fading = []
  }

  function apply(resolved: ResolvedTheme, name: string): void {
    const previous = renderer.theme
    // A different theme switches at once: mixing old and new would be unreadable.
    const fade = name === shown
    shown = name
    base = resolved.theme
    renderer.transparent = resolved.transparent
    halt()
    for (const slot of fade ? FADED : []) {
      const from = previous[slot]
      const to = base[slot]
      if (typeof from !== "string" || typeof to !== "string" || !isHex(from) || !isHex(to) || from === to) continue
      const colour = motion.colour(from, { durationMs: 400 })
      colour.to(to)
      fading.push({ slot, colour })
    }
    if (fading.length) {
      unwatch = effect(() => {
        for (const entry of fading) entry.colour.value()
        untrack(paint)
      })
    }
    paint()
  }

  const key = memo(() => {
    const s = settings.current()
    return JSON.stringify([s.theme, s.background, usesCover(s) ? opts.cover() : undefined])
  })

  const stopResolve = effect(() => {
    const [name, background, coverPath] = JSON.parse(key()) as [string, Settings["background"], string | null]
    untrack(() => {
      const mine = ++run
      void resolveTheme({ theme: name, background }, { coverPath: coverPath ?? undefined, env: opts.env }).then((resolved) => {
        if (mine !== run) return
        for (const issue of resolved.issues) if (issue.path !== "cover") opts.onIssue(issue.message)
        apply(resolved, `${name} ${background}`)
      })
    })
  })

  return {
    stop() {
      run++
      stopResolve()
      halt()
    },
  }
}

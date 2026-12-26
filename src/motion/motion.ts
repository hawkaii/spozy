/** Animation over animejs, driven by our own unref'd timer. */
import { effect, signal, type Accessor } from "@zaly/tui"
import { animate, engine, type JSAnimation } from "animejs"
import { formatHex, interpolate, parse } from "culori"
import { motionLevelChosen } from "../config/settings.ts"
import type { Env } from "../config/paths.ts"
import type { Motion, Settings } from "../contracts.ts"

// animejs's own loop uses ref'd timers, which would hold the process open.
engine.useDefaultMainLoop = false

const FRAME_MS = 16
const TICK_MS = 33

const running = new Set<object>()
let loop: ReturnType<typeof setInterval> | undefined

function release(key: object) {
  running.delete(key)
  if (running.size || !loop) return
  clearInterval(loop)
  loop = undefined
}

/** True while the animation timer exists. */
export const motionBusy = () => loop !== undefined

let ticking = false

function frame() {
  ticking = true
  try {
    engine.update()
  } finally {
    ticking = false
  }
}

/** One 0..1 progress run at a time. Returns a canceller. */
function tween(durationMs: number, ease: string, step: (t: number) => void, done: () => void): () => void {
  const proxy = { t: 0 }
  // The engine clock is stale after an idle spell; refresh it so we start at 0.
  // Not from inside a frame: a subscriber may retarget while the engine ticks.
  if (!running.size && !ticking) engine.update()
  running.add(proxy)
  let dead = false
  const animation: JSAnimation = animate(proxy, {
    t: 1,
    duration: durationMs,
    ease: ease as "linear",
    onUpdate: () => {
      if (!dead) step(proxy.t)
    },
    onComplete: () => {
      if (dead) return
      done()
      release(proxy)
    },
  })
  if (!loop) {
    loop = setInterval(frame, FRAME_MS)
    loop.unref()
  }
  return () => {
    dead = true
    animation.cancel()
    release(proxy)
  }
}

export function createMotion(settings: () => Settings, opts: { env?: Env } = {}): Motion {
  const env = opts.env ?? process.env

  function level() {
    const current = settings()
    const { level } = current.motion
    return level === "full" && env.SSH_CONNECTION && !motionLevelChosen(current) ? "reduced" : level
  }

  function plan(baseMs: number) {
    const mode = level()
    if (mode === "off") return { ms: 0, ease: "linear" }
    const ms = baseMs / settings().motion.speed
    return mode === "reduced" ? { ms: ms / 2, ease: "linear" } : { ms, ease: "outCubic" }
  }

  /** Shared retargeting: every new run starts from the current value. */
  function animated<T>(initial: T, baseMs: number, between: (from: T, to: T) => ((t: number) => T) | undefined) {
    const [value, set] = signal<T>(initial)
    let now = initial
    let goal = initial
    let cancel: (() => void) | undefined
    const put = (v: T) => {
      now = v
      set(() => v)
    }
    const stop = () => {
      cancel?.()
      cancel = undefined
      goal = now
    }
    const to = (target: T) => {
      if (cancel && target === goal) return
      stop()
      goal = target
      const { ms, ease } = plan(baseMs)
      const mix = ms > 0 && target !== now ? between(now, target) : undefined
      if (!mix) return put(target)
      const done = () => {
        cancel = undefined
        put(target)
      }
      cancel = tween(ms, ease, (t) => put(mix(t)), done)
    }
    return { value: value as Accessor<T>, to, stop }
  }

  return {
    spring: (initial, o = {}) =>
      animated<number>(initial, o.durationMs ?? 220, (from, to) => (t) => from + (to - from) * t),

    colour: (initial, o = {}) =>
      animated<string>(initial, o.durationMs ?? 300, (from, to) => {
        if (!parse(from) || !parse(to)) return
        const mix = interpolate([from, to], "oklab")
        return (t) => formatHex(mix(t))
      }),

    ticker(active, fn) {
      let timer: ReturnType<typeof setInterval> | undefined
      const stop = () => {
        clearInterval(timer)
        timer = undefined
      }
      const dispose = effect(() => {
        if (!active()) return stop()
        if (timer) return
        timer = setInterval(() => fn(Date.now()), TICK_MS)
        timer.unref()
      })
      return () => {
        dispose()
        stop()
      }
    },
  }
}

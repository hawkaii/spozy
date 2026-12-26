import { expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { effect, signal } from "@zaly/tui"
import { createSettings, defaultSettings } from "../../src/config/settings.ts"
import type { Settings } from "../../src/contracts.ts"
import { createMotion, motionBusy } from "../../src/motion/motion.ts"

const settings = (level: Settings["motion"]["level"] = "full", speed = 1): Settings => ({
  ...defaultSettings,
  motion: { level, speed },
})
const motion = (s = settings(), env: Record<string, string> = {}) => createMotion(() => s, { env })

test("animates, lands exactly on the target and then stops ticking", async () => {
  const s = motion().spring(0, { durationMs: 120 })
  expect(motionBusy()).toBe(false)
  s.to(100)
  expect(s.value()).toBe(0)
  await Bun.sleep(50)
  expect(s.value()).toBeGreaterThan(0)
  expect(s.value()).toBeLessThan(100)
  await Bun.sleep(150)
  expect(s.value()).toBe(100)
  expect(motionBusy()).toBe(false)
})

test("starts from the beginning after an idle spell", async () => {
  const s = motion().spring(0, { durationMs: 200 })
  await Bun.sleep(300)
  s.to(100)
  await Bun.sleep(40)
  expect(s.value()).toBeLessThan(90)
  s.stop()
})

test("retargets from the current value, and stop holds it", async () => {
  const s = motion().spring(0, { durationMs: 200 })
  s.to(100)
  await Bun.sleep(60)
  const mid = s.value()
  s.to(0)
  expect(s.value()).toBe(mid)
  await Bun.sleep(30)
  expect(s.value()).toBeLessThan(mid)
  expect(s.value()).toBeGreaterThan(0)
  s.stop()
  const held = s.value()
  await Bun.sleep(40)
  expect(s.value()).toBe(held)
  expect(motionBusy()).toBe(false)
})

test("a subscriber may retarget from inside a frame", async () => {
  const s = motion().spring(0, { durationMs: 100 })
  let turned = false
  const dispose = effect(() => {
    if (s.value() < 30 || turned) return
    turned = true
    s.to(-10)
  })
  s.to(100)
  await Bun.sleep(350)
  expect(turned).toBe(true)
  expect(s.value()).toBe(-10)
  expect(motionBusy()).toBe(false)
  dispose()
})

test("off jumps", () => {
  const s = motion(settings("off")).spring(0)
  s.to(5)
  expect(s.value()).toBe(5)
  expect(motionBusy()).toBe(false)
})

test("reduced and speed shorten", async () => {
  const reduced = motion(settings("reduced")).spring(0, { durationMs: 200 })
  const fast = motion(settings("full", 4)).spring(0, { durationMs: 200 })
  reduced.to(1)
  fast.to(1)
  await Bun.sleep(160)
  expect([reduced.value(), fast.value()]).toEqual([1, 1])
})

test("SSH reduces motion unless a level was chosen", async () => {
  const env = { SSH_CONNECTION: "x" }
  const root = mkdtempSync(join(tmpdir(), "spozy-motion-"))
  mkdirSync(join(root, "spozy"))
  writeFileSync(join(root, "spozy", "config.json"), `{"motion":{"level":"full"}}`)
  const chosen = createSettings({ env: { XDG_CONFIG_HOME: root } }).current
  const a = createMotion(chosen, { env }).spring(0, { durationMs: 400 })
  const b = motion(settings(), env).spring(0, { durationMs: 400 })
  a.to(1)
  b.to(1)
  await Bun.sleep(280)
  expect(b.value()).toBe(1)
  expect(a.value()).toBeLessThan(1)
  a.stop()
  rmSync(root, { recursive: true, force: true })
})

test("fades colours", async () => {
  const c = motion().colour("#000000", { durationMs: 120 })
  c.to("#ffffff")
  await Bun.sleep(50)
  expect(c.value()).toMatch(/^#[0-9a-f]{6}$/)
  expect(["#000000", "#ffffff"]).not.toContain(c.value())
  await Bun.sleep(150)
  expect(c.value()).toBe("#ffffff")
  c.to("not a colour")
  expect(c.value()).toBe("not a colour")
})

test("ticker runs only while active", async () => {
  const [active, setActive] = signal(false)
  let ticks = 0
  const dispose = motion().ticker(active, () => ticks++)
  await Bun.sleep(80)
  expect(ticks).toBe(0)
  setActive(true)
  await Bun.sleep(200)
  expect(ticks).toBeGreaterThanOrEqual(3)
  setActive(false)
  const seen = ticks
  await Bun.sleep(80)
  expect(ticks).toBe(seen)
  setActive(true)
  dispose()
  await Bun.sleep(80)
  expect(ticks).toBe(seen)
})

test("an animation and a ticker do not keep the process alive", async () => {
  const code = `
    import { createMotion } from ${JSON.stringify(join(import.meta.dir, "../../src/motion/motion.ts"))}
    import { defaultSettings } from ${JSON.stringify(join(import.meta.dir, "../../src/config/settings.ts"))}
    import { effect, signal } from "@zaly/tui"
    const m = createMotion(() => defaultSettings, { env: {} })
    m.spring(0, { durationMs: 60000 }).to(1)
    m.ticker(signal(true)[0], () => {})
  `
  const child = Bun.spawn([process.execPath, "-e", code], { cwd: join(import.meta.dir, "../.."), stderr: "pipe" })
  const timer = setTimeout(() => child.kill(), 5000)
  expect(await child.exited).toBe(0)
  clearTimeout(timer)
})

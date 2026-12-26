/** The cover's place while songs change. */
import { expect, test } from "bun:test"
import { glow } from "../../src/views/shimmer"
import { mount, track } from "./helpers"

const entry = (n: number) => ({ uid: `u${n}`, source: "context" as const, media: track(n, { coverUrl: `cover${n}` }) })

test("the glow moves smoothly and loops without a jump", () => {
  let last = glow(5, 2, 12, 6, 0)
  for (let ms = 33; ms < 4200; ms += 33) {
    const now = glow(5, 2, 12, 6, ms)
    expect(now).toBeGreaterThanOrEqual(0)
    expect(now).toBeLessThanOrEqual(1)
    expect(Math.abs(now - last)).toBeLessThan(0.25)
    last = now
  }
  for (const [x, y] of [[0, 0], [11, 5]] as const) expect(glow(x, y, 12, 6, 0)).toBeLessThan(0.01)
})

test("a new song shimmers until its cover is ready, but pausing or the same album does not", async () => {
  const waiting = new Map<string, (path?: string) => void>()
  const asked: string[] = []
  const m = await mount({
    settings: { motion: { level: "full" } },
    deps: { cacheCover: (url) => (asked.push(url!), new Promise((resolve) => waiting.set(url!, resolve))) },
  })
  /** Frames painted in a while: none means nothing moves. */
  const moving = async () => {
    await m.settle(150)
    const before = m.writes()
    await m.settle(200)
    return m.writes() > before
  }
  m.player.s.track.set(track(1, { coverUrl: "one" }))
  expect(await moving()).toBe(true)
  waiting.get("one")!("/tmp/one.png")
  await m.settle(400)
  expect(await moving()).toBe(false)

  m.player.s.track.set(track(1, { coverUrl: "one" }))
  expect(await moving()).toBe(false)
  m.player.s.track.set(track(2, { coverUrl: "one" }))
  expect(await moving()).toBe(false)
  expect(asked).toEqual(["one"])

  m.player.s.track.set(track(3, { coverUrl: "three" }))
  expect(await moving()).toBe(true)
  waiting.get("three")!(undefined)
  await m.settle(400)
  expect(await moving()).toBe(false)
  m.stop()
})

test("covers of the next and previous songs load ahead", async () => {
  const asked: string[] = []
  const m = await mount({ deps: { cacheCover: async (url) => (asked.push(url!), undefined) } })
  m.player.s.track.set(track(1, { coverUrl: "cover1" }))
  m.player.s.upcoming.set([entry(2), entry(3)])
  m.player.s.previous.set([entry(9)])
  await m.settle(100)
  expect(asked[0]).toBe("cover1")
  expect(asked).toContain("cover2")
  expect(asked).toContain("cover9")
  expect(asked).not.toContain("cover3")
  m.stop()
})

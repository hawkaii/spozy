import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdirSync, readdirSync, utimesSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { cacheCover, coversDir } from "../../src/covers"
import { tempXdg } from "./helpers"

let xdg: ReturnType<typeof tempXdg>
beforeEach(() => {
  xdg = tempXdg()
})
afterEach(() => xdg.restore())

const image = (size: number) => async () => new Response(new Uint8Array(size))

test("downloads once and leaves no temp file", async () => {
  let requests = 0
  const fetch = async () => (requests++, new Response("img"))
  const path = await cacheCover("https://i.scdn.co/image/abc", { fetch })
  expect(path).toBe(join(coversDir(), "abc.jpg"))
  expect(await cacheCover("https://i.scdn.co/image/abc", { fetch })).toBe(path!)
  expect(requests).toBe(1)
  expect(readdirSync(coversDir())).toEqual(["abc.jpg"])
})

test("a failed, empty or slow download leaves nothing behind", async () => {
  const url = "https://i.scdn.co/image/x"
  expect(await cacheCover(url, { fetch: async () => new Response("no", { status: 500 }) })).toBeUndefined()
  expect(await cacheCover(url, { fetch: image(0) })).toBeUndefined()
  const hang = (_: string, init?: RequestInit) =>
    new Promise<Response>((_, reject) => init!.signal!.addEventListener("abort", () => reject(new Error("timeout"))))
  expect(await cacheCover(url, { fetch: hang, timeoutMs: 20 })).toBeUndefined()
  expect(await cacheCover(url, { fetch: image(3) })).toBeDefined()
})

test("removes the oldest covers beyond the size cap, and nothing outside", async () => {
  mkdirSync(coversDir(), { recursive: true })
  const outside = join(coversDir(), "..", "other")
  writeFileSync(outside, new Uint8Array(500))
  for (const [name, age] of [["old.jpg", 200], ["newer.jpg", 100]] as const) {
    writeFileSync(join(coversDir(), name), new Uint8Array(40))
    const when = Date.now() / 1000 - age
    utimesSync(join(coversDir(), name), when, when)
  }
  await cacheCover("https://i.scdn.co/image/fresh", { fetch: image(40), maxCacheBytes: 100 })
  expect(readdirSync(coversDir()).sort()).toEqual(["fresh.jpg", "newer.jpg"])
  expect(readdirSync(join(coversDir(), ".."))).toContain("other")
})

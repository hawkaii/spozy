import { afterEach, beforeEach, expect, test } from "bun:test"
import { getLyrics, parseLrc } from "../../src/api/lyrics"
import type { Media } from "../../src/contracts"
import { fakeFetch, json, tempXdg } from "./helpers"

let xdg: ReturnType<typeof tempXdg>
beforeEach(() => {
  xdg = tempXdg()
})
afterEach(() => xdg.restore())

const song: Media = { kind: "track", uri: "spotify:track:t", name: "Song", subtitle: "A, B", album: "Al", durationMs: 200_400 }
const found = { duration: 200, syncedLyrics: "[00:01.00] hi", plainLyrics: "hi" }

test("parses repeated stamps, offset, empty lines and fraction widths", () => {
  const lrc = "[ar:x]\n[offset:+500]\n[00:10.5][01:00.05] chorus\n[00:20.123]\n[00:00.00] <00:00.10>first\nuntimed"
  expect(parseLrc(lrc)).toEqual([
    { atMs: 0, text: "first" },
    { atMs: 10_000, text: "chorus" },
    { atMs: 19_623, text: "" },
    { atMs: 59_550, text: "chorus" },
  ])
  expect(parseLrc("")).toEqual([])
})

test("sends only the signature with a plain user agent, then serves from disk", async () => {
  const { fetch, calls } = fakeFetch(() => json(found))
  const lyrics = await getLyrics(song, undefined, { fetch })
  expect(lyrics).toEqual({ synced: [{ atMs: 1000, text: "hi" }], plain: "hi" })
  expect(Object.fromEntries(calls[0]!.url.searchParams)).toEqual({ track_name: "Song", artist_name: "A, B", album_name: "Al", duration: "200" })
  expect(calls[0]!.headers).toEqual({ "User-Agent": "spozy" })
  expect(await getLyrics(song, undefined, { fetch })).toEqual(lyrics!)
  expect(calls).toHaveLength(1)
})

test("falls back to the first artist, then to a search of matching length", async () => {
  const { fetch, calls } = fakeFetch((call) =>
    call.url.pathname === "/api/get" ? json({}, 404) : json([{ ...found, duration: 300 }, found]),
  )
  expect((await getLyrics(song, undefined, { fetch }))?.plain).toBe("hi")
  expect(calls.map((c) => [c.url.pathname, c.url.searchParams.get("artist_name")])).toEqual([
    ["/api/get", "A, B"],
    ["/api/get", "A"],
    ["/api/search", "A"],
  ])
})

test("remembers a miss for a limited time", async () => {
  const { fetch, calls } = fakeFetch((call) => (call.url.pathname === "/api/get" ? json({}, 404) : json([])))
  let time = 1000
  const opts = { fetch, now: () => time }
  expect(await getLyrics(song, undefined, opts)).toBeUndefined()
  await getLyrics(song, undefined, opts)
  expect(calls).toHaveLength(3)
  time += 25 * 3600_000
  await getLyrics(song, undefined, opts)
  expect(calls).toHaveLength(6)
})

test("does not cache failures and never throws", async () => {
  const { fetch, calls } = fakeFetch(() => json({}, 503))
  expect(await getLyrics(song, undefined, { fetch })).toBeUndefined()
  await getLyrics(song, undefined, { fetch })
  expect(calls).toHaveLength(2)
  expect(await getLyrics({ ...song, kind: "album" }, undefined, { fetch })).toBeUndefined()
  expect(await getLyrics(song, AbortSignal.abort(), { fetch })).toBeUndefined()
  expect(calls).toHaveLength(2)
})

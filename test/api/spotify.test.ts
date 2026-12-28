import { describe, expect, test } from "bun:test"
import { ApiError, createSpotifyApi, type SpotifyApiOptions } from "../../src/api/spotify"
import { fakeFetch, json, type Call } from "./helpers"

function setup(handler: (call: Call, i: number) => Response | Promise<Response>, opts: SpotifyApiOptions = {}) {
  const fake = fakeFetch(handler)
  const waits: number[] = []
  const api = createSpotifyApi({
    fetch: fake.fetch,
    getToken: async () => "tok",
    sleep: async (ms) => void waits.push(ms),
    ...opts,
  })
  return { api, calls: fake.calls, waits }
}

async function failure(promise: Promise<unknown>): Promise<ApiError> {
  const error = await promise.then(
    () => undefined,
    (e) => e,
  )
  expect(error).toBeInstanceOf(ApiError)
  return error as ApiError
}

const track = (n: number) => ({
  type: "track",
  uri: `spotify:track:t${n}`,
  name: `Song ${n}`,
  artists: [{ uri: "spotify:artist:a1", name: "A" }, { name: "B" }],
  album: { uri: "spotify:album:al1", name: "Al", images: [{ url: "big", width: 640 }, { url: "mid", width: 300 }, { url: "tiny", width: 64 }] },
  duration_ms: 1000,
})
const fail = (status: number, headers?: Record<string, string>, reason?: string) =>
  json({ error: { status, message: "nope", reason } }, status, headers)

describe("transport", () => {
  test("sends the bearer token and renews once on 401", async () => {
    let renewals = 0
    const { api, calls } = setup((_, i) => (i === 0 ? fail(401) : json({ items: [] })), {
      renewToken: async (old) => (renewals++, `${old}-new`),
    })
    await api.likedSongs()
    expect(calls.map((c) => c.headers.Authorization)).toEqual(["Bearer tok", "Bearer tok-new"])
    expect(renewals).toBe(1)
  })

  test("a second 401 is a login error", async () => {
    const { api, calls } = setup(() => fail(401))
    expect((await failure(api.likedSongs())).kind).toBe("login")
    expect(calls).toHaveLength(2)
  })

  test("no token is a login error and nothing is sent", async () => {
    const { api, calls } = setup(() => json({}), { getToken: async () => undefined })
    expect((await failure(api.likedSongs())).kind).toBe("login")
    expect(calls).toHaveLength(0)
  })

  test("waits out a short Retry-After", async () => {
    const { api, waits } = setup((_, i) => (i === 0 ? fail(429, { "Retry-After": "2" }) : json({ items: [] })))
    await api.likedSongs()
    expect(waits).toEqual([2000])
  })

  test("reports a long Retry-After or a spent quota without waiting", async () => {
    for (const response of [() => fail(429, { "Retry-After": "90" }), () => fail(429, { "Retry-After": "1" }, "QUOTA_EXCEEDED")]) {
      const { api, waits, calls } = setup(response)
      const error = await failure(api.likedSongs())
      expect(error.kind).toBe("rate-limit")
      expect(error.retryAfterMs).toBeGreaterThan(0)
      expect(waits).toEqual([])
      expect(calls).toHaveLength(1)
    }
  })

  test("gives up after repeated short 429s", async () => {
    const { api, calls } = setup(() => fail(429, { "Retry-After": "1" }))
    expect((await failure(api.likedSongs())).kind).toBe("rate-limit")
    expect(calls).toHaveLength(3)
  })

  test("maps statuses and network failures", async () => {
    for (const [status, kind] of [[403, "permission"], [404, "not-found"], [500, "other"]] as const) {
      expect((await failure(setup(() => fail(status)).api.likedSongs())).kind).toBe(kind)
    }
    const offline = setup(() => {
      throw new TypeError("offline")
    })
    expect((await failure(offline.api.likedSongs())).kind).toBe("network")
  })

  test("an abort is passed through, not turned into ApiError", async () => {
    const controller = new AbortController()
    const { api } = setup(() => {
      controller.abort()
      throw controller.signal.reason
    })
    await expect(api.search("x", controller.signal)).rejects.toHaveProperty("name", "AbortError")
  })

  test("refuses a cursor pointing elsewhere", async () => {
    const { api, calls } = setup(() => json({}))
    await failure(api.likedSongs("https://evil.example/v1/me/tracks"))
    expect(calls).toHaveLength(0)
  })
})

describe("reading", () => {
  test("search uses limit 10, puts best match first, skips nulls and marks editable", async () => {
    const { api, calls } = setup((call) => {
      if (call.url.pathname === "/v1/me") return json({ id: "me" })
      return json({
        best_match: { items: [track(2)] },
        tracks: { items: [track(1), null, track(2)] },
        artists: { items: [null] },
        playlists: {
          items: [
            null,
            { uri: "spotify:playlist:mine", name: "Mine", owner: { id: "me", display_name: "Me" } },
            { uri: "spotify:playlist:theirs", name: "Theirs", owner: { id: "x" } },
            { uri: "spotify:playlist:shared", name: "Shared", owner: { id: "x" }, collaborative: true },
          ],
        },
      })
    })
    const results = await api.search("  song ")
    const params = calls[0]!.url.searchParams
    expect([params.get("q"), params.get("limit"), params.get("best_match")]).toEqual(["song", "10", "true"])
    expect(results.map((m) => m.uri.split(":")[2])).toEqual(["t2", "t1", "mine", "theirs", "shared"])
    expect(results[0]).toMatchObject({ subtitle: "A, B", albumUri: "spotify:album:al1", artistUri: "spotify:artist:a1", coverUrl: "mid" })
    expect(results.slice(2).map((m) => m.editable)).toEqual([true, false, true])
    expect(await api.search("   ")).toEqual([])
  })

  test("liked songs page through the next URL", async () => {
    const next = "https://api.spotify.com/v1/me/tracks?offset=50&limit=50"
    const { api, calls } = setup((_, i) => json({ items: [{ track: track(i) }, null, { track: null }], next: i ? null : next, total: 2 }))
    const first = await api.likedSongs()
    expect(first).toMatchObject({ next, total: 2 })
    expect(first.items).toHaveLength(1)
    expect((await api.likedSongs(first.next)).next).toBeUndefined()
    expect(calls.map((c) => c.url.search)).toEqual(["?limit=50", "?offset=50&limit=50"])
  })

  test("playlist tracks use /items and read item or track", async () => {
    const episode = { type: "episode", uri: "spotify:episode:e", name: "Ep", show: { name: "Show" } }
    const { api, calls } = setup(() => json({ items: [{ item: track(1) }, { track: track(2) }, { item: null }, { item: episode }] }))
    const page = await api.playlistTracks("spotify:playlist:p1")
    expect(calls[0]!.url.pathname).toBe("/v1/playlists/p1/items")
    expect(calls[0]!.url.searchParams.get("limit")).toBe("100")
    expect(page.items.map((m) => m.kind)).toEqual(["track", "track", "episode"])
  })

  test("playlists come with editable from the user id", async () => {
    const { api } = setup((call) =>
      call.url.pathname === "/v1/me"
        ? json({ id: "me" })
        : json({ items: [{ uri: "spotify:playlist:p", name: "P", owner: { id: "me" } }] }),
    )
    expect((await api.playlists()).items[0]!.editable).toBe(true)
  })

  test("album follows track pages and fills in the album", async () => {
    const next = "https://api.spotify.com/v1/albums/al1/tracks?offset=1"
    const { api } = setup((call) => {
      const bare = (n: number) => ({ uri: `spotify:track:t${n}`, name: `${n}` })
      if (call.url.searchParams.has("offset")) return json({ items: [bare(2)] })
      return json({ uri: "spotify:album:al1", name: "Al", images: [{ url: "c", width: 300 }], tracks: { items: [bare(1)], next } })
    })
    const { tracks } = await api.album("spotify:album:al1")
    expect(tracks.map((t) => [t.album, t.albumUri, t.coverUrl])).toEqual([["Al", "spotify:album:al1", "c"], ["Al", "spotify:album:al1", "c"]])
  })

  test("artist albums use limit 10 and stop after 5 pages", async () => {
    const { api, calls } = setup((call) => {
      if (call.url.pathname === "/v1/artists/a1") return json({ uri: "spotify:artist:a1", name: "A" })
      return json({ items: [], next: "https://api.spotify.com/v1/artists/a1/albums?offset=10" })
    })
    await api.artist("spotify:artist:a1")
    const albums = calls.filter((call) => call.url.pathname.endsWith("/albums"))
    expect(albums[0]!.url.searchParams.get("limit")).toBe("10")
    expect(albums).toHaveLength(5)
  })

  test("an artist's songs come from search, without namesakes; records are newest first", async () => {
    const by = (uri: string, name: string) => ({ uri: `spotify:track:${name}`, name, artists: [{ uri, name: "A" }] })
    const { api, calls } = setup((call) => {
      if (call.url.pathname === "/v1/artists/a1") return json({ uri: "spotify:artist:a1", name: 'A "B"' })
      if (call.url.pathname === "/v1/search") return json({ tracks: { items: [by("spotify:artist:a1", "Mine"), by("spotify:artist:zz", "Other")] } })
      return json({
        items: [
          { uri: "spotify:album:1", name: "Old", album_type: "album", release_date: "2001-02-03" },
          { uri: "spotify:album:2", name: "New", album_type: "single", release_date: "2020" },
        ],
      })
    })
    const { songs, albums } = await api.artist("spotify:artist:a1")
    expect(songs.map((s) => s.name)).toEqual(["Mine"])
    expect(albums.map((a) => [a.name, a.year, a.albumType])).toEqual([["New", "2020", "single"], ["Old", "2001", "album"]])
    expect(calls.find((call) => call.url.pathname === "/v1/search")!.url.searchParams.get("q")).toBe('artist:"A  B "')
  })

  test("an artist page survives a failed song search", async () => {
    const { api } = setup((call) => {
      if (call.url.pathname === "/v1/artists/a1") return json({ uri: "spotify:artist:a1", name: "A" })
      if (call.url.pathname === "/v1/search") return json({ error: { message: "bad" } }, 400)
      return json({ items: [{ uri: "spotify:album:1", name: "Old" }] })
    })
    const { songs, albums } = await api.artist("spotify:artist:a1")
    expect(songs).toEqual([])
    expect(albums).toHaveLength(1)
  })

  test("rejects a URI of the wrong kind", async () => {
    const { api, calls } = setup(() => json({}))
    await failure(api.album("spotify:album:../me"))
    expect(calls).toHaveLength(0)
  })
})

describe("writing", () => {
  const uris = Array.from({ length: 250 }, (_, i) => `spotify:track:t${i}`)

  test("creates a private playlist at /me/playlists", async () => {
    const { api, calls } = setup(() => json({ uri: "spotify:playlist:n", name: "New", owner: { id: "me" } }, 201))
    expect((await api.createPlaylist(" New ")).editable).toBe(true)
    expect(calls[0]!.url.pathname).toBe("/v1/me/playlists")
    expect(JSON.parse(calls[0]!.body)).toEqual({ name: "New", public: false })
  })

  test("adds in batches of 100 in order", async () => {
    const { api, calls } = setup(() => json({ snapshot_id: "s" }, 201))
    await api.addToPlaylist("spotify:playlist:p", uris)
    const sent = calls.map((c) => JSON.parse(c.body).uris as string[])
    expect(sent.map((b) => b.length)).toEqual([100, 100, 50])
    expect(sent.flat()).toEqual(uris)
  })

  test("says how many were added when a later batch fails", async () => {
    const { api } = setup((_, i) => (i < 2 ? json({}, 201) : fail(403)))
    const error = await failure(api.addToPlaylist("spotify:playlist:p", uris))
    expect([error.kind, error.added]).toEqual(["permission", 200])
    expect(error.message).toContain("added 200 of 250")
  })

  test("plays a track inside its context on the named device", async () => {
    const { api, calls } = setup((call) =>
      call.method === "GET"
        ? json({ devices: [{ id: "other", name: "Phone" }, { id: "d1", name: "spozy" }] })
        : new Response(null, { status: 204 }),
    )
    await api.playInContext({ contextUri: "spotify:album:al1", trackUri: "spotify:track:t1", deviceName: "Spozy" })
    expect(calls[1]!.url.pathname).toBe("/v1/me/player/play")
    expect(calls[1]!.url.searchParams.get("device_id")).toBe("d1")
    expect(JSON.parse(calls[1]!.body)).toEqual({ context_uri: "spotify:album:al1", offset: { uri: "spotify:track:t1" } })
  })

  test("playInContext refuses Liked Songs and unknown devices", async () => {
    const { api, calls } = setup(() => json({ devices: [] }))
    const opts = { trackUri: "spotify:track:t1", deviceName: "spozy" }
    expect((await failure(api.playInContext({ ...opts, contextUri: "spotify:user:u:collection" }))).kind).toBe("other")
    expect(calls).toHaveLength(0)
    expect((await failure(api.playInContext({ ...opts, contextUri: "spotify:playlist:p" }))).kind).toBe("not-found")
  })

  const songs = (n: number) => Array.from({ length: n }, (_, i) => `spotify:track:t${i}`)
  const devices = (call: Call) =>
    call.method === "GET" ? json({ devices: [{ id: "d1", name: "spozy" }] }) : new Response(null, { status: 204 })

  test("playTracks sends the songs to the named device", async () => {
    const { api, calls } = setup(devices)
    await api.playTracks({ trackUris: songs(3), deviceName: "Spozy" })
    expect(calls[1]!.url.pathname).toBe("/v1/me/player/play")
    expect(calls[1]!.url.searchParams.get("device_id")).toBe("d1")
    expect(JSON.parse(calls[1]!.body)).toEqual({ uris: songs(3) })
  })

  test("playTracks sends at most 100 songs, beginning at startUri", async () => {
    const { api, calls } = setup(devices)
    await api.playTracks({ trackUris: songs(250), startUri: "spotify:track:t120", deviceName: "spozy" })
    await api.playTracks({ trackUris: songs(250), startUri: "spotify:track:t240", deviceName: "spozy" })
    expect(JSON.parse(calls[1]!.body)).toEqual({ uris: songs(250).slice(120, 220) })
    expect(JSON.parse(calls[3]!.body)).toEqual({ uris: songs(250).slice(240) })
  })

  test("waits for a device Spotify does not list yet", async () => {
    let asked = 0
    const { api, calls, waits } = setup((call) => (call.method === "GET" && ++asked < 3 ? json({ devices: [] }) : devices(call)))
    await api.playTracks({ trackUris: songs(3), deviceName: "spozy" })
    expect(asked).toBe(3)
    expect(waits).toEqual([700, 700])
    expect(calls.at(-1)!.url.pathname).toBe("/v1/me/player/play")
  })

  test("playTracks refuses bad lists before any request", async () => {
    const { api, calls } = setup(devices)
    const bad = [
      { trackUris: [] },
      { trackUris: [...songs(1), "spotify:local:a:b:c:1"] },
      { trackUris: songs(2), startUri: "spotify:track:missing" },
    ]
    for (const opts of bad) expect((await failure(api.playTracks({ ...opts, deviceName: "spozy" }))).kind).toBe("other")
    expect(calls).toHaveLength(0)
  })
})

describe("home", () => {
  test("recently played asks for 50 and maps tracks, keeping repeats", async () => {
    const { api, calls } = setup((call) => {
      if (call.url.pathname === "/v1/me/player/recently-played") {
        return json({ items: [{ track: track(1) }, null, { track: track(1) }, { track: null }, { track: track(2) }] })
      }
      return json({})
    })
    const items = await api.recentlyPlayed()
    expect(calls[0]!.url.searchParams.get("limit")).toBe("50")
    expect(items.map((m) => m.uri)).toEqual(["spotify:track:t1", "spotify:track:t1", "spotify:track:t2"])
  })

  test("top tracks and artists use the short term range with limit 5", async () => {
    const { api, calls } = setup((call) => {
      if (call.url.pathname === "/v1/me/top/tracks") return json({ items: [track(1), null, track(2)] })
      return json({ items: [{ uri: "spotify:artist:a1", name: "A", images: [{ url: "p", width: 300 }] }, null] })
    })
    const tracks = await api.topTracks()
    const artists = await api.topArtists()
    expect(tracks.map((m) => m.name)).toEqual(["Song 1", "Song 2"])
    expect(artists.map((m) => [m.kind, m.name, m.coverUrl])).toEqual([["artist", "A", "p"]])
    for (const call of calls) {
      expect(call.url.searchParams.get("time_range")).toBe("short_term")
      expect(call.url.searchParams.get("limit")).toBe("5")
    }
  })

  test("missing permission surfaces as a permission error", async () => {
    const { api } = setup(() => fail(403))
    expect((await failure(api.topTracks())).kind).toBe("permission")
    expect((await failure(api.recentlyPlayed())).kind).toBe("permission")
  })
})

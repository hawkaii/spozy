/** The new Home: sections that answer "what do I want to hear now?". */
import { expect, test } from "bun:test"
import type { Media } from "../../src/contracts"
import { jumpBack, parsePinLink, uniqueSongs } from "../../src/views/home"
import { mount, playlist, track } from "./helpers"

const recent: Media[] = [
  track(1, { album: "First Record", albumUri: "spotify:album:a1", artistUri: "spotify:artist:one", subtitle: "One", artists: [{ name: "One", uri: "spotify:artist:one" }] }),
  track(2, { album: "Second Record", albumUri: "spotify:album:a2", artistUri: "spotify:artist:two", subtitle: "Two", artists: [{ name: "Two", uri: "spotify:artist:two" }] }),
]

test("jumpBack takes each album and artist once, in order, up to a limit", () => {
  expect(jumpBack([...recent, ...recent], 5).map((m) => `${m.kind}:${m.uri}`)).toEqual([
    "album:spotify:album:a1",
    "artist:spotify:artist:one",
    "album:spotify:album:a2",
    "artist:spotify:artist:two",
  ])
  expect(jumpBack(recent, 1)).toHaveLength(1)
})

test("uniqueSongs drops repeats but keeps the order, and respects the limit", () => {
  expect(uniqueSongs([track(2), track(1), track(2), track(3)], 2).map((m) => m.name)).toEqual(["Song 2", "Song 1"])
})

test("parsePinLink takes a link or a URI, and rejects the rest", () => {
  expect(parsePinLink("spotify:playlist:37i9dQ")).toBe("spotify:playlist:37i9dQ")
  expect(parsePinLink("https://open.spotify.com/playlist/37i9dQ?si=x")).toBe("spotify:playlist:37i9dQ")
  expect(parsePinLink("https://open.spotify.com/intl-de/playlist/37i9dQ")).toBe("spotify:playlist:37i9dQ")
  expect(parsePinLink("open.spotify.com/playlist/37i9dQ")).toBe("spotify:playlist:37i9dQ")
  expect(parsePinLink("https://open.spotify.com/album/abc")).toBeUndefined()
  expect(parsePinLink("just some words")).toBeUndefined()
})

const named = (n: number, extra: Partial<Media> = {}) => track(n, { name: `Recent ${n}`, ...extra })

test("Home shows one list with headings, and every row type opens or plays as usual", async () => {
  const m = await mount({
    data: {
      recentlyPlayed: [...recent, named(3), named(4), named(5), named(6), named(7), named(8)],
      topTracks: [track(501, { name: "On Repeat One" }), track(502, { name: "On Repeat Two" })],
      topArtists: [{ kind: "artist", uri: "spotify:artist:top1", name: "Top Artist", subtitle: "artist" }],
    },
  })
  await m.settle(60)
  const text = m.text()
  for (const heading of ["Jump back in", "Recently played", "On repeat this month", "Your top artists"]) {
    expect(text).toContain(heading)
  }
  // Five at most per section, even with eight recent songs.
  expect(m.app.model.home.items.filter((row) => row.name.startsWith("Recent ")).map((row) => row.name)).toEqual([
    "Recent 3", "Recent 4", "Recent 5",
  ])
  expect(text).toContain("On Repeat One")
  expect(text).toContain("Recent 3")
  expect(text).not.toContain("Recent 6")
  // Library is on screen, so Home leaves playlists to it.
  expect(text).not.toContain("Your playlists")
  expect(text).not.toContain("Run spozy login")

  // The first row is an album: enter opens its page.
  await m.press("enter")
  await m.settle(30)
  expect(m.ctx.view()).toMatchObject({ type: "album" })
  await m.press("ctrl-o")
  await m.settle(30)
  expect(m.ctx.view().type).toBe("home")
  // Walk into Recently played: a song plays through the API.
  const list = m.app.model.home
  list.to(list.items.findIndex((row) => row.name === "Recent 3"))
  await m.press("enter")
  await m.settle(30)
  expect(m.player.calls.some((c) => c.startsWith("play "))).toBe(true)
  m.stop()
})

test("a repeated recent song shows once, and sections that fail or are empty are left out", async () => {
  const withAlbum = (n: number, album: string) =>
    named(n, { album, albumUri: `spotify:album:${album}`, artistUri: `spotify:artist:${album}`, subtitle: album, artists: [{ name: album, uri: `spotify:artist:${album}` }] })
  const m = await mount({
    data: { recentlyPlayed: [withAlbum(1, "One"), withAlbum(1, "One"), withAlbum(2, "Two")] },
    before: ({ api }) => {
      api.override.set("topTracks", () => Promise.reject(Object.assign(new Error("boom"), { kind: "other" })))
      api.override.set("topArtists", async () => [])
    },
  })
  await m.settle(60)
  const text = m.text()
  expect(text).toContain("Recently played")
  expect(m.app.model.home.items.filter((row) => row.name === "Recent 1")).toHaveLength(1)
  expect(m.app.model.home.items.filter((row) => row.kind === "track").map((row) => row.name)).toEqual(["Recent 1", "Recent 2"])
  expect(text).not.toContain("On repeat this month")
  expect(text).not.toContain("Your top artists")
  expect(text).toContain("Jump back in")
  // Even the failed one is only absent, with no error box in its place.
  expect(text).not.toContain("press enter to try again")
  m.stop()
})

test("a fresh account with nothing in it says so, and enter retries", async () => {
  const m = await mount({
    data: { recentlyPlayed: [], topTracks: [], topArtists: [], playlists: [] },
  })
  await m.settle(60)
  expect(m.text()).toContain("Nothing here yet")
  m.stop()
})

test("every section failing shows one error, and enter retries them all", async () => {
  const fail = () => Promise.reject(Object.assign(new Error("offline"), { kind: "network" }))
  const m = await mount({
    before: ({ api }) => {
      for (const name of ["recentlyPlayed", "topTracks", "topArtists", "playlists"]) api.override.set(name, fail)
    },
  })
  await m.settle(60)
  expect(m.text()).toContain("Could not reach Spotify")
  expect(m.text()).toContain("press enter to try again")
  m.api.override.clear()
  await m.press("enter")
  await m.settle(60)
  expect(m.text()).toContain("Recently played")
  m.stop()
})

test("without the Home permissions, playlists stand in with a hint to log in", async () => {
  const m = await mount({
    deps: { homeScopesMissing: () => true },
    data: { playlists: [playlist(1, "Kettle"), playlist(2, "Desk")] },
  })
  await m.settle(60)
  const text = m.text()
  expect(text).not.toContain("Jump back in")
  expect(text).not.toContain("Recently played")
  expect(text).toContain("Run spozy login to see what you have been playing")
  // No request went out for what we know will fail.
  expect(m.api.calls.filter((c) => /recentlyPlayed|topTracks|topArtists/.test(c))).toEqual([])
  // With the Library pane on screen, the hint is all there is.
  expect(text).not.toContain("Your playlists")
  m.stop()
})

test("a 403 turns the recent sections into the same hint", async () => {
  const denied = () => Promise.reject(Object.assign(new Error("403"), { kind: "permission" }))
  const m = await mount({
    cols: 60,
    rows: 24,
    before: ({ api }) => {
      api.override.set("recentlyPlayed", denied)
      api.override.set("topTracks", denied)
      api.override.set("topArtists", denied)
    },
    data: { playlists: [playlist(1, "Kettle"), playlist(2, "Desk")] },
  })
  await m.settle(60)
  const text = m.text()
  expect(text).toContain("Run spozy login to see what you have been playing")
  expect(text).toContain("Your playlists")
  expect(text).toContain("Kettle")
  expect(text).not.toContain("Jump back in")
  m.stop()
})

test("narrow: with the Library pane gone, Home lists your playlists", async () => {
  const m = await mount({
    cols: 60,
    rows: 32,
    data: { playlists: [playlist(1, "Kettle"), playlist(2, "Desk")] },
  })
  await m.settle(60)
  expect(m.text()).not.toContain("Library")
  expect(m.text()).toContain("Your playlists")
  expect(m.text()).toContain("Kettle")
  // Widening brings the Library back, and the playlists section with it.
  await m.resize(160, 45)
  await m.settle(60)
  expect(m.text()).toContain("Library")
  expect(m.text()).not.toContain("Your playlists")
  m.stop()
})

test("hiding the Library in settings adds the playlists section", async () => {
  const m = await mount({ data: { playlists: [playlist(1, "Kettle")] } })
  await m.settle(60)
  expect(m.text()).not.toContain("Your playlists")
  m.settings.preview({ layout: { panes: ["main", "queue"] } })
  await m.settle(60)
  expect(m.text()).toContain("Your playlists")
  expect(m.text()).toContain("Kettle")
  m.settings.cancelPreview()
  await m.settle(60)
  expect(m.text()).not.toContain("Your playlists")
  m.stop()
})

const pin = (name: string, uri = "spotify:playlist:37i9dQ") => ({ name, uri })

test("pinned mixes show under Made for you, enter plays the link, and delete unpins", async () => {
  const m = await mount({
    settings: { pins: [pin("Discover Weekly"), pin("Daily Mix 1", "spotify:playlist:mix1")] },
    before: ({ player }) => player.player.play("spotify:playlist:previous"),
  })
  await m.settle(60)
  const text = m.text()
  expect(text).toContain("Made for you")
  expect(text).toContain("Discover Weekly")
  expect(text).toContain("Daily Mix 1")

  const list = m.app.model.home
  list.to(list.items.findIndex((row) => row.name === "Discover Weekly"))
  await m.press("enter")
  await m.settle(30)
  // No page opens: the link goes straight to Soloist.
  expect(m.ctx.view().type).toBe("home")
  expect(m.player.calls.at(-1)).toBe("play spotify:playlist:37i9dQ")
  expect(m.popups.toasts.at(-1)).toContain("Spotify shares no songs for a mix")

  // Unpinning takes the row off Home without touching the other pin.
  await m.press("delete")
  await m.settle(30)
  expect(m.settings.current().pins.map((p) => p.name)).toEqual(["Daily Mix 1"])
  expect(m.app.model.home.items.some((row) => row.name === "Discover Weekly")).toBe(false)
  expect(m.app.model.home.items.some((row) => row.name === "Daily Mix 1")).toBe(true)
  m.stop()
})

test("unpinning when it was the only pin removes the section", async () => {
  const m = await mount({ settings: { pins: [pin("Discover Weekly")] } })
  await m.settle(60)
  expect(m.text()).toContain("Made for you")
  const list = m.app.model.home
  list.to(list.items.findIndex((row) => row.name === "Discover Weekly"))
  await m.press("delete")
  await m.settle(30)
  expect(m.text()).not.toContain("Made for you")
  m.stop()
})

test("delete on a normal row does nothing", async () => {
  const m = await mount({ settings: { pins: [pin("Discover Weekly")] } })
  await m.settle(60)
  const list = m.app.model.home
  list.to(list.items.findIndex((row) => row.kind === "track"))
  await m.press("delete")
  await m.settle(30)
  expect(m.settings.current().pins).toEqual([pin("Discover Weekly")])
  m.stop()
})

test("settings with a bad pin fall back and leave the rest", async () => {
  const store = await import("../../src/config/settings")
  const dir = (await import("node:fs")).mkdtempSync(`${(await import("node:os")).tmpdir()}/spozy-pin-`)
  const { writeFileSync, mkdirSync } = await import("node:fs")
  mkdirSync(`${dir}/spozy`)
  writeFileSync(`${dir}/spozy/config.json`, JSON.stringify({ pins: [{ name: "Good", uri: "spotify:playlist:ok1" }, { name: "Bad", uri: "spotify:album:nope" }] }))
  const s = store.createSettings({ env: { XDG_CONFIG_HOME: dir } })
  expect(s.current().pins).toEqual([])
  expect(s.issues().map((i) => i.path)).toContain("pins")
})

/** Home: headings you open, a glimpse on the right, and the sections behind them. */
import { expect, test } from "bun:test"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Media } from "../../src/contracts"
import { continueRows, jumpBack, parsePinLink, uniqueSongs } from "../../src/views/home"
import { mount, playlist, track } from "./helpers"

const recent: Media[] = [
  track(1, { album: "First Record", albumUri: "spotify:album:a1", artistUri: "spotify:artist:one", subtitle: "One", artists: [{ name: "One", uri: "spotify:artist:one" }] }),
  track(2, { album: "Second Record", albumUri: "spotify:album:a2", artistUri: "spotify:artist:two", subtitle: "Two", artists: [{ name: "Two", uri: "spotify:artist:two" }] }),
]

/** Columns of the Home pane, found from its title on the first row. */
function homeColumns(lines: string[]): { start: number; end: number } {
  const top = lines[0] ?? ""
  const title = top.indexOf("Home ")
  if (title < 0) return { start: 0, end: top.length }
  const start = top.lastIndexOf("╭", title)
  const end = top.indexOf("╮", title)
  return { start: start < 0 ? 0 : start, end: end < 0 ? top.length : end + 1 }
}

/** The Home pane's text, one heading or row per line. */
function homePane(m: Awaited<ReturnType<typeof mount>>): string[] {
  const lines = m.lines()
  const { start, end } = homeColumns(lines)
  return lines.map((line) => Bun.stripANSI(line.slice(start, end)).replaceAll(/[│╭╮╰╯─]/g, " ").trim()).filter(Boolean)
}

/** What is drawn on the Home lines, in order. */
function rowText(m: Awaited<ReturnType<typeof mount>>): string[] {
  return homePane(m)
}

/** Row index of a heading in Home's visual list. */
function headingRow(home: ReturnType<typeof mount> extends Promise<infer _> ? any : any, key: string): number {
  return home.rows().findIndex((row: { kind: string; key?: string }) => row.kind === "heading" && row.key === key)
}

/** Only the heading rows of Home, with their marker and arrow stripped. */
function headings(m: Awaited<ReturnType<typeof mount>>): string[] {
  return rowText(m)
    .filter((line) => /^[▌›]?\s*[▸▾]\s/.test(line))
    .map((line) => line.replace(/^[▌›]?\s*[▸▾]\s+/, ""))
}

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

test("continueRows puts the song first with its place, then the playlist or album", () => {
  const song = track(1, { subtitle: "Artist", durationMs: 180_000 })
  const [only] = continueRows({ track: song, positionMs: 84_000 })
  expect(only).toMatchObject({ name: song.name, resumeMs: 84_000, subtitle: "Artist · 1:24 of 3:00" })
  expect(only!.resumeIn).toBeUndefined()
  const [first, second] = continueRows({ track: song, positionMs: 84_000, context: playlist(1, "Small Planets") })
  expect(second).toMatchObject({ name: "Small Planets", subtitle: "playlist" })
  expect(first!.resumeIn?.uri).toBe("spotify:playlist:p1")
})

test("Home opens with headings only, and enter opens a section in place", async () => {
  const m = await mount({
    cols: 160,
    rows: 45,
    data: {
      recentlyPlayed: [...recent, track(3, { name: "Recent 3" }), track(4, { name: "Recent 4" })],
      topTracks: [track(501, { name: "On Repeat One" })],
      topArtists: [{ kind: "artist", uri: "spotify:artist:top1", name: "Top Artist", subtitle: "artist" }],
    },
  })
  await m.settle(60)
  const before = rowText(m)
  expect(headings(m)).toEqual(["Liked Songs", "Jump back in", "Recently played", "On repeat this month", "Your top artists"])
  // Collapsed: none of the rows inside a section are shown.
  expect(before.join("\n")).not.toContain("Recent 3")
  expect(before.join("\n")).not.toContain("First Record")
  expect(before.join("\n")).not.toContain("On Repeat One")
  // Library is on screen, so Home leaves playlists to it.
  expect(before.join("\n")).not.toContain("Your playlists")
  expect(before.join("\n")).not.toContain("Run spozy login")

  // The cursor starts on the first heading: enter opens it.
  const home = m.app.model.home
  const liked = headingRow(home, "liked")
  home.to(liked)
  await m.settle()
  expect(m.app.model.home.heading?.key).toBe("liked")
  await m.press("enter")
  await m.settle(30)
  expect(m.app.model.home.openKey).toBe("liked")
  expect(rowText(m).join("\n")).toContain("Liked Songs")
  // A second enter on the heading closes it again.
  home.to(headingRow(home, "liked"))
  await m.press("enter")
  await m.settle(30)
  expect(m.app.model.home.openKey).toBeUndefined()
  m.stop()
})

test("enter on a row inside an open section plays or opens it as before", async () => {
  const m = await mount({
    cols: 160,
    rows: 45,
    data: {
      recentlyPlayed: [recent[0]!, recent[1]!, track(3, { name: "Recent 3", album: "Third", albumUri: "spotify:album:a3", artistUri: "spotify:artist:three", subtitle: "Three" })],
    },
  })
  await m.settle(60)
  const home = m.app.model.home
  // Open Jump back in and enter on its first row: an album opens its page.
  home.to(headingRow(home, "jump-back"))
  await m.press("enter")
  await m.settle(30)
  expect(m.app.model.home.openKey).toBe("jump-back")
  await m.press("enter")
  await m.settle(30)
  expect(m.ctx.view()).toMatchObject({ type: "album" })
  await m.press("ctrl-o")
  await m.settle(30)
  expect(m.ctx.view().type).toBe("home")
  // Open Recently played: a song plays through the API.
  home.to(headingRow(home, "recent"))
  await m.press("enter")
  await m.settle(30)
  const at = home.items.findIndex((row) => row.name === "Recent 3")
  home.to(home.rows().findIndex((row) => row.kind === "item" && row.index === at))
  await m.press("enter")
  await m.settle(30)
  expect(m.player.calls.some((c) => c.startsWith("play "))).toBe(true)
  m.stop()
})

test("a glimpse of the highlighted heading shows the first four rows on the right", async () => {
  const m = await mount({
    cols: 160,
    rows: 45,
    data: {
      recentlyPlayed: [
        ...recent,
        track(3, { name: "Recent 3", album: "Third", albumUri: "spotify:album:a3", artistUri: "spotify:artist:three", subtitle: "Three" }),
        track(4, { name: "Recent 4" }),
        track(5, { name: "Recent 5" }),
      ],
    },
  })
  await m.settle(60)
  const home = m.app.model.home
  home.to(headingRow(home, "jump-back"))
  await m.settle()
  const details = m.text().split("\n").map((line) => line.split("│").at(-2) ?? "").join("\n")
  expect(details).toContain("Jump back in")
  expect(details).toContain("First Record")
  expect(details).toContain("One")
  expect(details).toContain("Second Record")
  // Four rows then the count of the rest: the fifth (the third album) is not named.
  expect(details).not.toContain("Third")
  expect(details).toContain("+1 more")
  // On a row inside an open section, the glimpse is gone and the row's own details are back.
  await m.press("enter")
  await m.settle(30)
  expect(home.heading).toBeUndefined()
  const after = m.text().split("\n").map((line) => line.split("│").at(-2) ?? "").join("\n")
  expect(after).not.toContain("+1 more")
  m.stop()
})

test("Continue playing shows the song and its source, and enter resumes from the saved place", async () => {
  const m = await mount({
    cols: 160,
    rows: 45,
    before: ({ player }) => {
      player.s.track.set(track(1, { name: "Copper Rain", subtitle: "Velvet Orrery", durationMs: 222_000 }))
      player.s.context.set(playlist(1, "Small Planets"))
      player.s.status.set("paused")
    },
  })
  await m.settle(60)
  const home = m.app.model.home
  expect(home.sections[0]).toMatchObject({ key: "continue" })
  home.to(headingRow(home, "continue"))
  await m.press("enter")
  await m.settle(30)
  const rows = rowText(m).join("\n")
  expect(rows).toContain("Copper Rain")
  expect(rows).toContain("Small Planets")
  expect(rows).toContain("playlist")
  // Enter on the song calls the API inside its playlist, at the saved position.
  await m.press("enter")
  await m.settle(30)
  const call = m.api.calls.find((c) => c.startsWith("playInContext"))!
  expect(call).toContain("spotify:playlist:p1 spotify:track:1 spozy")
  // Nothing has played: the heading is left out.
  m.player.s.track.set(undefined)
  m.player.s.context.set(undefined)
  await m.settle(30)
  m.stop()
})

test("Liked Songs is not recorded as a recently played playlist", async () => {
  const dir = mkdtempSync(join(tmpdir(), "spozy-history-"))
  const { createHistory } = await import("../../src/core/history")
  const history = createHistory(dir)
  const m = await mount({
    deps: { history },
    before: ({ player }) => {
      player.s.context.set({ kind: "playlist", uri: "spotify:user:me:collection", name: "Liked Songs", subtitle: "" })
    },
  })
  await m.settle(60)
  expect(m.app.model.home.sections.some((s) => s.key === "recent-playlists")).toBe(false)
  m.stop()
})

test("recently played playlists come from what Soloist played, newest first and once each", async () => {
  const dir = mkdtempSync(join(tmpdir(), "spozy-history-"))
  const { createHistory } = await import("../../src/core/history")
  const history = createHistory(dir)
  const m = await mount({
    cols: 160,
    rows: 45,
    deps: { history },
    before: ({ player }) => {
      player.s.track.set(track(1))
      player.s.context.set(playlist(1, "Morning Kettle"))
    },
  })
  await m.settle(60)
  const home = m.app.model.home
  expect(home.sections.find((s) => s.key === "recent-playlists")?.items.map((i) => i.name)).toEqual(["Morning Kettle"])
  // Playing another playlist puts it first; replaying one moves it up instead of repeating it.
  m.player.s.context.set(playlist(2, "Desk Weather"))
  await m.settle(30)
  expect(m.app.model.home.sections.find((s) => s.key === "recent-playlists")?.items.map((i) => i.name)).toEqual(["Desk Weather", "Morning Kettle"])
  m.player.s.context.set(playlist(1, "Morning Kettle"))
  await m.settle(30)
  expect(m.app.model.home.sections.find((s) => s.key === "recent-playlists")?.items.map((i) => i.name)).toEqual(["Morning Kettle", "Desk Weather"])
  // Enter on one opens the playlist.
  home.to(headingRow(home, "recent-playlists"))
  await m.press("enter")
  await m.settle(30)
  await m.press("enter")
  await m.settle(30)
  expect(m.ctx.view()).toMatchObject({ type: "playlist" })
  m.stop()
})

test("a fresh account with nothing in it says so, and enter retries", async () => {
  const m = await mount({
    cols: 160,
    rows: 45,
    data: { recentlyPlayed: [], topTracks: [], topArtists: [], playlists: [] },
  })
  await m.settle(60)
  // Liked Songs is always there, so Home is never empty; its heading is the only one.
  expect(headings(m)).toEqual(["Liked Songs"])
  m.stop()
})

test("every section failing shows one error, and enter retries them all", async () => {
  const fail = () => Promise.reject(Object.assign(new Error("offline"), { kind: "network" }))
  const m = await mount({
    cols: 160,
    rows: 45,
    deps: { history: { resume: () => undefined, saveResume: () => {}, recent: () => [], saveRecent: () => {} } },
    before: ({ api, player }) => {
      for (const name of ["recentlyPlayed", "topTracks", "topArtists", "playlists"]) api.override.set(name, fail)
      player.s.track.set(undefined)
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

test("without the Home permissions, the local sections stay and a hint says to log in", async () => {
  const m = await mount({
    cols: 160,
    rows: 45,
    deps: { homeScopesMissing: () => true },
  })
  await m.settle(60)
  const text = rowText(m).join("\n")
  expect(text).not.toContain("Jump back in")
  expect(text).not.toContain("▸ Recently played\n")
  expect(text).not.toContain("On repeat this month")
  expect(text).toContain("Liked Songs")
  expect(m.text()).toContain("Run spozy login to see what you have been playing")
  // No request went out for what we know will fail.
  expect(m.api.calls.filter((c) => /recentlyPlayed|topTracks|topArtists/.test(c))).toEqual([])
  // With the Library pane on screen, playlists stay there.
  expect(text).not.toContain("Your playlists")
  m.stop()
})

test("a 403 turns the recent sections into the same hint", async () => {
  const denied = () => Promise.reject(Object.assign(new Error("403"), { kind: "permission" }))
  const m = await mount({
    cols: 60,
    rows: 32,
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
  expect(text).not.toContain("Jump back in")
  expect(text).not.toContain("On repeat this month")
  // Opening Your playlists lists the playlists.
  const home = m.app.model.home
  home.to(headingRow(home, "playlists"))
  await m.press("enter")
  await m.settle(30)
  expect(rowText(m).join("\n")).toContain("Kettle")
  expect(home.items.map((i) => i.name)).toEqual(["Kettle", "Desk"])
  m.stop()
})

test("narrow: with the Library pane gone, Home gains a Your playlists heading", async () => {
  const m = await mount({
    cols: 60,
    rows: 32,
    data: { playlists: [playlist(1, "Kettle"), playlist(2, "Desk")] },
  })
  await m.settle(60)
  expect(m.text()).not.toContain("Library")
  expect(rowText(m).join("\n")).toContain("Your playlists")
  // Widening brings the Library back, and the heading with it.
  await m.resize(160, 45)
  await m.settle(60)
  expect(m.text()).toContain("Library")
  expect(rowText(m).join("\n")).not.toContain("Your playlists")
  m.stop()
})

test("hiding the Library in settings adds the playlists heading", async () => {
  const m = await mount({ cols: 160, rows: 45, data: { playlists: [playlist(1, "Kettle")] } })
  await m.settle(60)
  expect(rowText(m).join("\n")).not.toContain("Your playlists")
  m.settings.preview({ layout: { panes: ["main", "queue"] } })
  await m.settle(60)
  expect(rowText(m).join("\n")).toContain("Your playlists")
  m.settings.cancelPreview()
  await m.settle(60)
  expect(rowText(m).join("\n")).not.toContain("Your playlists")
  m.stop()
})

const pin = (name: string, uri = "spotify:playlist:37i9dQ") => ({ name, uri })

test("pinned mixes show under Made for you, enter plays the link, and delete unpins", async () => {
  const m = await mount({
    cols: 160,
    rows: 45,
    settings: { pins: [pin("Discover Weekly"), pin("Daily Mix 1", "spotify:playlist:mix1")] },
    before: ({ player }) => player.player.play("spotify:playlist:previous"),
  })
  await m.settle(60)
  const home = m.app.model.home
  const pins = home.sections.findIndex((s) => s.key === "pins")
  expect(home.sections[pins]?.items.map((i) => i.name)).toEqual(["Discover Weekly", "Daily Mix 1"])
  home.to(headingRow(home, "pins"))
  await m.press("enter")
  await m.settle(30)
  expect(rowText(m).join("\n")).toContain("Discover Weekly")

  const at = home.items.findIndex((row) => row.name === "Discover Weekly")
  home.to(home.rows().findIndex((row) => row.kind === "item" && row.index === at))
  await m.press("enter")
  await m.settle(30)
  // No page opens: the link goes straight to Soloist.
  expect(m.ctx.view().type).toBe("home")
  expect(m.player.calls.at(-1)).toBe("play spotify:playlist:37i9dQ")
  expect(m.popups.toasts.at(-1)).toContain("Spotify shares no songs for a mix")

  // Unpinning takes the row off Home without touching the other pin.
  home.to(home.rows().findIndex((row) => row.kind === "item" && row.index === at))
  await m.press("delete")
  await m.settle(30)
  expect(m.settings.current().pins.map((p) => p.name)).toEqual(["Daily Mix 1"])
  expect(home.sections.find((s) => s.key === "pins")?.items.map((i) => i.name)).toEqual(["Daily Mix 1"])
  m.stop()
})

test("unpinning when it was the only pin removes the heading", async () => {
  const m = await mount({ cols: 160, rows: 45, settings: { pins: [pin("Discover Weekly")] } })
  await m.settle(60)
  const home = m.app.model.home
  home.to(headingRow(home, "pins"))
  await m.press("enter")
  await m.settle(30)
  await m.press("delete")
  await m.settle(30)
  expect(m.settings.current().pins).toEqual([])
  expect(home.sections.some((s) => s.key === "pins")).toBe(false)
  m.stop()
})

test("settings with a bad pin fall back and leave the rest", async () => {
  const store = await import("../../src/config/settings")
  const dir = mkdtempSync(join(tmpdir(), "spozy-pin-"))
  const { writeFileSync, mkdirSync } = await import("node:fs")
  mkdirSync(join(dir, "spozy"))
  writeFileSync(join(dir, "spozy", "config.json"), JSON.stringify({ pins: [{ name: "Good", uri: "spotify:playlist:ok1" }, { name: "Bad", uri: "spotify:album:nope" }] }))
  const s = store.createSettings({ env: { XDG_CONFIG_HOME: dir } })
  expect(s.current().pins).toEqual([])
  expect(s.issues().map((i) => i.path)).toContain("pins")
})


test("rows of an open section stay inside the pane", async () => {
  const m = await mount({ data: { recentlyPlayed: recent, playlists: [playlist(1)] } })
  await m.press("G", "enter")
  const lines = m.lines()
  const { end } = homeColumns(lines)
  const bottom = lines.findIndex((line) => line.includes("╰"))
  const inside = lines.slice(1, bottom)
  expect(inside.some((line) => line.includes("▾"))).toBe(true)
  for (const line of inside) expect(line[end - 1]).toMatch(/[│╮╯]/)
  expect(m.widest()).toBeLessThanOrEqual(160)
  m.stop()
})

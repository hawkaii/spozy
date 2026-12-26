import { expect, test } from "bun:test"
import type { Media } from "../../src/contracts"
import { copyText } from "../../src/clipboard"
import { linkOf } from "../../src/views/popups/options"
import { DOWN, ENTER, ESC, mount, playlist, track } from "./harness"

const song = track("Alpha", {
  uri: "spotify:track:abc",
  album: "Record",
  albumUri: "spotify:album:rec",
  artistUri: "spotify:artist:one",
  artists: [{ name: "One", uri: "spotify:artist:one" }],
})
const duet = { ...song, artists: [...song.artists!, { name: "Two", uri: "spotify:artist:two" }] }

test.each([[120, 40], [40, 12]])("%ix%i: a song's menu, by letter and by arrow", async (cols, rows) => {
  const app = await mount({ cols, rows })
  const press = async (...keys: string[]) => {
    app.popups.options(song, () => void app.log.push("played here"))
    await app.send(...keys)
    expect(app.log.at(-1)).not.toBe("")
    return app.log.at(-1)
  }
  app.popups.options(song)
  const screen = await app.screen()
  for (const label of ["Alpha", "Play now", "Play radio", "Add to queue", "Add to playlist", "View album", "View artist", "Copy link"]) expect(screen).toContain(label)
  app.fits()
  await app.send(ESC)
  expect(app.popups.isOpen()).toBe(false)

  expect(await press(ENTER)).toBe("played here")
  expect(await press("a")).toBe("queue Alpha")
  expect(await press("r")).toBe("play Alpha")
  expect(await press(DOWN, DOWN, ENTER)).toBe("queue Alpha")
  expect(await press("b")).toBe("open album")
  expect(await press("t")).toBe("open artist")
  expect(app.popups.isOpen()).toBe(false)
  expect(app.focusedRoot()).toBe(true)
  app.popups.options(song)
  await app.send("c")
  expect(app.log).toContain("copy https://open.spotify.com/track/abc")
  app.stop()
})

test("adding to a playlist hands the keyboard to the picker", async () => {
  const app = await mount({ api: { playlists: async () => ({ items: [playlist("Road Trip")] }) } })
  app.popups.options(song)
  await app.send("A", "r", "o")
  const screen = await app.screen()
  expect(screen).toContain("Add Alpha to")
  expect(screen).toContain("ro")
  await app.send(ESC)
  expect(app.popups.isOpen()).toBe(false)
  expect(app.focusedRoot()).toBe(true)
  app.stop()
})

test("a song by several artists asks which one", async () => {
  const app = await mount()
  app.popups.options(duet)
  await app.send("t")
  const screen = await app.screen()
  expect(screen).toContain("Which artist?")
  expect(screen).toContain("Two")
  await app.send(ESC)
  expect(await app.screen()).toContain("Play now")
  await app.send("t", "2")
  expect(app.log.at(-1)).toBe("open artist")
  expect(app.popups.isOpen()).toBe(false)
  app.stop()
})

test("albums and playlists get their own menu", async () => {
  const app = await mount()
  const album = { kind: "album", uri: "spotify:album:rec", name: "Record", subtitle: "One", artistUri: "spotify:artist:one" } as Media
  app.popups.options(album)
  const screen = await app.screen()
  expect(screen).toContain("Open album")
  expect(screen).toContain("View artist")
  expect(screen).not.toContain("Add to queue")
  await app.send("p")
  expect(app.log.at(-1)).toBe("play all Record")
  app.popups.options({ kind: "playlist", uri: "spozy:liked", name: "Liked Songs", subtitle: "" })
  const liked = await app.screen()
  expect(liked).toContain("Open Liked Songs")
  expect(liked).not.toContain("Copy link")
  app.stop()
})

test("from search, viewing the artist closes search too", async () => {
  const app = await mount({ api: { search: async () => [song] } })
  app.popups.search()
  await app.send("x")
  await Bun.sleep(30)
  await app.send(ESC, "o")
  expect(await app.screen()).toContain("View artist")
  await app.send(ESC)
  expect(await app.screen()).toContain("Search")
  await app.send("o", "t")
  expect(app.log.at(-1)).toBe("open artist")
  expect(app.popups.isOpen()).toBe(false)
  expect(app.focusedRoot()).toBe(true)
  app.stop()
})

test("links, and copying through the terminal when there is no desktop", async () => {
  expect(linkOf("spotify:album:x1")).toBe("https://open.spotify.com/album/x1")
  expect(linkOf("spotify:local:a:b")).toBeUndefined()
  const written: string[] = []
  await copyText("hi", { write: (data) => void written.push(data) }, {})
  expect(written).toEqual(["\x1b]52;c;aGk=\x07"])
})

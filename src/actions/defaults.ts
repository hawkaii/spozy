/** Every spozy action. Ids appear in user settings, so keep them stable. */
import type { ActionScope, SpozyAction } from "../contracts"

export type Direction = "left" | "down" | "up" | "right"
export type Step = 1 | -1

export type ActionHandlers = {
  // the selected song
  play(): void | Promise<void>
  queue(): void | Promise<void>
  addToPlaylist(): void | Promise<void>
  mark(): void
  options(): void
  // the focused list
  listMove(step: Step): void
  listEdge(edge: "top" | "bottom"): void
  listHalfPage(step: Step): void
  // playback
  toggle(): void
  next(): void
  previous(): void
  seek(step: Step): void
  volume(step: Step): void
  shuffle(): void
  repeat(): void
  // app
  search(): void | Promise<void>
  help(): void
  palette(): void
  quit(): void | Promise<void>
  paneCycle(step: Step): void
  back(): void
  paneFocus(direction: Direction): void
  paneResize(direction: Direction): void
  view(number: number): void
  zoom(): void
  zen(): void
  find(): void | Promise<void>
  queuePlaying(): void | Promise<void>
  addPlayingToPlaylist(): void | Promise<void>
  playingOptions(): void
  unpin(): void | Promise<void>
  pinMix(): void
  playPage(): void | Promise<void>
  themes(): void
  settings(): void
  lyrics(): void
}

const DIRECTIONS = [
  ["Left", "left", "h"],
  ["Down", "down", "j"],
  ["Up", "up", "k"],
  ["Right", "right", "l"],
] as const

export function defaultActions(on: ActionHandlers): SpozyAction[] {
  const make =
    (scope: ActionScope) =>
    (id: string, title: string, keys: string[], run: SpozyAction["run"]): SpozyAction => ({
      id,
      title,
      scope,
      keys,
      run,
    })
  const song = make("song")
  const list = make("list")
  const global = make("global")
  const leader = (id: string, title: string, key: string, run: SpozyAction["run"]) =>
    global(id, title, [`<leader> ${key}`], run)

  return [
    song("song.play", "Play now", ["enter"], () => on.play()),
    song("song.queue", "Add to queue", ["a"], () => on.queue()),
    song("song.addToPlaylist", "Add to playlist", ["A"], () => on.addToPlaylist()),
    song("song.mark", "Mark", ["v"], () => on.mark()),
    song("song.options", "Options: view album, artist…", ["o"], () => on.options()),
    song("home.unpin", "Unpin from Home", ["delete"], () => on.unpin()),

    list("list.down", "Move down", ["j", "down"], () => on.listMove(1)),
    list("list.up", "Move up", ["k", "up"], () => on.listMove(-1)),
    list("list.top", "Go to top", ["g g", "home"], () => on.listEdge("top")),
    list("list.bottom", "Go to bottom", ["G", "end"], () => on.listEdge("bottom")),
    list("list.halfPageDown", "Half page down", ["ctrl-d"], () => on.listHalfPage(1)),
    list("list.halfPageUp", "Half page up", ["ctrl-u"], () => on.listHalfPage(-1)),

    global("player.toggle", "Play / pause", ["p"], () => on.toggle()),
    global("player.next", "Next song", ["n"], () => on.next()),
    global("player.previous", "Previous song", ["N"], () => on.previous()),
    global("player.seekBack", "Seek back", ["h", "left"], () => on.seek(-1)),
    global("player.seekForward", "Seek forward", ["l", "right"], () => on.seek(1)),
    global("player.volumeUp", "Volume up", ["+"], () => on.volume(1)),
    global("player.volumeDown", "Volume down", ["-"], () => on.volume(-1)),
    global("player.shuffle", "Shuffle", ["s"], () => on.shuffle()),
    global("player.repeat", "Repeat", ["r"], () => on.repeat()),
    global("page.play", "Play this artist, album or playlist", ["P"], () => on.playPage()),
    global("app.search", "Search", ["/"], () => on.search()),
    global("app.help", "Help", ["?"], () => on.help()),
    global("app.palette", "Commands", [":"], () => on.palette()),
    // Palette only: no default key.
    global("app.pinMix", "Pin a mix to Home", [], () => on.pinMix()),
    global("app.quit", "Quit", ["q"], () => on.quit()),
    global("pane.next", "Next pane", ["tab"], () => on.paneCycle(1)),
    global("pane.previous", "Previous pane", ["shift-tab"], () => on.paneCycle(-1)),
    global("nav.back", "Go back", ["ctrl-o"], () => on.back()),

    ...DIRECTIONS.map(([name, direction, key]) =>
      leader(`pane.focus${name}`, `Pane ${direction}`, key, () => on.paneFocus(direction)),
    ),
    ...DIRECTIONS.map(([name, direction, key]) =>
      leader(`pane.resize${name}`, `Resize ${direction}`, key.toUpperCase(), () => on.paneResize(direction)),
    ),
    ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => leader(`view.${n}`, `View ${n}`, `${n}`, () => on.view(n))),
    leader("pane.zoom", "Zoom pane", "z", () => on.zoom()),
    leader("app.zen", "Zen mode", "Z", () => on.zen()),
    leader("app.find", "Find a song", "f", () => on.find()),
    leader("now.queue", "Queue playing song", "a", () => on.queuePlaying()),
    leader("now.addToPlaylist", "Add playing song to playlist", "A", () => on.addPlayingToPlaylist()),
    leader("now.options", "Playing song options", "o", () => on.playingOptions()),
    leader("app.themes", "Themes", "t", () => on.themes()),
    leader("app.settings", "Settings", "s", () => on.settings()),
    leader("app.lyrics", "Lyrics", "y", () => on.lyrics()),
  ]
}

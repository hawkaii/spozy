import type { IconName, Icons } from "./context"

const unicode: Record<IconName, string> = {
  track: "♪", album: "◎", artist: "☻", playlist: "≡", liked: "♥", queue: "☰",
  playing: "▶", paused: "⏸", shuffle: "⇄", repeat: "↻", repeatOne: "↻¹", volume: "♪",
  search: "⌕", marked: "●", success: "✓", error: "✗", info: "•",
}

const ascii: Record<IconName, string> = {
  track: "-", album: "o", artist: "@", playlist: "=", liked: "*", queue: "=",
  playing: ">", paused: "|", shuffle: "x", repeat: "r", repeatOne: "r1", volume: "v",
  search: "/", marked: "+", success: "+", error: "!", info: "i",
}

const nerd: Record<IconName, string> = {
  track: "\uf001", album: "\uf51f", artist: "\uf007", playlist: "\uf0cb", liked: "\uf004", queue: "\uf03a",
  playing: "\uf04b", paused: "\uf04c", shuffle: "\uf074", repeat: "\uf01e", repeatOne: "\uf01e¹",
  volume: "\uf028", search: "\uf002", marked: "\uf111", success: "\uf00c", error: "\uf00d", info: "\uf05a",
}

export const icons: Icons = (settings) => ({ unicode, ascii, nerd })[settings.look.icons]

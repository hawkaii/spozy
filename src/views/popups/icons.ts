/** Icons per `look.icons`. context.ts declares the type but nothing provides them to popups. */
import type { Settings } from "../../contracts"
import type { IconName } from "../context"

type Used = Extract<IconName, "track" | "album" | "artist" | "playlist" | "marked" | "success" | "error" | "info">

const SETS: Record<Settings["look"]["icons"], Record<Used, string>> = {
  nerd: { track: "\uf001", album: "\uf51f", artist: "\uf007", playlist: "\uf0cb", marked: "\uf00c", success: "\uf00c", error: "\uf00d", info: "\uf129" },
  unicode: { track: "♪", album: "◎", artist: "◉", playlist: "≡", marked: "✓", success: "✓", error: "✗", info: "•" },
  ascii: { track: "-", album: "o", artist: "@", playlist: "=", marked: "*", success: "+", error: "!", info: "i" },
}

export const iconsOf = (settings: Settings) => SETS[settings.look.icons]

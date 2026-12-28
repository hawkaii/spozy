/** The popups the app opens. */
import type { AppContext, Popups } from "../context"
import { openHelp } from "./help"
import { createHost, type PopupOptions } from "./host"
import { mountLeader } from "./leader"
import { openOptions } from "./options"
import { openPalette } from "./palette"
import { openPinMix } from "./pin-mix"
import { createPlaylistPicker } from "./playlist-picker"
import { openSearch } from "./search"
import { openSettings } from "./settings"
import { openThemes } from "./themes"
import { createToasts } from "./toast"

export type { PopupOptions } from "./host"

export function createPopups(ctx: AppContext, opts: PopupOptions = {}): Popups {
  const host = createHost(ctx, opts)
  const playlistPicker = createPlaylistPicker(host)
  const toast = createToasts(host)
  let leader: (() => void) | undefined
  return {
    search: () => openSearch(host),
    playlistPicker,
    options: (media, play) => openOptions(host, media, play),
    help: () => openHelp(host),
    pinMix: () => openPinMix(host),
    palette: () => openPalette(host),
    settings: () => openSettings(host),
    themes: () => openThemes(host),
    toast,
    mountLeaderMenu: () => void (leader ??= mountLeader(host)),
    isOpen: host.isOpen,
  }
}

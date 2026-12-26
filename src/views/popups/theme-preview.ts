/** Preview themes in the order asked for, never an older one after a newer. */
import { resolveTheme } from "../../config/theme"
import type { Host } from "./host"

export function themePreviewer(host: Host) {
  const { settings } = host.ctx
  let latest = 0
  return {
    show(theme: string): void {
      const own = ++latest
      // Loading first means the app's own load of it is quick, so results cannot overtake.
      void resolveTheme({ theme, background: settings.current().background })
        .catch(() => undefined)
        .then(() => {
          if (own === latest) settings.preview({ theme })
        })
    },
    cancel: () => void latest++,
  }
}

/** spozy: a blazing fast, vim-friendly Spotify player for your terminal, powered by Spotify Soloist. */
import { createApp, type App, type AppDeps } from "./views/app"

export type { App, AppDeps }

/** Start the app. Without injected dependencies it uses the real account and Soloist. */
export function runApp(deps: AppDeps = {}): Promise<App> {
  return createApp(deps)
}

// Not awaited: main imports this module back.
if (import.meta.main) void import("./main")

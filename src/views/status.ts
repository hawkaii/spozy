/** What to say when there is no song to show. */
import type { ConnectionState } from "../contracts"

export type Status = { busy: boolean; bad: boolean; title: string; hint: string }

export function connectionStatus(connection: ConnectionState, loggedIn: boolean, device: string): Status | undefined {
  const status = (title: string, hint = "", busy = false, bad = false) => ({ title, hint, busy, bad })
  switch (connection.status) {
    case "connecting":
      return status("Connecting to Soloist…", "", true)
    case "starting":
      return status("Starting Soloist…", "This takes a few seconds", true)
    case "reconnecting":
      return status("Reconnecting to Soloist…", `Attempt ${connection.attempt}`, true)
    case "unavailable":
      return status("Soloist is unavailable", connection.reason, false, true)
    default:
      if (loggedIn) return undefined
      return status("Not paired yet", `Play a song in Spotify on your phone, then pick “${device || "spozy"}” from its device list`)
  }
}

/** CLI: log in to the Spotify Web API (search, library, playlists). */
import { clientId, login } from "./auth"

if (!clientId()) {
  console.error(
    "No Spotify Client ID. Run spozy setup, or create an app at https://developer.spotify.com/dashboard\n" +
      `with redirect URI http://127.0.0.1:8989/login, then set SPOZY_CLIENT_ID or write\n` +
      `{"clientId":"..."} to ~/.config/spozy/config.json`,
  )
  process.exit(1)
}

const token = await login()
console.log(token ? "Logged in." : "Login declined or timed out.")
process.exit(token ? 0 : 1)

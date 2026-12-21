# spozy

A terminal music player for [Spotify Soloist](https://developer.spotify.com/personal/documentation/soloist).

Built with Bun and [`@zaly/tui`](https://github.com/folke/zaly/tree/main/packages/tui).

## Status

First functional version: search songs/artists/albums/playlists with the
Spotify Web API and play them through a running Soloist daemon over its local
WebSocket API, with now-playing and playback controls.

## Run

Start Soloist with the WebSocket API enabled:

```sh
soloist --device-name "Kitchen speaker" --api-key "$SOLOIST_API_KEY" --ws 127.0.0.1:9090
```

Then:

```sh
bun install
bun start
```

spozy discovers the endpoint from `ws.addr` / `ws.port` in the Soloist data
directory (`~/.local/share/soloist`, or set `SOLOIST_DATA_DIR`).

## Spotify login (for search)

Search uses the Spotify Web API. Register an app at
<https://developer.spotify.com/dashboard> with the redirect URI
`http://127.0.0.1:8989/login`, then either:

```sh
export SPOZY_CLIENT_ID=your_client_id
bun run src/login.ts
```

or write `{"clientId":"..."}` to `~/.config/spozy/config.json` and run
`bun run src/login.ts`. The token is stored at `~/.local/state/spozy/token.json`.

## Keys

| Key   | Action                       |
| ----- | ---------------------------- |
| /     | open search                  |
| space | play/pause                   |
| n     | next track                   |
| p     | previous                     |
| ↑ ↓   | move in search results       |
| enter | play the highlighted result  |
| esc   | close search                 |

## Type check

```sh
bun check
```

## Soloist (no Spotifast needed)

spozy starts its own Soloist automatically using:

- the Soloist binary Spotifast downloaded (`~/.local/state/spotifast/soloist/builds/<digest>/soloist`) or a `soloist` on `PATH`
- the Soloist API key at `~/.config/spozy/soloist-key` (or `$SPOZY_SOLOIST_KEY`)
- data dir `~/.local/share/soloist` (holds the stored Spotify session)

If the data dir has no stored session yet, pair once:

```sh
~/.local/share/soloist/... # or run `bun run start-soloist` and choose "spozy" in the Spotify app
```

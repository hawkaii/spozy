# spozy

A terminal music player for [Spotify Soloist](https://developer.spotify.com/personal/documentation/soloist).

Built with Bun and [`@zaly/tui`](https://github.com/folke/zaly/tree/main/packages/tui).

## Status

Prototype: connects to a running Soloist daemon over its local WebSocket API
and shows now-playing + playback controls.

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

## Keys

| Key   | Action      |
| ----- | ----------- |
| space | play/pause  |
| n     | next track  |
| p     | previous    |

## Type check

```sh
bun check
```

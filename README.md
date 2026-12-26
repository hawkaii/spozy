# spozy

A full-screen, keyboard-first music player for [Spotify Soloist](https://developer.spotify.com/documentation/soloist).

Built with Bun and [`@zaly/tui`](https://github.com/folke/zaly/tree/main/packages/tui).

## Try it

```sh
bun install
bun run demo    # made-up music, no account needed
bun start       # your own Spotify
```

`bun start --mini` shows only the player and leaves your scrollback alone.

## Spotify login

Search, your library and playlists use the Spotify Web API. Spotify Premium is required.

1. Create an app at <https://developer.spotify.com/dashboard> with the redirect URI `http://127.0.0.1:8989/login`.
2. Put `{"clientId":"..."}` in `~/.config/spozy/config.json`, or set `SPOZY_CLIENT_ID`.
3. Run `bun run login`.

Log in again after updating from an older version: adding to playlists needs new permissions.

## Keys

Press `?` for the full list, or `space` to see what can follow it.

| Key | Action |
| --- | --- |
| `enter` `a` `A` `v` | play, add to queue, add to playlist, mark |
| `j` `k` `g g` `G` | move in lists |
| `tab` `ctrl-o` | next pane, go back |
| `o` | options for a song: view its album or artist, copy its link |
| `P` | play the whole artist, album or playlist you opened |
| `p` `n` `N` | pause, next, previous |
| `h` `l` `+` `-` | seek, volume |
| `s` `r` | shuffle, repeat |
| `/` `:` `q` | search, commands, quit (the music keeps playing) |
| `space` then `t` `s` `y` `Z` `o` | themes, settings, lyrics, zen mode, playing song options |

In search, `tab` and `shift-tab` filter by songs, artists, albums or playlists.
`esc` moves from typing to the results, where the song keys work.

## Settings

Change everything with `space` `s`. It is saved to `~/.config/spozy/config.json`:

```json
{
  "$schema": "https://raw.githubusercontent.com/hawkaii/spozy/main/schemas/config.schema.json",
  "theme": "album-art",
  "background": "transparent",
  "layout": { "panes": ["library", "main", "queue"], "player": "bottom" },
  "keys": { "song.queue": ["e"] }
}
```

The box above the queue shows the cover and details of the row you are on. Turn it off with `"layout": { "details": false }`.

Your own themes go in `~/.config/spozy/themes/`. The font belongs to your terminal.
Cover art needs a terminal with the Kitty graphics protocol, such as Ghostty or Kitty.

## Development

```sh
bun test
bun check
bun test/e2e/shot.ts 120x34 --playing space   # print a screen as text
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

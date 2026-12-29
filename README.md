# spozy

<img src="docs/media/logo.svg" width="300" alt="spozy, with a sleepy cat in headphones for the o" />

A fast, vim-friendly Spotify player for your terminal, powered by Spotify Soloist.

![spozy playing a song: the space menu, synced lyrics, song options, search and live theme switching](docs/media/demo.webp)

It has your library, playlists, search, queue, lyrics, cover art and themes, and plays through
[Spotify Soloist](https://developer.spotify.com/documentation/soloist), Spotify's own background player.

You need **Spotify Premium**, and Linux or a Mac with Apple Silicon.

## Install

```sh
curl -fsSL https://raw.githubusercontent.com/hawkaii/spozy/main/install.sh | sh
spozy setup    # once: gets Soloist, saves your keys, logs you in
spozy          # play
```

Later, `spozy update` gets the newest version. The [setup guide](docs/setup.md) explains every step and fixes common problems.

Just looking? `spozy --demo` runs with made-up music and needs no account.
`spozy --mini` shows only the player and leaves your scrollback alone.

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

You need [Bun](https://bun.com) 1.5 or newer.

```sh
bun install
bun run demo      # made-up music
bun start         # your own Spotify
bun test
bun check
bun test/e2e/shot.ts 120x34 --playing space   # print a screen as text
```

To release, set `version` in `package.json`, commit, then push a matching tag such as `v0.2.0`.
GitHub runs the tests, builds each platform and publishes the release.

Built with [`@zaly/tui`](https://github.com/folke/zaly/tree/main/packages/tui). Not made by or connected to Spotify.

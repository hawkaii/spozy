# spozy

<img src="docs/media/logo.svg" width="300" alt="spozy, with a sleepy cat in headphones for the o" />

Blazing fast, vim-friendly Spotify player for your terminal, powered by Spotify Soloist.

![spozy playing a song: the space menu, synced lyrics, song options, search and live theme switching](docs/media/demo.webp)

It has your library, playlists, search, queue, lyrics, cover art and themes, and plays through
[Spotify Soloist](https://developer.spotify.com/documentation/soloist), Spotify's own background player.

[Install](#install) · [Set up](#set-up) · [If something is wrong](#if-something-is-wrong) · [Keys](#keys) · [Settings](#settings)

## Install

You need **Spotify Premium**, and Linux (x64 or arm64) or a Mac with Apple Silicon and macOS 13 or newer.

```sh
curl -fsSL https://raw.githubusercontent.com/hawkaii/spozy/main/install.sh | sh
```

It needs no administrator password, and there is nothing else to install first.
If your shell cannot find `spozy` afterwards, add this to `~/.zshrc` or `~/.bashrc` and open a new terminal:

```sh
export PATH="$HOME/.local/bin:$PATH"
```

To update later, run `spozy update`.

## Set up

You do this once. Run:

```sh
spozy setup
```

It downloads Soloist from Spotify, then asks for two things from your Spotify developer dashboard.
You are not building anything: this is how Spotify lets you use your own player.

1. **Open the developer dashboard.** Log in at [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard)
   with your normal Spotify Premium account, and accept the developer terms if asked.
   There is no separate account to create and nothing extra to pay.
2. **Get a Soloist API key.** Open the [Soloist page](https://developer.spotify.com/dashboard/soloist) of the dashboard,
   generate a key and paste it into the terminal. It stays hidden as you paste. Keep it private.
3. **Get a Client ID.** Back on the dashboard, choose **Create app**.
   Any name and description will do. Tick **Web API**, and add exactly this redirect URI:

   ```
   http://127.0.0.1:8989/login
   ```

   Accept the terms and save, then copy the app's **Client ID** into the terminal. You do not need the client secret.
4. **Log in.** Your browser opens. Accept, then return to the terminal.
5. **Connect the player.** Start `spozy` and leave it open. In the Spotify app on the same network, logged in to the
   same account, play a song, open the device list and pick **spozy**.

That's it: the music now plays through spozy. Press `/` to search, `space` for the menu and `?` for every key.

If you stop halfway, run `spozy setup` again. It skips what is already done.

### If something is wrong

| You see | Do this |
| --- | --- |
| spozy is not in the device list | Keep spozy open and use the same network on both devices, without a VPN or guest Wi-Fi. A firewall can hide it too |
| Invalid redirect URI | It must be exactly `http://127.0.0.1:8989/login`, not `localhost` |
| Not logged in | `spozy login` |
| Soloist has expired (each version lasts 90 days) | `spozy update-soloist`, then `pkill -x soloist` and start spozy again |

The [setup guide](docs/setup.md) covers more problems, where files are kept and how to uninstall.

### Try it first

`spozy --demo` runs with made-up music and needs no account.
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

To release, raise `version` in `package.json` in a pull request. When it is merged,
GitHub runs the tests, builds each platform and publishes the release.

Built with [`@zaly/tui`](https://github.com/folke/zaly/tree/main/packages/tui). Not made by or connected to Spotify.

[MIT licence](LICENSE). Soloist is Spotify's own software, under their terms.

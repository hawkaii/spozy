# Setup guide

## What you need

| | |
| --- | --- |
| Account | Spotify Premium |
| Computer | Linux (x64 or arm64), or a Mac with Apple Silicon and macOS 13 or newer |
| Sound on Linux | PipeWire (recommended) or PulseAudio |
| Terminal | Any modern one. Cover art needs the Kitty graphics protocol: Ghostty, Kitty or WezTerm |
| For pairing | The Spotify app on a phone or computer on the same network |

There is no Windows version. The Mac version is new and has had little testing.

## 1. Install spozy

```sh
curl -fsSL https://raw.githubusercontent.com/hawkaii/spozy/main/install.sh | sh
```

This checks the download, puts the app in `~/.local/share/spozy-app` and links it as `~/.local/bin/spozy`.
Bun and all libraries are included. If your shell cannot find `spozy`, add this to `~/.zshrc` or `~/.bashrc`:

```sh
export PATH="$HOME/.local/bin:$PATH"
```

## 2. Run `spozy setup`

It skips whatever is already done, so you can run it again at any time.
For the Spotify dashboard, log in with your normal Premium account and accept the developer terms if asked. There is no separate account to create.

1. **Soloist.** Downloaded straight from Spotify.
2. **Soloist API key.** Open the [Spotify dashboard](https://developer.spotify.com/dashboard), choose *Spotify Soloist API Key*, generate a key and paste it. The key is personal: never share it.
3. **Client ID**, for search, library and playlists. On the same dashboard create an app, tick *Web API*, and set the redirect URI to exactly `http://127.0.0.1:8989/login`. Paste the app's Client ID. You do not need the client secret.
4. **Log in.** Your browser opens. Accept, then return to the terminal.

## 3. Pair the player

Logging in and pairing are separate. Logging in lets spozy read your library; pairing lets Soloist play sound.

1. Start `spozy`.
2. In the Spotify app on the same network, play a song.
3. Open the device list and pick **spozy**.

You only do this once.

## Updating

- **spozy:** run `spozy update` (from 0.3.0 on), or the install line again. Add `SPOZY_VERSION=v0.3.0` before `sh` for a specific version.
- **Soloist:** each build stops working 90 days after its build date. Run `spozy update-soloist`, stop the old one (below) and start spozy again.

## Stopping the music

Soloist runs in the background, so music continues after you quit spozy. Press `p` before `q` to pause it.
To stop Soloist completely:

```sh
pkill -x soloist
```

## Problems

| You see | Do this |
| --- | --- |
| Soloist is not installed, or no API key | `spozy setup` |
| Not logged in, or Spotify did not allow that | `spozy login` |
| The player is not paired yet | Follow step 3 |
| spozy is missing from the device list | Put both devices on the same network, without a VPN or guest Wi-Fi, and keep spozy open |
| The browser says the redirect URI is invalid | It must be exactly `http://127.0.0.1:8989/login`, not `localhost` |
| Soloist has expired | `spozy update-soloist`, then stop the old one |
| It plays but there is no sound | Check the volume with `+`, and that PipeWire or PulseAudio is running |
| No cover art | Use Ghostty, Kitty or WezTerm. tmux may block pictures |

## Files

| Path | What |
| --- | --- |
| `~/.config/spozy/config.json` | Settings and Client ID |
| `~/.config/spozy/soloist-key` | Soloist API key (private) |
| `~/.config/spozy/themes/` | Your own themes |
| `~/.local/state/spozy/` | Spotify login (private) and Soloist builds |
| `~/.local/share/soloist/` | Pairing (private) |
| `~/.cache/spozy/` | Covers and lyrics |

`SPOZY_CLIENT_ID` and `SPOZY_SOLOIST_KEY` can be used instead of the saved values.

To uninstall, stop Soloist and delete these paths, `~/.local/share/spozy-app` and `~/.local/bin/spozy`.

## Run from source

Needs [Bun](https://bun.com) 1.5 or newer.

```sh
git clone https://github.com/hawkaii/spozy
cd spozy
bun install
bun run setup
bun start
```

## Dependencies

| Library | Used for | Licence |
| --- | --- | --- |
| [`@zaly/tui`](https://github.com/folke/zaly) | Drawing the interface | MIT |
| [`sharp`](https://sharp.pixelplumbing.com) | Resizing covers | Apache-2.0 |
| [`node-vibrant`](https://github.com/Vibrant-Colors/node-vibrant) | Theme colours from covers | MIT |
| [`culori`](https://culorijs.org) | Colour maths | MIT |
| [`animejs`](https://animejs.com) | Animation | MIT |
| [`zod`](https://zod.dev) | Checking settings | MIT |

Releases also contain [Bun](https://bun.com), and `THIRD-PARTY.txt` with the licences.
Soloist is not included: Spotify asks that everyone download it from [their page](https://developer.spotify.com/documentation/soloist/reference/downloads-and-updates).

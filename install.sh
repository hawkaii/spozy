#!/bin/sh
# Install or update spozy: https://github.com/hawkaii/spozy
#   curl -fsSL https://raw.githubusercontent.com/hawkaii/spozy/main/install.sh | sh
# SPOZY_VERSION=v0.2.0 picks a version. SPOZY_BASE_URL is for testing.
set -eu

main() {
  repo=https://github.com/hawkaii/spozy
  data=${XDG_DATA_HOME:-$HOME/.local/share}/spozy-app
  bin=$HOME/.local/bin

  case $(uname -s) in
    Linux) os=linux ;;
    Darwin) os=darwin ;;
    *) fail "spozy runs on Linux and macOS." ;;
  esac
  case $(uname -m) in
    x86_64 | amd64) arch=x64 ;;
    aarch64 | arm64) arch=arm64 ;;
    *) fail "there is no spozy build for $(uname -m)." ;;
  esac
  [ "$os-$arch" != darwin-x64 ] || fail "Soloist needs a Mac with Apple Silicon."

  name=spozy-$os-$arch
  if [ -n "${SPOZY_BASE_URL:-}" ]; then base=$SPOZY_BASE_URL
  elif [ -n "${SPOZY_VERSION:-}" ]; then base=$repo/releases/download/$SPOZY_VERSION
  else base=$repo/releases/latest/download
  fi

  temp=$(mktemp -d)
  trap 'rm -rf "$temp"' EXIT
  echo "Downloading $name…"
  curl -fsSL -o "$temp/$name.tar.gz" "$base/$name.tar.gz" || fail "could not download $base/$name.tar.gz"
  curl -fsSL -o "$temp/SHA256SUMS" "$base/SHA256SUMS" || fail "could not download the checksums."

  want=$(awk -v f="$name.tar.gz" '$2 == f { print $1 }' "$temp/SHA256SUMS")
  if command -v sha256sum >/dev/null; then got=$(sha256sum "$temp/$name.tar.gz" | cut -d' ' -f1)
  else got=$(shasum -a 256 "$temp/$name.tar.gz" | cut -d' ' -f1)
  fi
  [ -n "$want" ] && [ "$want" = "$got" ] || fail "the download is damaged: its checksum does not match."

  tar -xzf "$temp/$name.tar.gz" -C "$temp"
  version=$("$temp/$name/bin/spozy" --version) || fail "the downloaded spozy does not run on this computer."

  mkdir -p "$data" "$bin"
  if [ -e "$bin/spozy" ] && [ ! -h "$bin/spozy" ]; then fail "$bin/spozy exists and is not ours. Move it away first."; fi
  # An earlier update was cut off between the two renames below: put that version back.
  if [ ! -d "$data/current" ] && [ -d "$data/previous" ]; then mv "$data/previous" "$data/current"; fi
  # Copying from the temp folder can fail halfway, on a full disk for one. Do it before touching what works.
  rm -rf "$data/previous" "$data/new"
  if ! mv "$temp/$name" "$data/new"; then
    rm -rf "$data/new"
    fail "could not copy the new version to $data. Is the disk full?"
  fi
  [ ! -d "$data/current" ] || mv "$data/current" "$data/previous"
  if ! mv "$data/new" "$data/current"; then
    [ ! -d "$data/previous" ] || mv "$data/previous" "$data/current"
    fail "could not put the new version in place."
  fi
  rm -rf "$data/previous"
  ln -sf "$data/current/bin/spozy" "$bin/spozy"

  echo "Installed $version."
  case :$PATH: in
    *:"$bin":*) echo "First time? Run: spozy setup" ;;
    *) echo "Add $bin to your PATH, then run: spozy setup" ;;
  esac
}

fail() {
  echo "spozy: $1" >&2
  exit 1
}

# Called last, so a download cut short runs nothing.
main

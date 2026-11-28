#!/bin/bash
# Installs (or reinstalls) the latest mydraw release on an Apple Silicon Mac:
#
#   curl -fsSL https://raw.githubusercontent.com/e280l132/mydraw/main/install.sh | bash
#
# mydraw has no Apple signature, so a DMG downloaded by a browser is quarantined and Gatekeeper
# refuses to open the app. Files downloaded by curl carry no quarantine flag, so this script can
# install it without the "Open Anyway" dance:
#   1. reads the latest release from GitHub, downloads the DMG and its .sha256, checks the hash
#   2. copies mydraw.app to /Applications (if you may write there) or ~/Applications (no password)
#   3. clears the quarantine flag from the copy (macOS keeps com.apple.provenance; it does not block)
#   4. links ~/.local/bin/mydraw to the app's command (never replaces another file)
#   5. opens mydraw; its Set up window offers to connect Claude Code
# Later versions come through the app's own updater (Help -> Check for Updates...).
#
# Test overrides: MYDRAW_DMG (a local DMG, no download), MYDRAW_RELEASE_API (instead of
# https://api.github.com), MYDRAW_INSTALL_DIR (target folder), MYDRAW_NO_OPEN=1, MYDRAW_USER_DATA.
set -euo pipefail

REPO="e280l132/mydraw"
BUNDLE_ID="dev.mydraw.app"
API="${MYDRAW_RELEASE_API:-https://api.github.com}"
API="${API%/}"
# HTTPS only, except against a test server.
PROTO="=https"
[ -n "${MYDRAW_RELEASE_API:-}" ] && PROTO="=https,http"

say() { printf '%s\n' "$*"; }
fail() {
  printf 'mydraw install: %s\n' "$*" >&2
  exit 1
}

[ "$(uname -s)" = "Darwin" ] || fail "mydraw runs on macOS only."
[ "$(uname -m)" = "arm64" ] || fail "mydraw is built for Apple Silicon (arm64) Macs only."

# --- refuse while mydraw runs (it would keep the old code; macOS may hold its files) ---------------
user_data="${MYDRAW_USER_DATA:-$HOME/Library/Application Support/mydraw}"
if [ -f "$user_data/control.json" ]; then
  pid="$(plutil -extract pid raw -o - "$user_data/control.json" 2>/dev/null || true)"
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
    fail "mydraw is running (pid $pid). Quit it (Cmd-Q), then run this again."
  fi
fi

work="$(mktemp -d "${TMPDIR:-/tmp}/mydraw-install.XXXXXX")"
mount="$work/mnt"
cleanup() {
  if [ -d "$mount" ]; then hdiutil detach -quiet -force "$mount" >/dev/null 2>&1 || true; fi
  rm -rf "$work"
}
trap cleanup EXIT

# --- 1. the DMG ------------------------------------------------------------------------------------
if [ -n "${MYDRAW_DMG:-}" ]; then
  [ -f "$MYDRAW_DMG" ] || fail "MYDRAW_DMG: $MYDRAW_DMG not found."
  dmg="$MYDRAW_DMG"
  say "Installing from $dmg"
else
  say "Looking up the latest mydraw release..."
  release="$work/release.json"
  curl -fsSL --proto "$PROTO" -H "Accept: application/vnd.github+json" "$API/repos/$REPO/releases/latest" -o "$release" ||
    fail "could not read the latest release from GitHub."
  tag="$(plutil -extract tag_name raw -o - "$release" 2>/dev/null)" || fail "the release has no tag."
  version="${tag#v}"
  dmg_name="mydraw-$version-arm64.dmg"
  dmg_url=""
  sha_url=""
  i=0
  while name="$(plutil -extract "assets.$i.name" raw -o - "$release" 2>/dev/null)"; do
    url="$(plutil -extract "assets.$i.browser_download_url" raw -o - "$release")"
    [ "$name" = "$dmg_name" ] && dmg_url="$url"
    [ "$name" = "$dmg_name.sha256" ] && sha_url="$url"
    i=$((i + 1))
  done
  [ -n "$dmg_url" ] && [ -n "$sha_url" ] || fail "release $tag has no $dmg_name with its .sha256."

  say "Downloading mydraw $version..."
  dmg="$work/$dmg_name"
  curl -fL --progress-bar --proto "$PROTO" "$dmg_url" -o "$dmg" || fail "download failed."
  curl -fsSL --proto "$PROTO" "$sha_url" -o "$work/dmg.sha256" || fail "checksum download failed."
  expected="$(awk '{print tolower($1); exit}' "$work/dmg.sha256")"
  actual="$(shasum -a 256 "$dmg" | awk '{print $1}')"
  [[ "$expected" =~ ^[0-9a-f]{64}$ ]] || fail "the release checksum file is not readable."
  [ "$expected" = "$actual" ] || fail "the download is damaged (checksum mismatch). Try again."
  say "Checksum OK."
fi

# --- 2. where to install ---------------------------------------------------------------------------
if [ -n "${MYDRAW_INSTALL_DIR:-}" ]; then
  dest_dir="${MYDRAW_INSTALL_DIR%/}"
  other_dir=""
elif [ -w /Applications ]; then
  dest_dir="/Applications"
  other_dir="$HOME/Applications"
else
  dest_dir="$HOME/Applications"
  other_dir="/Applications"
fi
mkdir -p "$dest_dir" || fail "can't create $dest_dir."
[ -w "$dest_dir" ] || fail "can't write to $dest_dir."
dest="$dest_dir/mydraw.app"

if [ -e "$dest" ]; then
  id="$(/usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" "$dest/Contents/Info.plist" 2>/dev/null || true)"
  [ "$id" = "$BUNDLE_ID" ] || fail "$dest exists and is not mydraw. Move it away, then run this again."
fi

# --- 3. copy ---------------------------------------------------------------------------------------
mkdir "$mount"
hdiutil attach -quiet -nobrowse -readonly -noautoopen -mountpoint "$mount" "$dmg" || fail "could not open the disk image."
src="$mount/mydraw.app"
[ -d "$src" ] || fail "the disk image holds no mydraw.app."
src_id="$(/usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" "$src/Contents/Info.plist" 2>/dev/null || true)"
[ "$src_id" = "$BUNDLE_ID" ] || fail "the disk image's app is not mydraw."
new_version="$(/usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" "$src/Contents/Info.plist")"

staging="$dest_dir/.mydraw-install.app"
rm -rf "$staging"
ditto "$src" "$staging"
hdiutil detach -quiet -force "$mount" >/dev/null 2>&1 || true
rmdir "$mount" 2>/dev/null || true
xattr -cr "$staging" 2>/dev/null || true
codesign --verify --deep --strict "$staging" 2>/dev/null || {
  rm -rf "$staging"
  fail "the app's signature does not verify."
}
rm -rf "$dest"
mv "$staging" "$dest"
say "Installed mydraw $new_version in $dest"
if [ -n "$other_dir" ] && [ -e "$other_dir/mydraw.app" ]; then
  say "Note: another copy is in $other_dir/mydraw.app. Delete it so you don't open the old one."
fi

# --- 4. the mydraw command -------------------------------------------------------------------------
bin_dir="$HOME/.local/bin"
link="$bin_dir/mydraw"
wrapper="$dest/Contents/Resources/bin/mydraw"
mkdir -p "$bin_dir"
if [ -L "$link" ]; then
  current="$(readlink "$link")"
  if [[ "$current" == *.app/Contents/Resources/bin/mydraw ]]; then
    ln -sfn "$wrapper" "$link"
    say "Linked $link -> $wrapper"
  else
    say "Not touching $link: it links to $current, not to a mydraw app."
  fi
elif [ -e "$link" ]; then
  say "Not touching $link: it is a file, not a link to mydraw."
else
  ln -s "$wrapper" "$link"
  say "Linked $link -> $wrapper"
fi
case ":$PATH:" in
  *":$bin_dir:"*) ;;
  *) say "Add $bin_dir to your PATH to use the mydraw command (e.g. in ~/.zshrc: export PATH=\"\$HOME/.local/bin:\$PATH\")." ;;
esac

# --- 5. open ---------------------------------------------------------------------------------------
if [ -z "${MYDRAW_NO_OPEN:-}" ]; then
  open "$dest"
  say "mydraw is opening. Its Set up window can connect Claude Code."
fi
say "Updates arrive inside the app (Help -> Check for Updates...)."

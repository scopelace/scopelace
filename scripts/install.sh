#!/bin/sh
# ScopeLace one-line installer for macOS and Linux.
#
#   curl -fsSL https://github.com/<owner>/scopelace/releases/latest/download/install.sh | sh
#   sh install.sh --from scopelace-1.0.0-linux-x64.tar.gz     install a bundle you already downloaded
#
# What it does, and nothing else:
#   1. downloads the release bundle for this computer and its .sha256 from the
#      project's GitHub releases (or takes the file you give with --from),
#   2. refuses it unless the SHA-256 matches,
#   3. unpacks it into ~/.scopelace/<version> (Node.js is inside the bundle),
#   4. writes small `scopelace` and `scopelace-mcp` commands into ~/.local/bin.
# No sudo, no system packages, no services. Your data lives in ~/.scopelace/data
# and survives updates. Uninstall: delete ~/.scopelace and ~/.local/bin/scopelace*.
set -eu

REPO="${SCOPELACE_REPO:-<owner>/scopelace}"
HOME_DIR="${SCOPELACE_HOME:-$HOME/.scopelace}"
BIN_DIR="${SCOPELACE_BIN:-$HOME/.local/bin}"
FROM=""
VERSION="${SCOPELACE_VERSION:-latest}"
while [ $# -gt 0 ]; do
  case "$1" in
    --from) FROM="$2"; shift 2 ;;
    --version) VERSION="$2"; shift 2 ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

say() { printf '\033[1m%s\033[0m\n' "$*"; }
die() { printf '\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

case "$(uname -s)" in
  Darwin) OS=macos ;;
  Linux) OS=linux ;;
  *) die "This installer is for macOS and Linux. On Windows use install.ps1." ;;
esac
case "$(uname -m)" in
  arm64|aarch64) ARCH=arm64 ;;
  x86_64|amd64) ARCH=x64 ;;
  *) die "No bundle for $(uname -m). Install from source: docs/install.md" ;;
esac

sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

if [ -n "$FROM" ]; then
  [ -f "$FROM" ] || die "No such file: $FROM"
  ARCHIVE="$TMP/$(basename "$FROM")"
  cp "$FROM" "$ARCHIVE"
  [ -f "$FROM.sha256" ] && cp "$FROM.sha256" "$ARCHIVE.sha256"
else
  case "$REPO" in *"<owner>"*) die "This copy of the installer has no repository set. Use the one from the release page, or SCOPELACE_REPO=owner/name." ;; esac
  command -v curl >/dev/null || die "curl is missing."
  if [ "$VERSION" = latest ]; then
    TAG=$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest" | sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p' | head -1)
    [ -n "$TAG" ] || die "Could not find the latest release of $REPO."
  else
    TAG="v${VERSION#v}"
  fi
  NAME="scopelace-${TAG#v}-$OS-$ARCH.tar.gz"
  say "Downloading $NAME ($TAG)"
  BASE="https://github.com/$REPO/releases/download/$TAG"
  ARCHIVE="$TMP/$NAME"
  curl -fL --progress-bar -o "$ARCHIVE" "$BASE/$NAME" || die "No bundle for $OS-$ARCH in $TAG. Install from source: docs/install.md"
  curl -fsSL -o "$ARCHIVE.sha256" "$BASE/$NAME.sha256" || die "The release has no checksum for $NAME; not installing it."
fi

# The checksum is required: a download that does not match is never unpacked.
[ -f "$ARCHIVE.sha256" ] || die "No $(basename "$ARCHIVE").sha256 next to the file; not installing it."
WANT=$(cut -d' ' -f1 < "$ARCHIVE.sha256")
GOT=$(sha256 "$ARCHIVE")
[ "$WANT" = "$GOT" ] || die "Checksum mismatch for $(basename "$ARCHIVE"): expected $WANT, got $GOT. Not installing."
say "Checksum OK ($GOT)"

# macOS marks a file downloaded with a browser as "quarantined", and unpacking passes the mark to
# every file. ScopeLace's parts are not signed by an Apple-registered developer yet, so macOS would
# refuse to load its database module and warn that it "could not verify it is free of malware".
# The checksum above has just confirmed the file is the one published, so the mark is removed.
if [ "$(uname -s)" = "Darwin" ] && xattr -p com.apple.quarantine "$ARCHIVE" >/dev/null 2>&1; then
  xattr -d com.apple.quarantine "$ARCHIVE" 2>/dev/null || true
  say "Removed the macOS download mark (the checksum matched), so macOS does not block ScopeLace's own files."
fi

DIR_NAME=$(basename "$ARCHIVE" .tar.gz)
mkdir -p "$HOME_DIR" "$HOME_DIR/data" "$BIN_DIR"
rm -rf "$HOME_DIR/$DIR_NAME"
umask 077
tar -xzf "$ARCHIVE" -C "$HOME_DIR"
# Also when the archive was unpacked before (Finder passes the mark on too).
[ "$(uname -s)" = "Darwin" ] && xattr -dr com.apple.quarantine "$HOME_DIR/$DIR_NAME" 2>/dev/null || true
chmod 700 "$HOME_DIR" "$HOME_DIR/data" 2>/dev/null || true
[ -x "$HOME_DIR/$DIR_NAME/scopelace" ] || die "The bundle does not contain a launcher; not installing."
ln -sfn "$HOME_DIR/$DIR_NAME" "$HOME_DIR/current"

cat > "$BIN_DIR/scopelace" <<EOF
#!/bin/sh
# Starts the installed ScopeLace on http://127.0.0.1:8765 (Ctrl+C stops).
export SCOPELACE_DATA_DIR="\${SCOPELACE_DATA_DIR:-$HOME_DIR/data}"
exec "$HOME_DIR/current/scopelace" "\$@"
EOF
chmod 755 "$BIN_DIR/scopelace"
cat > "$BIN_DIR/scopelace-mcp" <<EOF
#!/bin/sh
# ScopeLace's read-only MCP server for AI clients; needs SCOPELACE_KEY (Settings → Command line).
exec "$HOME_DIR/current/runtime/node" "$HOME_DIR/current/scopelace-mcp.mjs" "\$@"
EOF
chmod 755 "$BIN_DIR/scopelace-mcp"

say "Installed $DIR_NAME"
echo "  Start:     scopelace        then open http://127.0.0.1:8765"
echo "  Data:      $HOME_DIR/data (kept across updates)"
echo "  AI client: scopelace-mcp (read-only MCP server; see Settings → Command line)"
echo "  Uninstall: rm -rf $HOME_DIR $BIN_DIR/scopelace $BIN_DIR/scopelace-mcp"
case ":$PATH:" in *":$BIN_DIR:"*) ;; *) echo "  Note: $BIN_DIR is not on your PATH. Add it, or run $BIN_DIR/scopelace" ;; esac

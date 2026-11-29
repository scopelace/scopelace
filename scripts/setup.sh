#!/usr/bin/env bash
# ScopeLace setup for macOS and Linux.
#
#   ./scripts/setup.sh            check, install dependencies, build, run preflight
#   ./scripts/setup.sh --browser  also download Chromium for the lab recorders and browser tests
#
# It installs only what lives inside this folder (npm packages) and, if
# missing, pnpm through npm. It never installs system software on its own:
# when Node.js is missing or too old it prints the command for your system.
set -euo pipefail
# No "update available" or funding notices from npm and pnpm during setup: they read like errors to a new user.
export npm_config_update_notifier=false npm_config_fund=false npm_config_audit=false
cd "$(dirname "$0")/.."

NEED_NODE=22
PNPM_VERSION=$(sed -n 's/.*"packageManager": "pnpm@\([0-9.]*\)".*/\1/p' package.json)
WITH_BROWSER=0
for a in "$@"; do [ "$a" = "--browser" ] && WITH_BROWSER=1; done

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

node_hint() {
  case "$(uname -s)" in
    Darwin) echo "  brew install fnm && fnm install 24 && fnm default 24   (Homebrew: https://brew.sh)" ;;
    Linux)  echo "  curl -fsSL https://fnm.vercel.app/install | bash   # then open a new terminal"
            echo "  fnm install 24 && fnm default 24" ;;
  esac
  echo "  (or download Node.js 24 LTS from https://nodejs.org)"
}

say "1/5  Tools"
command -v git >/dev/null || die "git is missing. macOS: xcode-select --install · Ubuntu/Debian: sudo apt install git · Fedora: sudo dnf install git"
if ! command -v node >/dev/null; then
  echo "Node.js is not installed. Install Node.js $NEED_NODE or newer:"; node_hint; exit 1
fi
NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
if [ "$NODE_MAJOR" -lt "$NEED_NODE" ]; then
  echo "Node.js $(node -v) is too old; ScopeLace needs $NEED_NODE or newer:"; node_hint; exit 1
fi
echo "git $(git --version | cut -d' ' -f3) · node $(node -v)"

say "2/5  pnpm $PNPM_VERSION"
if ! command -v pnpm >/dev/null; then
  echo "Installing pnpm $PNPM_VERSION with npm (Node.js 25+ no longer ships corepack)…"
  npm install --global "pnpm@$PNPM_VERSION" || die "Could not install pnpm. Try: sudo npm install --global pnpm@$PNPM_VERSION"
fi
echo "pnpm $(pnpm -v)"

# pnpm runs each package's scripts in a background process group. A step that
# touches the terminal (Prisma checks it) is then stopped by the system and
# waits forever, so nothing here reads from the keyboard: input is /dev/null.
say "3/5  Dependencies"
pnpm install --frozen-lockfile < /dev/null

say "4/5  Build"
pnpm build < /dev/null

if [ "$WITH_BROWSER" = 1 ]; then
  say "     Chromium for the lab recorders and browser tests"
  if [ "$(uname -s)" = Linux ]; then pnpm exec playwright install --with-deps chromium; else pnpm exec playwright install chromium; fi
fi

say "5/5  Preflight"
pnpm preflight < /dev/null || true

say "Done. Start it with:"
echo "  pnpm start          # ScopeLace on http://127.0.0.1:8765"
echo "  pnpm start --lab    # plus ShopLab :4100, TeamBoard :4200, GraphLab :4300, WalletLab :4400, FileHub :4500"

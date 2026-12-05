# Install ScopeLace

ScopeLace runs on **macOS** (Apple Silicon or Intel), **Linux** (Ubuntu,
Debian, Fedora, Arch and others) and **Windows 10/11**. It needs Node.js 22.12 or
newer (24 LTS recommended), pnpm 12 and Git; everything else is optional. Total time: about 10
minutes, most of it downloads.

## The quick way: one line

Each release has a ready-to-run bundle per platform (macOS arm64 and x64,
Linux x64 and arm64 where built, Windows x64) that includes Node.js: no Git,
no pnpm, no build.

```sh
# macOS / Linux
curl -fsSL https://github.com/scopelace/scopelace/releases/latest/download/install.sh | sh
```
```powershell
# Windows (PowerShell)
irm https://github.com/scopelace/scopelace/releases/latest/download/install.ps1 | iex
```

The installer downloads the bundle for your computer and its `.sha256`,
**refuses it unless the checksum matches**, unpacks it into `~/.scopelace`
(Windows: `%USERPROFILE%\.scopelace`) and adds a `scopelace` command
(`~/.local/bin`, or your user PATH on Windows). No sudo, no admin rights, no
services. Then run `scopelace` and open http://127.0.0.1:8765.

- **Update:** stop ScopeLace, then run the same line again. Your data in
  `~/.scopelace/data` stays. Settings has **Check for updates** (from 1.1.0).
- **Updating a bundle you unpacked by hand:** your data is in the `data` folder
  beside the old launcher. Stop ScopeLace, copy that folder into the new bundle,
  then start the new one. Keep the old folder until you have checked it.
- **A specific version:** `… | sh -s -- --version 1.0.0` (Windows: download
  `install.ps1` and run it with `-Version 1.0.0`).
- **A file you already downloaded:** `sh install.sh --from scopelace-<version>-linux-x64.tar.gz`
  (the `.sha256` must sit next to it).
- **Uninstall:** delete `~/.scopelace` and `~/.local/bin/scopelace`
  (Windows: `%USERPROFILE%\.scopelace`, and that `bin` folder from your PATH).

Prefer to read before you run? Download `install.sh` from the release page
first; it is about 100 lines. To prove a bundle was built by this
repository's release workflow: `gh attestation verify <file> --repo scopelace/scopelace`.

By hand: download the bundle and `SHA256SUMS`, check it
(`shasum -a 256 -c SHA256SUMS --ignore-missing`), unpack it anywhere and run
`./scopelace` (Windows: `scopelace.cmd`). Data then stays in the `data`
folder beside the launcher.

The bundle holds the answer keys of the practice labs but not the live lab
servers. To run the live labs, use the source copy and `pnpm start --lab`.

The rest of this page installs from source, for development or when there is
no release for your platform yet.

If you only want to practise on the built-in labs without internet afterwards,
read [offline-setup.md](offline-setup.md) after this page. For real programs
with tools in a separate VM, continue with [research-setup.md](research-setup.md).

## What you need

| Component | Needed for | Required |
| --- | --- | --- |
| Git | Getting the code | Yes |
| Node.js 22.12+ (24 LTS recommended) | Running ScopeLace | Yes |
| pnpm 12 | Installing and building (the setup script installs it) | Yes |
| Chromium for Playwright | Lab recorders and browser tests | Optional |
| [Ollama](https://ollama.com) + `qwen3:8b` | Local AI analysis (8 GB RAM free; 30B models need ~20 GB) | Optional |
| [Claude Code CLI](https://claude.ai) | Escalating an endpoint to Claude with your own subscription | Optional |
| A proxy: [Caido](https://caido.io), Burp, ZAP or mitmproxy | Capturing your own traffic | Optional (labs ship recorders) |
| Firefox | A separate research profile for proxied testing | Optional |
| [ntfy](https://ntfy.sh) app (iPhone/Android) | Phone notifications | Optional |

## macOS

```sh
# 1. Tools (skip what you have). Homebrew: https://brew.sh
xcode-select --install                       # Git
brew install fnm && fnm install 26 && fnm default 26
echo 'eval "$(fnm env --use-on-cd)"' >> ~/.zshrc && source ~/.zshrc

# 2. ScopeLace
git clone <repository-url> ~/scopelace && cd ~/scopelace
./scripts/setup.sh --browser                 # pnpm, dependencies, build, Chromium, preflight

# 3. Run
pnpm start --lab                             # http://127.0.0.1:8765 (+ labs on 4100–4500)
```

Optional extras:

```sh
brew install ollama && brew services start ollama && ollama pull qwen3:8b
curl -fsSL https://claude.ai/install.sh | bash      # Claude Code CLI, then run `claude` once to sign in
brew install --cask firefox                         # research browser; Caido: download from caido.io
```

## Linux (Ubuntu / Debian)

```sh
# 1. Tools
sudo apt update && sudo apt install -y git curl unzip
curl -fsSL https://fnm.vercel.app/install | bash && exec $SHELL
fnm install 26 && fnm default 26

# 2. ScopeLace
git clone <repository-url> ~/scopelace && cd ~/scopelace
./scripts/setup.sh --browser                 # --browser also installs Chromium's system libraries (asks for sudo)

# 3. Run
pnpm start --lab
```

Fedora: `sudo dnf install -y git curl unzip`. Arch: `sudo pacman -S git curl unzip`.
The rest is the same.

Optional extras:

```sh
curl -fsSL https://ollama.com/install.sh | sh && ollama pull qwen3:8b
curl -fsSL https://claude.ai/install.sh | bash
sudo apt install -y firefox                  # or your distribution's package
```

Caido and Burp have Linux downloads on their sites; mitmproxy: `pipx install mitmproxy`.

## Windows 10 / 11

Use PowerShell (not Command Prompt).

```powershell
# 1. Tools
winget install --id Git.Git -e
winget install --id Schniz.fnm -e
# open a NEW PowerShell, then:
fnm env --use-on-cd | Out-String | Invoke-Expression
fnm install 26 ; fnm default 26
Add-Content $PROFILE 'fnm env --use-on-cd | Out-String | Invoke-Expression'
git config --global core.longpaths true

# 2. ScopeLace
git clone <repository-url> $HOME\scopelace ; cd $HOME\scopelace
powershell -ExecutionPolicy Bypass -File scripts\setup.ps1 -Browser

# 3. Run
pnpm start --lab
```

Optional extras:

```powershell
winget install --id Ollama.Ollama -e ; ollama pull qwen3:8b
irm https://claude.ai/install.ps1 | iex       # Claude Code CLI, then run `claude` once to sign in
winget install --id Mozilla.Firefox -e
```

Notes for Windows:

- If Windows Defender Firewall asks about Node.js, choose **Cancel / do not
  allow**: ScopeLace only listens on 127.0.0.1 and needs no network access.
- The drop folder is `C:\Users\<you>\ScopeLaceInbox`.
- Stop ScopeLace with Ctrl+C. If the installed `scopelace.cmd` then asks
  "Terminate batch job (Y/N)?", answer **Y**; ScopeLace has already stopped.
- WSL2 (Ubuntu) works too: follow the Linux steps inside WSL and open
  http://127.0.0.1:8765 in the Windows browser.

## First run (every platform)

1. Open http://127.0.0.1:8765 and create your account (password of 12+
   characters; keep it in your password manager).
2. Settings & Logs → Connections shows what was found: Ollama, Claude Code,
   Caido. Missing optional parts are fine.
3. See it working in one click: program menu → **+ New program or lab** →
   **Load** next to a lab (TeamBoard is a good first one). Its users' recorded
   sessions are imported and the users named; open Access Matrix, Endpoint queue and
   the API Map. Then follow [testing-guide.md](testing-guide.md) part 27.

## Everyday commands

| Command | Does |
| --- | --- |
| `pnpm start` | Build if needed, apply database migrations, start on 127.0.0.1:8765 |
| `pnpm start --lab` | The same, plus ShopLab (4100), TeamBoard (4200), GraphLab (4300), WalletLab (4400) and FileHub (4500) |
| `pnpm preflight` | Read-only check of Node, ports, data folder, Ollama, Caido |
| `pnpm lab:record` / `lab:record:teamboard` / `lab:record:graphlab` / `lab:record:walletlab` / `lab:record:filehub` | Record a lab's users as HAR files into `captures/` (needs Chromium) |
| `node scripts/make-lab-captures.mjs` | Re-record the pre-made lab sessions in `examples/lab-captures/` after changing a lab |
| `pnpm auth:reset --yes` | Forgotten password: removes the account, keeps programs and data |
| `pnpm check` | Lint, types, unit, API and lab tests, secrets scan |
| `pnpm test:e2e` | Build and run the browser walkthroughs |

Settings come from environment variables; all are optional. The common ones:
`SCOPELACE_PORT` (8765), `SCOPELACE_DATA_DIR` (`./data`),
`SCOPELACE_INBOX_DIR` (`~/ScopeLaceInbox`), `SCOPELACE_OLLAMA_URL`,
`SCOPELACE_CAIDO_URL`, `SCOPELACE_CLAUDE_BIN`. The full list is in
`apps/api/src/config.ts`.

## Update

```sh
git pull
pnpm install
pnpm start --rebuild      # rebuilds and applies new database migrations
```

Make a backup first if the program matters (Settings → Program data).
The release page and [CHANGELOG.md](../CHANGELOG.md) list what each version changes and fixes. ScopeLace never checks for updates by itself, so watch the repository's **Releases** (Watch → Custom → Releases) to hear about new versions.

## Where your data lives, and uninstalling

Everything is in the repository's `data/` folder (database, fingerprint key,
attachments, tokens) and in `~/ScopeLaceInbox`. Back up a program with
Settings → Program data (encrypted). To uninstall, stop ScopeLace and delete
the repository folder and `~/ScopeLaceInbox`; nothing else is installed
outside them except the tools you added yourself (Node, pnpm, Ollama…).

## Troubleshooting

| Problem | Fix |
| --- | --- |
| `pnpm: command not found` after setup | Open a new terminal; or `npm install --global pnpm@12.21.0` |
| `corepack: command not found` | Expected on Node 25+; the setup script uses npm instead |
| Port 8765 in use | `SCOPELACE_PORT=8766 pnpm start` (Windows: `$env:SCOPELACE_PORT=8766; pnpm start`) |
| Lab recorder: "Executable doesn't exist" | `pnpm exec playwright install chromium` (Linux: add `--with-deps`) |
| Ollama "not reachable" | Start it (`ollama serve`, or the menu-bar app) and `ollama pull qwen3:8b` |
| Claude Code "not found" | Install the CLI (above), run `claude` once, or set `SCOPELACE_CLAUDE_BIN` to its path |
| macOS says it "could not verify" the app is free of malware | Use the one-line installer, which clears that mark after the checksum matches. For a bundle you unpacked yourself: `xattr -dr com.apple.quarantine <folder>` |
| A file in the drop folder is not read | Open the program's Import page: unreadable files are listed under **Not read** with the reason. A file still being written (empty and under a minute old, an nmap file without its closing tag, a cut-off JSON file) waits up to 10 minutes and is read once it stops changing |
| Not sure everything is set up | **Help → Setup check**: tick what you tried, copy the setup report and paste it into a setup-report issue (it holds no hosts, tokens or program names) |
| The page does not open from another device | Expected: ScopeLace only accepts connections from the same computer. Open it in a browser on the machine where it runs (a VM needs its own browser) |
| Starting with `SCOPELACE_HOST=0.0.0.0` stops at once | Expected: it refuses any address but this computer's, and says so |

### macOS

| Problem | Fix |
| --- | --- |
| `git` asks to install developer tools | Accept, or run `xcode-select --install`, then open a new terminal |
| `fnm: command not found` after installing it | Open a new terminal (the installer adds it to `~/.zshrc`) |
| Setup or start stops at `prisma generate` / `prisma migrate` and never ends (0% CPU) | Fixed in 1.0: older copies passed the keyboard to Prisma, which the system then paused. Press Ctrl-C and run `./scripts/setup.sh < /dev/null` (or `pnpm start < /dev/null`), or update |
| No desktop notifications | System Settings → Notifications → your browser → allow; and allow them in Settings & Logs → Notifications |
| Browser extension not found | It is in the bundle: `extensions/browser` inside the install folder (`~/.scopelace/<version>` or `%USERPROFILE%\.scopelace\<version>`). Chrome, Edge, Brave: `chrome://extensions` → Developer mode → Load unpacked |
| Safari: no browser extension | The extension works in Chrome, Edge, Brave and Firefox only |
| The Ubuntu VM cannot reach Caido on the Mac | In Caido, listen on `0.0.0.0:8080` or the VM network address (`192.168.64.1`), and allow it in the macOS firewall; from the VM, `curl -x http://192.168.64.1:8080 http://127.0.0.1:4100` should answer |
| Files written by the VM are not imported | The shared folder must be the program's inbox (`~/ScopeLaceInbox/<program id>/`); check the id after `/p/` in the address bar |

### Linux

| Problem | Fix |
| --- | --- |
| Setup stops at the Chromium libraries | It needs `sudo` once; or run `pnpm exec playwright install --with-deps chromium` |
| `node: command not found` in a new terminal | `fnm` adds itself to `~/.bashrc`: open a new terminal or `source ~/.bashrc` |
| Firefox from Snap cannot open a file in your home folder | Snap Firefox only sees `~/Downloads` and a few others: copy the file there |
| A Go tool is "not found" after `pdtm` | Add `~/go/bin` and `~/.pdtm/go/bin` to `PATH` in `~/.bashrc` |
| `naabu` fails without root | Use the connect scan: `-s c` |

### Windows

| Problem | Fix |
| --- | --- |
| `running scripts is disabled on this system` | Run the script with `powershell -ExecutionPolicy Bypass -File …` as shown; nothing needs to change system-wide |
| `winget` is not found | Update *App Installer* from the Microsoft Store, then open a new PowerShell |
| `node` or `pnpm` not found after installing | Open a NEW PowerShell; for fnm add `fnm env --use-on-cd --shell powershell \| Out-String \| Invoke-Expression` to your `$PROFILE` |
| `Filename too long` during clone or install | `git config --global core.longpaths true`, or keep the folder near the drive root |
| Defender Firewall asks about Node.js | Choose *Cancel*: ScopeLace only listens on this computer |
| A release bundle does not start on your PC | Bundles are per processor: an ARM (`arm64`) bundle does not run on most PCs (`x64`); download the one for yours |

### Report a problem

In the app: **Help → Report a problem → Copy system details** (also in Settings & Logs → About this install). It copies the version, system, browser, background services and the last server errors, with addresses and tokens removed. Paste it into a **Bug report** on the project's GitHub Issues page. If ScopeLace will not install or start, use the **Installation problem** form instead, with what the setup script printed and the output of `pnpm preflight`.

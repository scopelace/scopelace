# Offline-only setup

The [hybrid setup](hybrid-setup.md) (tools in a VM, Caido live sync) is
**optional**. If you only want to learn and practise against local targets
such as ShopLab or a lab VM, ScopeLace works with no internet connection at
all: get everything once while online, then disconnect.

## What works offline and what does not

| Works offline | Needs internet |
| --- | --- |
| ScopeLace itself (dashboard, API, database, graphs, report, backups) | Installing or updating ScopeLace, Node, pnpm |
| Local AI through Ollama, once the models are downloaded | Claude Code (it calls Anthropic's servers); use the local models instead |
| Importing HAR, Burp, tool results, the drop folder | Downloading Ollama models, tools, wordlists, nuclei templates |
| ShopLab and any target on your own machine or lab network | Real bug bounty targets (they are on the internet) |
| mitmproxy, ZAP, Burp Community as the proxy | Caido sign-in (check whether your Caido plan works offline; if not, use one of the others and import HAR) |
| nmap, ffuf, feroxbuster, nuclei, Nikto, dalfox, testssl.sh, Arjun, x8, Kiterunner, katana, httpx, Semgrep, trufflehog, gitleaks against local targets | subfinder, gau, waybackurls (they query internet sources by design) |

## 1. While online: get everything

```sh
# ScopeLace
git clone <repository> ~/scopelace && cd ~/scopelace
pnpm install && pnpm build          # needs the npm registry once

# Local AI (https://ollama.com): the models ScopeLace uses
ollama pull qwen3:8b
ollama pull qwen3:30b               # optional, deeper analysis (needs ~20 GB RAM)

# Wordlists and templates for the tools you will use
git clone --depth 1 https://github.com/danielmiessler/SecLists ~/wordlists/SecLists
nuclei -update-templates            # if you use nuclei
```

Install the tools from [toolkit.md](toolkit.md) (on the Mac, in a VM, or
both) and a proxy you can use offline (mitmproxy, ZAP or Burp Community).
Start ScopeLace once with `pnpm start --lab`, create your account, and check
that ShopLab opens.

## 2. Disconnect and work

```sh
pnpm start --lab                    # ScopeLace on 127.0.0.1:8765, ShopLab on 127.0.0.1:4100
```

1. Point the browser (the Firefox `research` profile from
   [research-setup.md](research-setup.md) step 5b) at your offline proxy and browse
   ShopLab as each test user.
2. Save the proxy's history as HAR and import it (or drop it into
   `~/ScopeLaceInbox/<program>/`).
3. Run tools against `127.0.0.1:4100` and import their results the same way.
4. AI models uses Ollama on this machine; the Claude escalation buttons
   say Claude Code is not reachable, which is expected.

## 3. Going online later

Nothing changes in the data. Turn on Caido sync, the Claude Code CLI or the
VM layout whenever you want them; an encrypted backup (Settings → Program
data) moves a program between an offline and an online machine.

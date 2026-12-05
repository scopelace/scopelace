<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo.svg">
  <img alt="ScopeLace" src="docs/brand/logo-light.svg" width="340">
</picture>

**An open-source workbench for authorized web security research and QA
testing.** Free, local-first, and built around the proxy you already use.

ScopeLace reads the traffic you capture in Caido, Burp or ZAP, and the result
files of more than 40 security, cloud and QA tools. It keeps only what is in scope, masks secrets,
maps the API, points at what to test next, and turns what you verify into a
report with proof. **It never sends a request to a target.** You test in your
proxy; ScopeLace keeps track.

QA teams get a QA mode with the same engine and plain names: endpoints to
test, test cases (written, imported, suggested or from JUnit and Newman runs),
defects with retest, test runs per build and a release gate that can fail CI.

> **Version 1.1.1.** The checks run in CI on macOS, Linux and Windows. Hands-on testing of this version on Windows is still to come.
> What is in it and what comes next: [docs/status.md](docs/status.md).

![ScopeLace: drop a result file, get leads](docs/demo/scopelace-demo.gif)

![Every endpoint as a flow: what to look at first](docs/screenshots/launch/01-flow.png)

## How it fits

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/how-it-fits-dark.svg">
  <img alt="How ScopeLace fits. Your browser goes through your proxy to the target. Your proxy and your tools feed ScopeLace, which runs on this computer only: import, scope check, redaction, local database, analysis, dashboard and reports. Optional outputs, all off by default: a local model, a cloud model, Claude Code, phone alerts and files you create. ScopeLace never sends a request to a target." src="docs/diagrams/how-it-fits-light.svg" width="900">
</picture>

## Install in 3 steps

1. **Install.** One line; it checks the download's SHA-256 before unpacking
   and needs no sudo or admin rights. Node.js is included.

   ```sh
   # macOS / Linux
   curl -fsSL https://github.com/scopelace/scopelace/releases/latest/download/install.sh | sh
   ```
   ```powershell
   # Windows (PowerShell)
   irm https://github.com/scopelace/scopelace/releases/latest/download/install.ps1 | iex
   ```

2. **Start.** Run `scopelace` and open http://127.0.0.1:8765. It listens on
   this computer only.
3. **Try it.** Create your local account, then **+ New program or lab →
   Load** a pre-recorded lab: traffic from two or more test users, planted
   bugs and an answer key, with no browser, proxy or recording needed.

Your data stays in `~/.scopelace/data` across updates (run the installer
again to update). To uninstall, delete `~/.scopelace` and
`~/.local/bin/scopelace`. From source, for development:

```sh
git clone <repository-url> scopelace && cd scopelace
./scripts/setup.sh        # Windows: powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
pnpm start                # http://127.0.0.1:8765
```

## The workflow

| | Step | What ScopeLace does |
| --- | --- | --- |
| 1 | **Set up the program** | Guided setup or a platform scope export (HackerOne, Bugcrowd, Intigriti, YesWeHack). Exclusions first, authorization expiry, kill switch, the program's required headers and rate limit. |
| 2 | **Capture** | Browse through your proxy, or use the browser extension. ScopeLace syncs from Caido, ZAP and Burp, reads HAR and tool output from a drop folder, and drops out-of-scope traffic before it is stored. |
| 3 | **Understand** | Endpoints by resource with Start here (what to look at first, and why), Tokens & IDs, Hosts & subdomains, Routes in JavaScript, Access Matrix (which test user can call what), Roles side by side (one folder tree, a column per role: where roles differ, the same object for several users, what a guest reached), Coverage by role (what was verified per test user and environment), Leads, ~150 watch rules in packs (OWASP web and API, known CVEs, stacks). |
| 4 | **Test in your proxy** | A *test card* holds your question and the status you expect; send a recorded request to Caido Replay or Burp Repeater as a new tab, bring the answer back and decide. *Test queue* says what to look at and why; *Back from Proxy* shows what differs and whether the answer moved. |
| 5 | **Report** | A side-by-side proof view saved as an image, steps written from the captures, every finding labelled *Demonstrated* or *Confirmed by hand*, impact stories that are only as strong as their weakest step, plausible risks kept apart. Submissions for HackerOne, Bugcrowd, Intigriti and YesWeHack, or a GitHub/Jira ticket for the team fixing it, Markdown or PDF. |

<table>
<tr>
<td width="50%"><img alt="Tokens and IDs" src="docs/screenshots/launch/02-tokens-and-ids.png"><br><sub><b>Tokens &amp; IDs:</b> who hands out each token, and where it is used</sub></td>
<td width="50%"><img alt="Access Matrix" src="docs/screenshots/launch/03-access-matrix.png"><br><sub><b>Access Matrix:</b> which test user can call what</sub></td>
</tr>
<tr>
<td><img alt="Proof view" src="docs/screenshots/launch/04-proof.png"><br><sub><b>Proof:</b> the same request as two users, side by side, secrets masked</sub></td>
<td><img alt="Leads from tool files" src="docs/screenshots/launch/05-leads.png"><br><sub><b>Leads:</b> every result file becomes a lead, with severity and source</sub></td>
</tr>
<tr>
<td><img alt="Cloud and infrastructure leads" src="docs/screenshots/launch/06-cloud-leads.png"><br><sub><b>Cloud and infrastructure:</b> Prowler, ScoutSuite, Checkov, KICS and tfsec next to your web findings</sub></td>
<td><img alt="QA mode" src="docs/screenshots/launch/07-qa-mode.png"><br><sub><b>QA mode:</b> the same engine with a short menu, test cases, defects and a release gate</sub></td>
</tr>
</table>

<table>
<tr>
<td width="33%"><img alt="Back from Proxy" src="docs/screenshots/34-back-from-proxy.png"><br><sub>Back from Proxy: what differs, and whether the answer moved</sub></td>
<td width="33%"><img alt="Report" src="docs/screenshots/24-report.png"><br><sub>A report with proof, ready for the platform</sub></td>
<td width="33%"><img alt="Scope and kill switch" src="docs/screenshots/05-scope-kill-switch.png"><br><sub>Scope rules and the kill switch</sub></td>
</tr>
</table>

**Light and dark.** The interface follows your system theme, or you choose Light or Dark in the sidebar. Everything above is the dark theme; here is the light one:

<table>
<tr>
<td width="33%"><img alt="Overview, light theme" src="docs/screenshots/60-light-overview.png"><br><sub>Overview</sub></td>
<td width="33%"><img alt="Endpoints, light theme" src="docs/screenshots/61-light-endpoints.png"><br><sub>Endpoints</sub></td>
<td width="33%"><img alt="Findings, light theme" src="docs/screenshots/62-light-findings.png"><br><sub>Findings</sub></td>
</tr>
</table>

## What ScopeLace is not

- **Not a scanner, fuzzer or proxy.** It runs no tools and sends no traffic.
  You run tools (on this machine or in a VM) and ScopeLace reads their results.
- **Not an autopilot.** AI output is an unverified idea until a person checks
  it, and AI never starts an action by itself.
- **Not a server.** It listens on `127.0.0.1` only and refuses to start on
  any other address. Teammates share work as encrypted files, not accounts.
- **Not a way around a program's rules.** Hosts it discovers are never put in
  scope automatically, and nothing leaves the machine without your password.
  Cloud models are optional: off until you switch a program to one, and
  then only for the jobs you pick.

## Safety, enforced in code

Each of these has tests that show the unsafe case is refused.

- **Scope first.** Every source goes through one scope check. Exclusions win,
  and a path trick (encoding, `..`, `//`, `;params`, case) can push a request
  out of scope, never into it. Out-of-scope traffic is counted, never stored.
- **Secrets masked.** Auth headers, cookies, secret-named fields and
  well-known token formats (JWT, AWS, GitHub, GitLab, Slack, npm, private
  keys…) are stored as fingerprints, so you can follow a credential without
  keeping it. The real values of captured requests are also kept in a separate
  local file (not encrypted), so your own request views show them and requests
  open in your proxy ready to send. Reports, exports, backups and AI stay
  masked, and you can switch keeping off per program.
- **Kill switch and expiry.** One click stops all processing for a program,
  and an expired authorization stops it too.
- **Step-up.** Your password again before anything leaves the machine or a
  safety setting is turned off.
- **Loopback only.** The API checks Host and Origin and requires a client
  header on writes, so other websites in your browser cannot reach it.
- **No telemetry.** ScopeLace has no analytics, no crash reporting and no
  update check. The only outgoing connections are the ones you set up: a
  cloud model or Claude Code you switched on, a notification webhook, or
  a team folder.

The full model: [docs/threat-model.md](docs/threat-model.md).

## What it reads

| Kind | Sources |
| --- | --- |
| Proxies and traffic | Caido, ZAP (live; ScopeLace reads from them and only ever adds a Replay tab when you press Open in Replay, never presses Send); Burp (extension: Proxy, Repeater, WebSockets); HAR with WebSocket frames, Burp XML, raw HTTP; the ScopeLace Recorder browser extension (Chrome, Firefox) |
| Recon | subfinder, dnsx, Amass, httpx, naabu, masscan, nmap, WhatWeb, wafw00f, gowitness |
| Content discovery | katana, ffuf, feroxbuster, dirsearch, Kiterunner; parameters from Arjun, x8 |
| Scanners | nuclei, ZAP reports, Nikto, dalfox, WPScan, sqlmap, Burp Scanner issues, Acunetix, Nessus (web checks): all as findings to verify |
| TLS | testssl.sh, sslyze |
| Code, dependencies, secrets | SARIF (Semgrep, CodeQL…), Trivy, npm audit, osv-scanner, retire.js, trufflehog, gitleaks |
| Declared surface | OpenAPI, Postman, Insomnia, Bruno, curl, URL lists, GraphQL introspection (GraphQL traffic is split per operation) |
| Test and load results | JUnit XML (pytest, Playwright, Cypress, Jest, REST Assured…), Newman; JMeter (.jtl), k6 (JSON) |
| Out of band | interactsh callbacks, linked to the endpoint that carried the payload |
| Your own | A no-code tool reader builder for any JSON or text output |

What each tool gives and the output option to use: [docs/toolkit.md](docs/toolkit.md).

<details>
<summary><b>Everything else</b></summary>

| Area | What you get |
| --- | --- |
| Attack surface | Endpoints by resource as cards (Start here on top), a left-to-right flow or a folder list with tested bars and mark-a-folder actions, Tokens & IDs as token-flow lanes (issued by → token → sent to), an Investigate view of one test user or object ID, and cards around one endpoint (path between two endpoints as steps), Hosts & subdomains grouped by domain and subdomain (alive or not, services, stack, TLS, tested), Routes in JavaScript, Spec vs traffic, case files |
| Testing | Test cards (question, expected status, your proxy, what came back, verdict), Send to Analysis (everything stored about one operation, and what is not covered), Decoder (encoded IDs and their neighbours), Callbacks (OAST) with tagged payloads, request editor, side-by-side request comparison, endpoint page with next steps and copy as curl |
| Analysis | A traffic query language (`status:2xx and resp.body:"email" user:alice`, regex, saved queries), Access Matrix with test users named by credential fingerprint, session timeline per user, Endpoint queue, passive modules with Explain mode, ⌘K search everywhere |
| Watch rules | About 150 ready-made rules in packs, suggested from the stack in your traffic; drafted by the local AI from plain words or a finding; tested before saving; notify on match; share your own rules as a pack file and import others' (checked, switched off) |
| Findings | Board (ideas, checking, confirmed, reported), classes and CWE, CVSS 3.1 scored on the server, screenshots and files, "where else?" variants |
| Data and teams | Encrypted program backups (AES-256-GCM); share work with a teammate or class as an encrypted file and merge theirs without duplicates, authors kept; or a **team folder** you already sync (Syncthing, Dropbox, a share, a private Git repository), merged every minute |
| QA | **QA mode**: a short sidebar and QA names when a program is set up for QA, and a ten-minute **first QA day** guide on the TeamBoard lab. **Test cases** with steps, expected result and suites, **suggested for every endpoint** from your traffic and API documentation; results from CI (JUnit, Newman) by import or drop folder; failed case → defect in one step; defects fixed, verified by a retest or reopened; test runs per build, compared; a release gate with sign-off; **Done for today** with a stand-up note. **Contract** checks stored answers against the OpenAPI document; CSV for Jira, Xray or TestRail |
| Methodology | Ten-phase coverage checklist with signals from your data; journal per program and endpoint; in-app Help for every page; **goal map** (your goals → the endpoints and findings you link, with progress); first steps per role; a one-page status for a lead or client |
| AI | Your own local model server: Ollama, LM Studio, llama.cpp, vLLM, Jan or any OpenAI-compatible one, a model per job and an optional API key, tested before saving. Suggestions follow who is testing (security research, QA or both). Ask about one request with follow-ups, and **review a finding**: does the evidence support it, what is missing, one check to settle it, suggested expected and actual result. Optional **cloud models**, per program and per job, after a preview of what is sent: Claude through Anthropic's SDK (Anthropic, Amazon Bedrock, Google Cloud Vertex AI, Microsoft Foundry) or the OpenAI-style API (OpenAI, OpenRouter, DeepSeek, Mistral, Groq, Azure OpenAI), with a monthly limit, every call audited and a company policy file. A **read-only MCP server** lets the AI client you already use read a program. Escalation to Claude Code with your own sign-in, or a copy-and-paste handoff, both after your password ([models-and-mcp](docs/models-and-mcp.md)) |
| Learning | Five labs with planted bugs, answer keys, missions with hints and a Scorecard: ShopLab (shop), TeamBoard (access control), GraphLab (GraphQL), WalletLab (business logic), FileHub (file handling) |
| Notifications | A bell with the unread count and an in-app inbox, desktop alerts, optional phone push through ntfy (event and counts only) |
| Reading the data | *What this traffic shows* in plain sentences; vitals with trends against the previous period; answers over time per endpoint; a relationships matrix; big-screen layouts; text size and colour-blind safe status colours |
| Interface | Four stages (Capture, Understand, Test, Report) with where each stands, related pages as tabs (Missions and Scorecard appear in lab programs), light and dark themes, first-run tour, keyboard shortcuts (`?`, `g` then a letter, ⌘K, j/k) |

</details>

## Requirements

- macOS, Linux or Windows 10/11 (an Apple Silicon Mac is the reference platform)
- Git, Node.js 22.12 or newer (24 LTS recommended, `.nvmrc`) and pnpm 12 (the setup script installs pnpm)
- Optional: [Ollama](https://ollama.com) with `qwen3:8b` for local AI, the
  Claude Code CLI, a proxy such as [Caido](https://caido.io)

Release bundles carry their own Node runtime. Step-by-step commands for each
platform: **[docs/install.md](docs/install.md)**. Runs fully offline against
local targets ([offline-setup](docs/offline-setup.md)); a VM for tools with
Caido as its only way out is optional ([hybrid-setup](docs/hybrid-setup.md)).

From a source copy, `pnpm start --lab` also starts the live labs (the release bundle carries only their answer keys): ShopLab (4100), TeamBoard
(4200), GraphLab (4300), WalletLab (4400) and FileHub (4500). Forgotten
password: `pnpm auth:reset --yes` removes the account (programs and data
stay), and the next visit creates a new one.

## Documentation

**New here? [docs/start-here.md](docs/start-here.md)** sets everything up with
a check after each step. Then: how it works end to end
([workflow](docs/workflow.md)), testing an app of your own
([test-your-app](docs/test-your-app.md)), and the full index in
[docs/README.md](docs/README.md).

## Command line and CI

Make a key in **Settings → Command line**, then:

```sh
export SCOPELACE_KEY=slk_…
pnpm cli import nuclei.jsonl ffuf.json         # tool results, HAR, Burp XML
pnpm cli query 'status:2xx and resp.body:"email"'
pnpm cli retest --fail-on-open                # exit 1 while a finding is still open
pnpm cli results junit.xml                    # JUnit XML or Newman JSON as test-case results
pnpm cli gate --suite smoke --fail            # exit 1 while the release gate says no-go
pnpm cli report --out report.md
```

A ready GitHub Actions workflow (self-hosted runner on the ScopeLace
computer) is in [examples/ci/scopelace-gate.yml](examples/ci/scopelace-gate.yml).

ScopeLace still listens on this computer only and never sends requests to
targets: `retest` compares the proof requests you resent from your proxy.

## Contributing

The easiest ways to help, each with a template in
[CONTRIBUTING.md](CONTRIBUTING.md):

- **A tool reader** for a tool you use (a parser and a synthetic sample file)
- **A watch rule** or rule pack for a stack or a bug class
- **A lab exercise** or mission with an answer key
- Bug reports with the page, what you did and what you saw

```sh
pnpm check        # lint, type check, unit + API tests, secrets scan
pnpm test:e2e     # browser walkthrough with screenshots (docs/screenshots)
pnpm dashboard:dev  # dashboard with hot reload on http://127.0.0.1:5173
```

Data (SQLite database, redaction key, tokens) lives in `data/`, which is never
committed. Set `SCOPELACE_DATA_DIR` to keep it elsewhere. Every setting:
[apps/api/README.md](apps/api/README.md).

```
apps/api/                  NestJS API, SQLite via Prisma
apps/dashboard/            React dashboard
packages/core/             Scope rules, traffic model, redaction, tool readers, modules
labs/                      Five deliberately vulnerable demo apps (loopback only)
extensions/browser/        ScopeLace Recorder, the DevTools extension
extensions/burp/           The Burp Suite extension
examples/                  Synthetic scopes, traffic, tool output and API documents
docs/                      Guides, architecture, threat model, screenshots
```

## Ground rules

- Use it only on systems you own or are explicitly authorized to test.
- Imported or discovered hosts are never in scope automatically.
- AI output is a hypothesis until a person verifies it.
- Only synthetic data belongs in this repository. Never commit real traffic,
  credentials or personal data.

See [SECURITY.md](SECURITY.md), [CHANGELOG.md](CHANGELOG.md) and
[docs/architecture.md](docs/architecture.md).

## Other products, models and trademarks

ScopeLace is an independent open-source project. It is **not affiliated with,
endorsed by or sponsored by** any product or company it works with or names:
Caido, Burp Suite (PortSwigger), OWASP ZAP, Ollama, LM Studio, Claude and
Claude Code (Anthropic), the ProjectDiscovery tools, nmap, Semgrep, Prowler,
ScoutSuite, Trivy, Checkov, KICS and the other tools it reads results from.
Their names are trademarks of their owners and are used here only to say what
works with what.

- **No tool and no model is included.** ScopeLace reads the files those tools
  write; you install the tools yourself, under their own licences. It never
  downloads or ships an AI model: the model is whichever one you run on your
  own computer (or, only if you switch it on for a program, a provider you
  choose with your own key). Each model has its own licence and terms; check
  them before you use one for your work.
- **Third-party packages** are listed with their licences in the SBOM attached
  to every release; all of them are under permissive licences (MIT, Apache-2.0,
  ISC, BSD, OFL fonts).
- **The sample files** in `examples/` are small, shortened outputs written by
  those tools against the deliberately vulnerable labs in this repository,
  with invented hosts. They are test data, not their authors' code.
- The labs are deliberately vulnerable and must never be exposed to a network.

## Who maintains ScopeLace

ScopeLace is maintained by the [ScopeLace maintainers](https://github.com/orgs/scopelace/people),
who review and merge every change (see [.github/CODEOWNERS](.github/CODEOWNERS)).
Maintainers who choose to are listed publicly on the organisation page.
How decisions are made: [GOVERNANCE.md](GOVERNANCE.md). Authors: [AUTHORS.md](AUTHORS.md).
The name and logo: [TRADEMARK.md](TRADEMARK.md). Dependencies and their
licences: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

- Questions, ideas and show-and-tell: GitHub Discussions
- Bugs and tool readers: an issue with the matching form
- Security reports, privately: security@scopelace.com (see [SECURITY.md](SECURITY.md))
- Anything else: contact@scopelace.com

Want to help maintain it? Send a few good pull requests first. Maintainers are
people who have already improved it.

## License

[GNU Affero General Public License v3.0 only](LICENSE) (AGPL-3.0-only). You may
use, study, share and change ScopeLace freely. If you change it and let others
use your version, including over a network, you share your changes under the
same licence. A commercial licence for other terms is available from the
maintainers.

Copyright 2026 dionissh and MalisaSadiku.

Contributions are accepted under the [Contributor License Agreement](CLA.md),
signed once with a comment on your first pull request (see
[CONTRIBUTING.md](CONTRIBUTING.md)).

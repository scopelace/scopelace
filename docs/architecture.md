# Architecture

ScopeLace is a TypeScript monorepo that runs natively on your machine: one
Node.js process serves the API and the dashboard on `127.0.0.1:8765`, with a
SQLite database in `data/`. Nothing listens on the network, and nothing is
sent to targets: ScopeLace only **reads** traffic and tool results that your
proxy and tools already produced.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="diagrams/how-it-fits-dark.svg">
  <img alt="How ScopeLace fits. Your browser goes through your proxy to the target. Your proxy and your tools feed ScopeLace, which runs on this computer only: import, scope check, redaction, local database, analysis, dashboard and reports. Optional outputs, all off by default: a local model, a cloud model, Claude Code, phone alerts and files you create. ScopeLace never sends a request to a target." src="diagrams/how-it-fits-light.svg" width="900">
</picture>

<details>
<summary>The same picture as text</summary>

```mermaid
flowchart TB
  subgraph you["Your side"]
    B["Browser"] --> P["Proxy: Caido, Burp, ZAP"]
    P --> T[("Target<br/>you are authorized to test")]
    X["Your tools, a VM or CI"] --> F["Result files"]
  end
  subgraph sl["ScopeLace, this computer only"]
    I["1 Import<br/>drop folder, upload, proxy sync, browser extension"] --> S["2 Scope check<br/>out-of-scope is dropped, never stored"]
    S --> R["3 Redaction<br/>secrets masked before storing"]
    R --> D[("4 Local database<br/>private folder")]
    D --> A["5 Analysis<br/>API map, tokens and IDs, access matrix, test queue, findings"]
    A --> O["6 Dashboard and reports<br/>with proof"]
  end
  P -. "read-only" .-> I
  F --> I
  A -. "optional: your own local model" .-> M["Local model on this computer"]
  A -. "only if you switch it on, after a preview and your password" .-> C["Cloud model, Claude Code, phone alerts"]
  O -. "files you create yourself" .-> E["Reports, encrypted backups, team files"]
```
</details>

ScopeLace never sends a request to a target. The only arrow into the target
is your own proxy's.

## Repository

| Path | What it is |
| --- | --- |
| `packages/core` | Pure TypeScript rules shared by everything: scope matching, redaction with HMAC fingerprints, HAR schema, endpoint templating (`/orders/{id}`, prefixed IDs, GraphQL operations), relations (credential and ID links, flows), 31 tool readers, OpenAPI/Postman/curl/URL-list readers, passive modules, AI routing and prompts, CVSS 3.1, finding classes, answer keys. No I/O. |
| `apps/api` | NestJS 12 API. Prisma 7 on SQLite (`prisma/schema.prisma`, migrations). Modules: auth, programs, imports, inbox (drop folder), caido, inventory, graph, insight (identities, matrix, Endpoint queue, search), findings (CVSS, attachments, variants), leads, coverage, report, backup, operations, ai, notifications, audit, system, events (server-sent events). |
| `apps/dashboard` | React 19 + Vite 8 + Tailwind 4 single-page app; React Flow 13 for graphs; TanStack Query for data. Built into `apps/dashboard/dist` and served by the API. |
| `labs/*` | Deliberately vulnerable demo apps with no dependencies, each with an answer key, tests and a browser recorder: ShopLab (:4100), TeamBoard (:4200), GraphLab (:4300), WalletLab (:4400), FileHub (:4500). Their recorded sessions live in `examples/lab-captures/` and load in one click (`labs` API module). |
| `examples/` | Scope files, a synthetic HAR, one result file per tool reader, an OpenAPI file. |
| `scripts/` | `start.mjs` (build if needed, migrate, run), `preflight.mjs` (read-only checks), `setup.sh` / `setup.ps1` (first install), `scan-secrets.mjs`. |
| `extensions/browser` | ScopeLace Recorder, a DevTools extension (Chrome, Firefox) that sends in-scope traffic you browse to `POST /api/ingest/har` with a per-program key. |
| `tests/e2e` | Playwright walkthroughs against a throwaway data folder. |

## How data flows

1. **In.** A file upload, the watched drop folder (`~/ScopeLaceInbox/<program>/`),
   the read-only Caido sync or the browser extension (per-program key, one
   route) hands entries to the import service. The
   adapter registry picks a reader by content (HAR, Burp XML, raw HTTP, more than
   40 tool formats, OpenAPI and others).
2. **Scope.** Every URL and host is checked against the program's rules
   (exclusions first). Out-of-scope entries are counted per host and dropped,
   never stored; those hosts become scope suggestions.
3. **Redaction.** Credentials, cookies, keys, emails and card numbers become
   `[REDACTED:kind:fingerprint]`. The fingerprint is an HMAC keyed by
   `data/fingerprint.key`, so the same secret always gives the same mark
   without the value being stored. Bodies are capped.
4. **Inventory.** Each exchange is grouped into an endpoint: method, host and
   path template. GraphQL requests split per operation, e.g.
   `/graphql#query.invoice`. Leads and tool findings are stored next to them.
5. **Analysis.** Computed on demand from the stored, redacted data and cached
   until new traffic arrives: relations between endpoints, the access matrix
   per named test user, Endpoint queue scores, coverage signals, the report.
6. **Out.** Nothing leaves this computer unless you set it up. All of these
   are off by default: a cloud model for one program (after a preview of the
   redacted text, with your password), a handoff to the Claude Code CLI
   (redacted text you have seen first), phone push and webhook alerts (an event
   label and counts, never hosts or findings), a team folder you point it at,
   and the files you create yourself: reports and encrypted backups.

## Safety model

- Loopback only: the API refuses a non-loopback bind address, checks the
  `Host` header (against DNS rebinding) and the `Origin`; writes need the
  `X-ScopeLace-Client` header and must not be cross-site.
- Local account: scrypt password hash, HttpOnly `sl_session` cookie, lockout
  after five wrong passwords, step-up (password again within five minutes)
  for scope changes, tokens, backups, deleting, Claude and push.
- A kill switch per program stops imports and jobs at once.
- Every sensitive action is written to the audit log.
- Attachments are checked by their bytes and served sandboxed; they are the
  one thing not redacted, and the UI says so.
- Backups are AES-256-GCM with a key derived by scrypt from your passphrase.

## Background work

All inside the one API process and resumable after a restart: the AI job
queue (SQLite rows polled by a worker that calls Ollama), the Caido sync poll,
the drop-folder poll and notification delivery. Live updates reach the
dashboard over server-sent events.

## Building

```sh
pnpm install          # dependencies for every package
pnpm build            # core → dist, API → dist (+ Prisma client), dashboard → dist
pnpm start            # migrations, then node apps/api/dist/main.js
```

`pnpm check` runs lint, type checks, unit and API tests, lab tests and the
secrets scan; `pnpm test:e2e` builds and runs the browser walkthroughs. CI runs
`check` on macOS, Linux and Windows and the browser tests on Linux.

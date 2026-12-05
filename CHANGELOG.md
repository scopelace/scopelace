# Changelog

## 1.1.1 — 2026-12-06

- **Send to ScopeLace** for single requests: from Burp (right-click), from ZAP (a targeted script) and from Caido (a
  separate plugin). They copy what the tool recorded and link to the request's Analysis screen. Nothing is sent to a
  target.
- **Real values in your own request views** (per program, on unless you switch it off): cookies and tokens of captured
  requests show as they were sent, with a Hide button, and requests open in Caido Replay, Burp Repeater or your
  clipboard ready to send. The database, reports, exports, backups and AI keep seeing only masked values. The kept
  values are in a file on your computer that is not encrypted.
- **Caido sync** reads until it has caught up and shows progress, instead of 2,000 older requests per press. It lists
  the history first and reads in full only what is in scope; a huge answer (a video, a download) no longer stops it with
  "Caido answered 200 without data". **Skip older history** starts a new program from now.
- **ZAP sync** likewise reads until it has caught up, and steps over an answer too large to read instead of silently
  stopping at it.
- Fixed: long paths, parameter names and linking values no longer run over neighbouring columns and cards in the
  connection views.
- Fixed: program rules no longer run out of the side column; stored-query paths show the query's name instead of cutting
  it off; a path in the token flow is no longer hidden by a badge; "2 hypothesises" reads "2 hypotheses".
- **Less clutter, from real data:** lists start a stored query at its name instead of its hash; long addresses and
  header values show a few lines with "Show all"; the endpoint map has one search and one host choice; "Start here" is
  one row each; flows with identical steps (two cookies of one session) show once.
- Fixed: a captured GraphQL query padded with blanks, or a damaged tool export with tags that are never closed, could
  freeze ScopeLace while reading it. Program ids are now checked before they become part of a file path (the team
  folder routes did not), and a repeated query parameter is refused.
- ScopeLace Recorder: new extension ID, a privacy page, Firefox data declaration; needs Firefox 140 or later.
- Tested: Chromium, Firefox and WebKit; an upgrade from 1.1.0; the install on macOS and Linux. Not yet tried inside the
  real tools: the Burp menu, the ZAP script and ZAP sync, and the browser Recorder. Windows has not been tried by hand.
- No database change.

## 1.1.0 — 2026-12-05

- **Four stages:** Capture, Understand, Test and Report, in the menu and in a
  bar on every page. New graphite and mint colours.
- **Test cards:** a question and the status you expect, a recorded request to
  take to your proxy, what came back next to it, and your verdict. A confirmed
  card is a finding with both requests as evidence.
- **Workflows:** access check across roles, what changed since you tested, and
  retest a fixed bug.
- **Changed since you tested it:** a card says when its operation answers in a
  way not seen before your verdict.
- **Several apps in one program:** test cards and workflows name each
  operation's host, and cards filter by app.
- **Full width:** the four stages span the page, and Report, Findings, Import,
  Test cards and Workflows use the whole screen.
- **Diagrams:** who reached an operation, on Tokens & IDs; the captured
  sequence of each finding's proof in the report.
- **Updates:** Settings has **Check for updates** (asks GitHub only when
  pressed). Before any future database change, a copy of the database is saved
  beside it (the three newest are kept).
- **Send to Analysis:** from a request or endpoint to one screen with its
  requests, who reached it, what the evidence does not cover and its test cards.
- **Less on screen:** other stages fold in the menu; Overview, Traffic, Tokens
  & IDs and the Test queue show details when asked; Settings has four tabs;
  one theme in dark and light; a finding's sequence shows in the report.
- No database change.

## 1.0.1 — not released on its own; part of 1.1.0

A shorter path from opening the app to the evidence. No database change.

- **First run:** "Try the TeamBoard sample" and "Import my traffic" come first.
- **Traffic:** filter by source and by capture date (your time zone). Each
  request shows its capture time, import time and the file or sync it came
  from. Only sources that record when a request was seen count as captured;
  for the others the time is shown as unavailable.
- **Selection stays:** the selected operation, request, dates and source are
  still there after moving between Traffic, the folder list and Tokens & IDs.
- **Tokens & IDs:** opens on the selected operation, lists operations by path,
  and shows its stored requests in an Evidence panel. An operation without
  links stays selected.
- **Fix:** a ZAP message without a time is no longer stamped with the time of
  the sync.

## 1.0.0 — 2026-12-01

The first public release of ScopeLace: a free, open-source workbench for
security and QA testing of APIs and web applications. It runs on your own
computer.

### What you can do
- **Bring in what your tools already write.** Live sync from Caido, Burp and
  ZAP; HAR, OpenAPI, Postman and curl; result files from more than 40 security,
  cloud and QA tools (including Checkov, KICS, tfsec, Trivy, Prowler and
  ScoutSuite); a browser extension; a drop folder that reads new files by
  itself, waits for a file a tool is still writing, and lists files it cannot
  read with the reason. **Capture → Tool readers** lists every tool with the
  command to run and the file to drop in, and builds a reader for a tool it
  does not know.
- **Keep only what is in scope.** One scope check for every source, with
  exclusions first, an authorisation expiry, a kill switch and a rate limit.
- **See the whole API.** Hosts, endpoints grouped by resource, how tokens and
  IDs travel between endpoints (resizable, with a full-screen view), the
  Access Matrix for several test users, and what is new since the last import.
- **Know what to test next.** A test queue with the reason for each item, a
  coverage checklist, about 150 watch rules in packs (OWASP web and API, known
  CVEs, stacks, cloud, containers and Kubernetes).
- **Write findings with proof.** Side-by-side proof views, retest against the
  captured proof, assignment to a teammate, who tested, and review of a finding
  before it goes out. Reports in Markdown, HTML and PDF; copy a finding for a
  bug bounty platform or a ticket.
- **Work as a QA team.** QA mode with plain names, a guided first QA day, test
  cases (written, imported, suggested), defects with retest, test runs per
  build, a release gate that can fail CI, and "Done for today".
- **Use AI only if you want it.** A local model (Ollama or any OpenAI-compatible
  server); cloud models are off until you switch them on for one program, with
  a preview, a password and an audit trail. The AI suggests and never acts.
- **Automate.** A command line (`import`, `query`, `retest`, `results`, `gate`,
  `report`), a read-only MCP server for your own AI client, and sharing with a
  teammate as an encrypted file.

### How it protects your data
- Listens on this computer only (127.0.0.1) and refuses other addresses.
- Masks tokens, keys and cookies before anything is stored.
- Keeps its data folder readable by your account only, and checks it
  (**Help → Setup check**).
- Never sends a request to a target: you test in your proxy and ScopeLace
  reads the result back.
- No telemetry, analytics or update check.

### Install
- One line for macOS, Linux and Windows. It checks the download's SHA-256 before
  unpacking and needs no sudo or admin rights. Node.js is included.
- Five practice labs with answer keys and pre-recorded sessions need no browser
  or proxy.
- Licence: AGPL-3.0-only, with a contributor licence agreement.

### Known limits
- The database is not encrypted at rest; use full-disk encryption.
- Redaction misses secret formats it does not know. See the
  [threat model](docs/threat-model.md).
- Firefox and WebKit on Windows have not been tested.

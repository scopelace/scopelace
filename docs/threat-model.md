# ScopeLace threat model

ScopeLace stores other people's web traffic: requests and responses from
programs you are authorized to test, including session tokens, personal data
and business data. This page says what we protect, from whom, how, and what
is out of reach. It is written for researchers deciding whether to trust
ScopeLace with real program data, and for contributors changing it.

## What is worth protecting

| Asset | Where it lives | Why it matters |
| --- | --- | --- |
| Captured traffic | `data/scopelace.db` (SQLite) | Contains the target's data and your test accounts' sessions |
| Secrets inside traffic | Masked before storage | A leaked token is a live account takeover |
| Integration keys (Caido token, ZAP key, ingest keys) | `data/*.token`, `data/*.key` (owner-only), ingest keys hashed in the DB | Read access to your proxy history |
| Your ScopeLace account | Password hash in the DB, session cookie | Access to all of the above |
| Findings and reports | DB, report drafts | Unpublished vulnerabilities in someone else's product |
| The scope decision | Program rules in the DB | What ScopeLace agrees to store, and what it refuses |

## Who we defend against

1. **Websites in your browser.** A page you visit while ScopeLace runs could
   try to call `http://127.0.0.1:8765` (CSRF, DNS rebinding).
2. **Other users and software on the same machine** reading files they should not.
3. **The traffic itself.** Captured responses are attacker-controlled text:
   HTML, scripts, JSON crafted to break the viewer or mislead the model.
4. **The local model.** It reads attacker-controlled text, so its output is
   untrusted (prompt injection).
5. **People on your network.** ScopeLace must not be reachable from the LAN.
6. **A tampered download** of ScopeLace itself.

We do **not** defend against someone who already has your operating-system
account, root, or physical access to an unlocked machine. Full-disk
encryption and a locked screen are your part.

## How each threat is handled

**Network exposure.** The API listens on loopback only (127.0.0.1); the start
code refuses other addresses. Every request must carry the expected `Host`
header, which defeats DNS rebinding. Integrations (Caido, ZAP, the local
model server) are refused unless their address is loopback.

**Other accounts on the same computer.** Everything ScopeLace writes (the data
folder, the database, the key file, backups) is created for your account only:
folder `700` and files `600` on macOS and Linux (umask 077), and an existing
folder is tightened when ScopeLace starts. On Windows the data folder inherits
your profile's access list, and **Help → Setup check** reads it and tells you if
another account can open it.

**Cross-site requests.** Every state-changing request needs the
`X-ScopeLace-Client` header, which a browser will not send cross-origin
without a CORS pre-flight that ScopeLace never approves. The session cookie is
`HttpOnly` and `SameSite=Strict`. The browser-extension origin may reach the
ingest routes only, and only with an ingest key.

**Account.** One local account; the password is hashed with a slow,
salted algorithm; five wrong attempts lock sign-in for 15 minutes. Sensitive
actions (creating keys, changing integration tokens, deleting data) ask for
the password again (step-up).

**Secrets in traffic.** Before anything is stored, the redactor replaces
known secret formats (JWTs, cloud and code-hosting keys, payment and chat
tokens, private keys, passwords in bodies, cookies) with
`[REDACTED:kind:fingerprint]`. The fingerprint is an HMAC with a per-install
key (`data/fingerprint.key`), so the same value can be followed across
requests without being recoverable. Report drafts you type are redacted on
save too. Redaction is pattern-based: an unknown custom secret format can get
through; treat the database as sensitive regardless.

**Scope.** Every import path (files, drop folder, browser extension, Burp,
Caido and ZAP sync, custom readers) runs the same scope check. Out-of-scope
requests are never stored; only their host names are counted, to suggest
scope changes that you confirm by hand. A per-program kill switch refuses
everything.

**Attacker-controlled content in the UI.** Responses are shown as text, never
as live HTML; Markdown previews build React elements without inserting HTML;
the page sends a strict Content-Security-Policy. Rules and custom readers are
declarative (field mappings and regular expressions); patterns with nested
repetition that could hang are refused.

**The local model.** Its answers are suggestions shown to you; nothing it
says is executed, sent to a target or turned into a confirmed finding
without your click. Sending anything to Claude Code is a separate, explicit
action with its own approval.

**Cloud models (opt-in).** Off by default, and nothing goes out until you
both add a provider (Settings → AI) and switch a program to it (that
program's Settings), each with your password. Switching on shows first the
exact masked text that would be sent. Then only the jobs you picked for that
program go out (review a finding, ask about a request, look at endpoints,
draft rules); everything else stays local. What leaves is what the local
model gets: traffic already redacted at import, fenced as untrusted, masked
once more on the way out. The destination is one of a fixed list of provider
addresses (OpenAI, OpenRouter, DeepSeek, Mistral, Groq, Azure OpenAI,
Anthropic, Claude on Amazon Bedrock, Google Cloud Vertex AI or Microsoft
Foundry), never a URL you type, and redirects are refused. Keys are stored
like the other tokens (mode 0600) and never shown again. Every call is in the
audit log with its size, tokens and estimated cost; a monthly limit stops
calls once reached. The provider still sees paths, parameters and response
content, which belong to the target: use it only where the program's rules
allow third-party processing, and prefer a provider in your own cloud
account (Bedrock, Vertex AI, Foundry, Azure OpenAI) for client work.

**Update check.** Only when you press **Check for updates** in Settings does
ScopeLace ask GitHub's API for the newest release number. Nothing about your
install or data is sent beyond what any web request carries (your address and
the name "ScopeLace"). It never checks by itself and never downloads or
installs anything.

**Organisation policy.** A read-only file (`SCOPELACE_POLICY_FILE`, or
`policy.json` in the data folder) can switch cloud models off, allow only some
providers and cap the monthly spend. ScopeLace never writes it, and a file it
cannot read switches cloud models off.

**Integrations only read.** Caido is used through GraphQL queries only
(mutations and subscriptions are refused in code). ZAP is used through
`/JSON/core/view/` calls only. The Burp extension copies traffic and never
changes, drops or sends a request.

**ScopeLace never sends traffic to targets.** It has no request sender: you
change and resend requests in your own proxy, and the results come back
through sync or import.

**Files on disk.** Token and key files are written with mode 0600 on macOS and
Linux; on Windows the profile folder's permissions apply. Backups are an
explicit action and say what they contain.

**Supply chain.** Dependencies are pinned in `pnpm-lock.yaml` and installed
with `--frozen-lockfile` in CI. Releases are built by GitHub Actions from a
tag, with SHA-256 checksums, an SBOM and signed build provenance
(`gh attestation verify`). Releases are drafts until the maintainer publishes
them.

### Real values for a replay (Open in Caido Replay / Burp Repeater)

The database holds only masked values. When you open a request that was
captured through Caido in Caido Replay or Burp Repeater, the API asks your
local Caido (reading only; the one thing it writes is a new Replay tab when you press Open in Replay, and it never presses Send) for its original of that request, and of other
captures holding a masked value you put in (another test user's session),
redacts those originals again with this install's key to learn which value
each marker stands for, and fills the markers just before the request goes
to the proxy. The values exist only in memory for that moment: they are not
stored, logged or returned to the page, and the audit log records only how
many were filled. For Burp, the filled request waits in the in-memory outbox
(at most 10 minutes) until the extension picks it up.

Requests captured any other way (Burp, ZAP, HAR files) have no original to
ask for. For those, the researcher saves **test accounts**: the session
headers of their own test users (Cookie, Authorization, API-key and token
headers; nothing else from a pasted request is kept), once per program. They
live in `test-accounts/` in the data directory, one file per program,
readable by this user only, like the Caido and ZAP tokens: never in the
database, backups, share or team files, exports or the audit log (which
records the account name and header names only). The dashboard sees each
value's shape (JWT, 3 cookies, length), never the value. A starred account
fills headers that are still masked; picking an account opens the request
as that user, replacing its session. **Copy** in the request editor puts the
filled request on the clipboard (for ZAP or anything else you paste into).
Removing a program removes its test accounts.

**Keeping session values (per program, on unless switched off).** The real value
of everything masked in the *requests* of an import is kept in `session-values/`
in the data directory, one file per program, readable by this user only and
**not encrypted**; at most 5,000 values, newest kept. Responses are not read for
it. Your own request views show these values (a Hide button covers screen
sharing; copying a shown request copies them), and opening or copying an edited
request fills the markers from the file, or else from Caido's original, in
memory. The database, reports, exports, backups, share and team files, searches,
the audit log, the command-line and MCP routes and any model see only the masked
values. Switching it off (switching on again asks for the password) removes the
kept values; removing the program deletes the file. Anyone who can read your
files or use your signed-in session can use those values: switch it off for a
program that captures other people's sessions, and use full-disk encryption.

## Known limits

- The database is not encrypted at rest; rely on full-disk encryption.
- Redaction misses secret formats it does not know. Add a pattern (see
  `packages/core/src/redaction`) when you meet one.
- A malicious browser extension in the same browser profile can do what
  you can do. Use a separate browser profile for research.
- The local model can be misled by content it reads; check its suggestions.

## Reporting

See [SECURITY.md](../SECURITY.md).

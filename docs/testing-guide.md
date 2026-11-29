# Test guide

Walk through every feature by hand, in order. Each part says what to do and
what you should see. Everything here uses ShopLab and the synthetic files in
`examples/`, so no real target is involved.

## 0. Start

```sh
cd ~/scopelace
pnpm preflight          # every line should say OK (Ollama and Caido may be "not running")
pnpm start --lab        # ScopeLace on http://127.0.0.1:8765, ShopLab on http://127.0.0.1:4100
```

Automated checks, any time: `pnpm check` (unit and API tests, lint, secrets
scan) and `pnpm test:e2e` (22 browser tests, refreshes `docs/screenshots`).

## 1. Account and password confirmation

1. Open http://127.0.0.1:8765. **Expect** "Create your account". Make one
   (password of 12 characters or more).
2. Sign out (bottom left), sign in again.
3. Type a wrong password five times. **Expect** a 15-minute lock. To undo it
   while testing: `pnpm auth:reset --yes`, then create the account again.

## 2. Program and scope

1. "New program" → upload `examples/scopes/shoplab.scope.json`.
2. Scope & Targets: **expect** two include rules, one exclude
   (admin.shoplab.test).
3. "Replace scope file" with the same file (or an edited copy). **Expect**
   "Confirm it's you" (password), then "Scope saved" and an entry in Audit Log.

## 3. Import and redaction

1. Import → choose `examples/synthetic-traffic/shoplab-basic.har`.
   **Expect** a preview: kept, refused (out of scope), already stored.
2. Import. Traffic: open a request. **Expect** tokens shown as
   `[REDACTED:jwt:xxxxxxxx]`, never the value.
3. Import the same file again. **Expect** 0 kept, all "already stored".

## 4. Dashboard and maps

- Overview: counts, phase and coverage bar, open leads.
- Endpoints → `/api/orders/{id}`: the case file.
- API Map: hover an endpoint (links light up), search, full screen.
- Map → Tree, Relationships: legends, filters.

## 5. Kill switch

1. Overview → "Stop everything". Try an import. **Expect** it refused.
2. "Turn off" asks for your password (step-up). Imports work again.

## 6. Local AI (needs Ollama with qwen3:8b)

1. Endpoint case file → "Analyse". AI models shows the job.
2. Findings: **expect** unverified hypotheses. Confirm one with a severity,
   refute another.

## 7. Escalate to Claude (needs the Claude Code CLI)

1. Settings & Logs → Connections → Claude Code shows a version and path.
2. Case file → "Escalate to Claude" → read the exact text → "Send to Claude
   Code" → password. **Expect** a job in AI models and new hypotheses
   labelled "Claude Code". "Copy and paste myself" gives the same text to copy.

## 8. ShopLab and Scorecard

1. Browse http://127.0.0.1:4100 through Caido (or record a HAR in the browser),
   as two different users.
2. Import, run Operations → Authorization matrix, confirm what you find.
3. Scorecard: **expect** your confirmed findings matched against the answer key.

## 9. Operations

Operations → new operation → run Security headers, Cookie flags, CORS,
Secrets in client code. Each result has an "Explain" lesson.

## 10. Tool readers (upload, one at a time)

Import page, each file from `examples/tool-results/`. Preview first, then
import.

The samples name `shop.shoplab.test`. The ShopLab program loaded from the
welcome page is scoped to the local lab (127.0.0.1), so host, service and TLS
entries show as refused there; that is the scope check working, not a fault.

| File | Expect |
| --- | --- |
| `shoplab-nuclei.jsonl` | traffic + 2 findings, 1 out of scope |
| `shoplab-zap.json`, `shoplab-nikto.json`, `shoplab-dalfox.json` | traffic + unverified findings |
| `shoplab-httpx.jsonl`, `-katana`, `-ffuf`, `-feroxbuster`, `-kiterunner.txt` | traffic only |
| `shoplab-subfinder.jsonl` | 2 host leads; staging and admin counted as out of scope |
| `shoplab-dnsx.jsonl` | host leads, one "points at … which does not resolve" |
| `shoplab-nmap.xml` | 2 service leads (8443 raised) |
| `shoplab-testssl.json` | 2 TLS leads |
| `shoplab-arjun.json`, `shoplab-x8.json` | parameter leads |
| `shoplab-graphql.json` | 4 operation leads, `deleteUser` raised |
| `shoplab-code-scan.sarif` | 2 code leads with file:line |
| `shoplab-trufflehog.jsonl`, `shoplab-gitleaks.json` | secret leads showing `value: [REDACTED:secret-…]`, never the value |
| `shoplab-gau.txt` | declared surface (Map → Tree), admin refused |

## 11. Drop folder

1. Import → Drop folder. **Expect** "Watching (on by default)" and the
   folder `~/ScopeLaceInbox/shoplab-local/` already created.
2. `cp examples/tool-results/shoplab-ffuf.json ~/ScopeLaceInbox/shoplab-local/`
   **Expect** within ~10 seconds: the file moves to `done/`, a notification.
3. Copy it again under another name. **Expect** "duplicate".
4. `ln -s /etc/hosts ~/ScopeLaceInbox/shoplab-local/link.json`.
   **Expect** it moved to `failed/` with a `.reason.txt` (links refused).
5. Kill switch on, drop a file. **Expect** it stays until you turn it off.
6. Switch watching off, drop a file. **Expect** it waits; switch on again and
   it is imported.

## 12. Leads

1. Leads page: filter by kind and status.
2. Open a lead, add a note, mark it Done. **Expect** the open count to drop.
3. Import the same tool file again. **Expect** no new copy; "seen in 2 imports".

## 13. Coverage

1. Coverage page: **expect** the current phase and percentage.
2. Items you imported tools for show a green signal ("Imported: …").
3. Mark items Done or N/A with a note. **Expect** the phase to move on once a
   phase has no open items. Overview shows the same phase and percentage.

## 14. Help

1. Click the **?** next to any page title. **Expect** Help, open on that topic.
2. Search "drop folder", "nuclei", "kill switch".

## 15. Scope suggestions and report

1. After the subfinder import (part 10), Scope & Targets → Scope suggestions
   lists `staging.shoplab.test`, never `admin.shoplab.test` (excluded).
   "Add to scope…" asks whether the program confirmed it; Cancel.
2. Report: **expect** the scope, your confirmed findings, the Coverage table
   with your notes, and a warning if hypotheses or leads are still open.
3. "Markdown" downloads `<program>-report-<date>.md`; "Print / PDF" opens the
   print dialog without the sidebar. Both show in Audit Log as `report.exported`.

## 16. Notifications and push

1. Notifications: imports, leads, findings, kill switch changes.
2. Settings → allow desktop alerts. Optional: ntfy URL and topic → "Send test"
   (password), the phone shows only a label and counts.

## 17. Hybrid with the VM

After [hybrid-setup.md](hybrid-setup.md): run httpx (or any reader's tool)
in the VM against ShopLab through Caido, saving the output into the shared
folder. **Expect** it imported automatically, and the traffic in Caido too.

## 18. Graph insight

1. Relationships: **Colour by** Risk, Roles, Tested. **Expect** borders,
   role dots and dashed "not tested" cards to change; the legend sits under
   the graph.
2. Click a link. **Expect** a panel with the evidence, one or more requests on
   each side and where the token or ID appears. "Compare requests" opens both
   side by side; "Access-control hypothesis" adds an unverified finding with
   test steps.
3. "Path from … to …": pick `/api/login` and `/api/cart/coupon`. **Expect** the
   hops lit up and "n hops".
4. Drag the clock slider left. **Expect** later endpoints to disappear.
5. PNG and SVG download the whole graph. Same controls on API Map.
6. Focus an endpoint, then switch to the Tree view. **Expect** the
   same endpoint focused, with its requests and leads one click away.

## 19. Access Matrix

1. Add "User A" and "User B". In "Credentials seen", give each fingerprint an
   owner. **Expect** columns per user, plus "No credentials".
2. Record ShopLab as two users (`pnpm lab:record`), import, assign the new
   fingerprints. **Expect** green/red/amber cells and hints in "Check".
3. API Map → Roles. **Expect** one dot per user on the cards they reached.

## 20. Endpoint queue and the case file

1. Endpoint queue lists endpoints with a score and reasons. Start one, then
   Tested. **Expect** it moves to Done and the progress bar grows.
2. Open an endpoint case file. **Expect** the same status buttons, reasons and
   "Seen as" users.

## 21. Compare and search

1. Traffic → open a request → "Compare…" fills A; pick B. **Expect**
   differing lines in red (A) and green (B); "Hide dates, IDs and lengths"
   removes noise.
2. Press ⌘K, type `orders`. **Expect** endpoints, requests and help; Enter opens
   the first.

## 22. Finding details

1. Findings → a card → "CVSS, CWE, attachments, where else…". Score it.
   **Expect** e.g. 6.5 for AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N, and the CVSS in
   the report.
2. Attach a PNG. **Expect** a thumbnail; an `.exe` is refused.
3. "Where else?" lists similar or linked endpoints; "Add as hypothesis"
   copies the steps there. Class chips filter the list.

## 23. Backup, restore, archive

1. Settings → Program data → passphrase twice → Download backup (password).
2. Restore it with a new id, e.g. `shoplab-copy`. **Expect** the same
   endpoints, findings, attachments and test users.
3. On the copy, type its id → Delete program. **Expect** it gone, the original
   untouched. All three appear in Audit Log.

## 24. TeamBoard (access control lab)

1. `pnpm start --lab` starts TeamBoard on http://127.0.0.1:4200 next to
   ShopLab. Create a program from `examples/scopes/teamboard-live.scope.json`.
2. `pnpm lab:record:teamboard` records Alice, Bob, Dave and Carol. Import the
   four HAR files **one at a time**; after each, Access Matrix → Credentials
   shows one new fingerprint: give it to that user.
3. **Expect** `GET /api/workspaces/{id}/tasks/{id}` and `GET /api/users/{id}`
   marked "several users on object route", `PATCH /api/tasks/{id}` "one user
   only", and IDs like `ws-101` and `u-201` grouped as `{id}`.
4. Try to confirm the six bugs by hand (as Carol, as Dave, without login), then
   load `labs/teamboard/answer-key.json` on Scorecard.

## 25. GraphLab (GraphQL lab)

1. `pnpm start --lab` starts GraphLab on http://127.0.0.1:4300. Create a
   program from `examples/scopes/graphlab-live.scope.json`.
2. `pnpm lab:record:graphlab`, then import `graphlab-alice.har` and
   `graphlab-bob.har` one at a time (name each fingerprint on Access Matrix),
   then `graphlab-schema.json`.
3. **Expect** Endpoints to list `POST /graphql#query.invoice`,
   `#mutation.login`, `#mutation.updatePost` and so on, never one bare
   `POST /graphql`; the API Map groups them as "graphql query" and "graphql
   mutation".
4. **Expect** Leads (kind route) to list every query and mutation from the
   schema, with `mutation setUserRole` marked low: the app never calls it.
5. Test by hand, then load `labs/graphlab/answer-key.json` on Scorecard.

## 26. WalletLab (business logic lab)

1. `pnpm start --lab` starts WalletLab on http://127.0.0.1:4400. Create a
   program from `examples/scopes/walletlab-live.scope.json`, then
   `pnpm lab:record:walletlab` and import both HAR files.
2. **Expect** Endpoints to list `POST /api/transfers`, `/api/withdrawals`,
   `/api/exchange`, `/api/vouchers/redeem`, `/api/referrals/claim`,
   `/api/subscriptions` and `GET /api/transactions/{id}` (IDs like `tx_9001`
   grouped).
3. Read the request bodies in Traffic and test by hand; then load
   `labs/walletlab/answer-key.json` on Scorecard.

## 27. Pre-recorded labs and the sign-in screen

1. Sign out. **Expect** the sign-in screen with the ScopeLace signpost on a
   turning radar, rising particles and a scanning band; the form slides in.
   A wrong password turns the emblem and form red for a moment; signing in
   pulses green before the app opens.
2. Program menu → **+ New program or lab**. **Expect** four lab cards.
   **Load** TeamBoard. **Expect** to land on Access Matrix of
   "TeamBoard (pre-recorded)" with Alice, Bob, Dave and Carol already named.
3. Back on the lab cards, TeamBoard now says **Open**. (After the first Load
   on the welcome page ScopeLace opens that program, so load the others from
   **New program**.) Load the others too;
   GraphLab also imports its schema (Leads), and every lab's answer key is
   stored hidden on the Scorecard until you reveal it.

## 28. Watch rules

1. Watch rules → type "Requests where the client sends a price" → **Draft
   with local AI** (needs Ollama with qwen3:8b). **Expect** a rule in the
   editor, already tested on your traffic (on WalletLab: a match on
   `/api/subscriptions`). Change anything, then **Save and watch**.
2. Click a ready-made rule (e.g. "Stack trace or debug output") → **Test on
   stored traffic** → Save. On GraphLab, try `search` with a quote through your
   proxy and import: **expect** a match and a notification.
3. Try a pattern like `(a+)+`. **Expect** it refused ("could make matching hang").
4. Findings → a card → **Watch for this elsewhere**. **Expect** a draft based
   on that finding.
5. Import new traffic. **Expect** only the new requests checked, a
   notification "Watch rules: N new matches", and matches you can mark
   Reviewed or Dismiss.

## 29. Interface and appearance

1. Settings & Logs → **Appearance**: pick an accent colour (or "Your colour"),
   a background tone, Compact density, Reduced motion. **Expect** the whole app
   to change at once and the preview to follow; **Default** puts everything back.
   In light mode, custom colours are darkened so text stays readable.
2. The sidebar is grouped Capture · Map · Test · Findings · System; click a
   group name to fold it (remembered). Watch rules and Leads show counts of
   new items; the strip at the bottom shows the drop folder, Caido sync and
   the AI queue (amber = a problem, click to go there).
3. Overview → **Test next** with the top five endpoints and tiles for new
   rule matches, access-matrix hints and open leads.
4. API Map → click a card. **Expect** the details beside the graph, not over
   it, and the graph re-fitted to the space left.

## 30. FileHub (file handling lab)

1. `pnpm start --lab` starts FileHub on http://127.0.0.1:4500, or load the
   pre-recorded FileHub from **+ New program or lab**.
2. **Expect** Endpoints to group share links as `GET /s/{token}` and signed
   links as `GET /api/signed/{id}`, next to `GET /api/files/download`,
   `POST /api/files` and `DELETE /api/files/{id}`.
3. Look at the download name, the upload's declared type and size, the share
   token (decode it) and the signed link's parameters; test by hand; then load
   `labs/filehub/answer-key.json` on Scorecard.

## 31. Browser extension

1. Install it (Import → Browser extension shows how) in the Firefox
   `research` profile or Chrome.
2. Create a key (asks for your password). **Expect** it shown once, then only
   its first characters in the list.
3. With `pnpm start --lab` running, open http://127.0.0.1:4200 (TeamBoard),
   F12 → **ScopeLace** → address `http://127.0.0.1:8765`, the key, hosts
   `127.0.0.1:4200` → Test connection → Start recording. Sign in as Alice and
   click around. **Expect** the counters to rise and the requests to appear in
   Traffic of the program the key belongs to (create one from
   `teamboard-live.scope.json`).
4. Add `127.0.0.1:4100` to the hosts and browse ShopLab. **Expect** "refused"
   to rise: it is outside that program's scope.
5. Revoke the key. **Expect** the panel to stop with "Unknown or revoked key".

## 32. Guided setup and the new logo

1. Sign out. **Expect** the graph-signpost emblem (an F made of a route, an
   arrow and a target ring) drawing in on the radar, and the tagline
   **Map · Test · Prove**. The browser tab shows the same mark.
2. Sign in → **+ New program or lab**. Under **Set up a program**: name
   `Practice`, permission `Own lab`, confirmed by you → Next.
3. Targets: type `127.0.0.1:4200` and a second line `not a host`. **Expect**
   an error under the box and **Next** disabled. Remove the bad line.
   **Expect** `include 127.0.0.1:4200 (http/https)` listed.
4. Rules: add header `X-Bug-Bounty: me`; leave the noise filters as they are
   → Next. **Expect** the scope file with `testing` and `capture` sections.
   **Create this program**. **Expect** the Import page of `practice`.

## 33. Testing rules and capture filters

1. Load the TeamBoard lab (Load), open **Scope & Targets**. Under **Testing
   rules** add `X-Bug-Bounty: me` and save (password). **Expect** "N of N
   requests break these rules": the recorded sessions never sent it.
2. Try a header named `Authorization` or a value with a line break.
   **Expect** it refused.
3. Operations → run **Program header rules**. **Expect** one observation per
   host: "Requests without X-Bug-Bounty".
4. Under **Capture filters** tick images/fonts/CSS. Import
   `examples/` traffic that has static files, or browse a lab with the
   extension. **Expect** "Noise skipped by the capture filters: N static" on
   the import result, and no `.png`/`.css` endpoints.
5. In the extension panel, paste the program's key → **Load program scope**.
   **Expect** the hosts, exclusions and noise boxes filled in, and a reminder
   of the required header.

## 34. Next to test, the endpoint page and proof of concept

1. **Test queue → Next to test**. **Expect** one list mixing endpoints to test (with
   reasons), watch-rule matches, leads and unverified AI ideas; the buttons at
   the top filter by kind; the sidebar shows a count.
2. Click an endpoint row. **Expect** the endpoint page on its **Requests** tab
   with a **Next steps** box above the tabs.
3. **Copy for Caido Replay** and paste into a text editor. **Expect**
   `GET /path HTTP/1.1`, a `Host:` line and masked values as
   `[REDACTED:…]`, with a warning above the request.
4. **Who can call it**: **Expect** a row per named test user with statuses.
5. **Ideas & findings** → create or pick a finding. Back on **Requests**,
   **Add to finding** one request as *baseline* and another as *proof*.
   Confirm the finding (with a note) on Findings. **Expect** under the
   finding: *Proof of concept* with both requests.
6. **Report**. **Expect** the finding with both requests and responses side by
   side, "What differs" lines, and in the Markdown export a `curl` block.

## 35. Your own app, and replays through Caido

Follow [test-your-app.md](test-your-app.md) with an app of your own. Along
the way, check one thing about Caido: send a captured request again from
**Caido Replay** (changed or not) and wait for the next sync. **Expect** it
in Traffic with a fresh time. If it does not appear, note your Caido
version: the sync reads Caido's request history, and replayed requests may be
kept apart in some versions.

## 36. What is new: roles, goals, contracts and the big-screen layout

About 40 minutes, on TeamBoard (one-click lab) unless a step says otherwise.
Write down anything that does not match **Expect**.

1. **Who is testing.** + New program → the first step asks *Who is testing?*
   Pick **QA**. **Expect** the HackerOne/Bugcrowd import to disappear. Cancel,
   and in TeamBoard's Settings switch between Security research, QA and Both.
   **Expect** Coverage, the rule packs order and the Overview first steps to
   follow each choice.
2. **First steps.** Overview. **Expect** a *First steps* card with traffic and
   test users already ticked. Hide it with ×; it stays hidden for this program.
3. **Big screen.** Make the browser full screen on your largest monitor.
   **Expect** Overview in two columns (work on the left, status on the right),
   graphs on Map filling the window, and no large empty boxes.
4. **What this traffic shows.** Traffic. **Expect** plain sentences
   above the charts, one saying test users got different answers, with a
   *Look* link to the Access Matrix.
5. **Goal map.** Findings → Goal map. Add "Read another workspace's tasks",
   link `/api/workspaces/{id}/tasks` and one idea. **Expect** the map to draw
   goal → endpoint → idea; mark the goal *Met* and see it turn green.
6. **Contract.** Import `examples/declared/teamboard-openapi.yaml` on
   Import, then Traffic → Contract. **Expect** 10 documented operations, all
   called, and `$.apiKey is not in the document` on `/api/me` and
   `/api/users/{id}`: the lab's planted data exposure, found by comparing
   answers with the contract. Try it with your own app's OpenAPI file too.
7. **JavaScript versions.** Attack surface → Hosts & subdomains → Routes in JavaScript on a
   program where the app was deployed twice while you browsed. **Expect** one
   entry per bundle with *new in this version* and the routes added or
   dropped.
8. **Exports.** Report → *Test cases (CSV)* opens in a spreadsheet with one row
   per endpoint; *Status page* is one printable page without any request.
9. **Rule packs.** Rules & tools → Watch rules → *Share my rules*, then *Import a pack
   file* with that file. **Expect** "N you already have", nothing doubled.
10. **Your model server.** Rules & tools → AI models → Your model server: pick your
    server, *Test connection*, choose models per job, save. With LM Studio or
    vLLM started with a key, enter it. **Expect** "A key is saved" afterwards,
    and never the key itself.
11. **MCP.** Settings → Command line → create a key → *Use it from your AI
    client (MCP)*; paste the configuration into Claude Desktop or Cursor and
    ask "which endpoints are untested?". **Expect** an answer from this
    program, and no tool that can change anything.
12. **Appearance.** Settings → Appearance → *Text size: Large* and *Status
    colours: Colour-blind safe*. **Expect** everything larger, and tested /
    warning / error in blue, orange and purple across the app.

## 37. QA mode, the first QA day and suggested test cases

Use the TeamBoard lab. Each check is also a scenario in the [test plan](maintainers/test-plan.md).

1. **First QA day.** + New program or lab → TeamBoard → *Start the QA day*.
   **Expect** Overview with "Your first QA day · 1 of 7 done" and a short QA
   sidebar (Overview, Import, Requests, Endpoints to test, Test cases,
   Defects, Report); everything else under *More tools*.
2. **Suggested test cases.** Test cases → *Suggest test cases*. **Expect** a
   list per endpoint (works, another user's record is refused, refused when
   signed out, invalid input refused, unknown ID answers 404) with the
   expected result. Untick a kind, *Add N test cases*, then *Suggest* again:
   **expect** the added ones are no longer offered.
3. **The day, step by step.** Fail a case with what happened, *Log defect*,
   then on the Retest queue *Mark fixed* and *Verified* (or *Reopen*). Save a
   test run, then Report → *Export…*. **Expect** the guide to tick each step
   as you go and leave once all seven are done.
4. **Done for today.** Overview. **Expect** the cases run and failed, defects
   logged, waiting for retest and open; *Copy as a stand-up note* puts the
   same in plain text on the clipboard.
5. **Tags explained.** Endpoints to test: hover or tap a tag such as *record
   ID in the URL*. **Expect** one sentence on what it means and what to check.
6. **Review a finding.** Defects → open one → *Review this finding*. **Expect**
   a verdict, what is missing, one check to settle it and *Use expected and
   actual*.
7. **CI results.** Drop a JUnit XML file in the program's drop folder.
   **Expect** within a minute the matching test cases marked passed or
   failed, and new ones tagged *automated*.
8. **Security mode again.** Settings → Who is testing → Security research.
   **Expect** the full sidebar, Findings and the Access Matrix line
   on Overview.

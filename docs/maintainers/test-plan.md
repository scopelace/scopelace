# Test plan

What has to pass before a public release, part by part and on every
operating system ScopeLace is built for. Each scenario says what to do and
what you should see, and whether an automated test already covers it. Tick
the boxes in a copy of this file (or an issue) for the release you are
testing.

The step-by-step tour of every feature is the [testing guide](../testing-guide.md);
this plan is the checklist that decides whether a version ships.

## 1. Automated tests

| Layer | What it covers | Where it runs | Command |
| --- | --- | --- | --- |
| Core unit tests | Parsers and readers, redaction, scope, ranking, report, suggested cases | CI: macOS, Ubuntu, Windows × Node 22 and 24 | `pnpm test` |
| Dashboard unit tests | Components and helpers (stand-up note, model size, tag explanations…) | Same | `pnpm test` |
| API tests | Every route end to end on a fresh database: import, QA workflow, team files, drop folder, AI with a mock model | Same | `pnpm test` |
| Secrets scan | No real-looking secret in the repository | Same | `pnpm secrets:scan` |
| Bundle smoke test | The packaged app starts from its own Node.js with an empty data folder; the one-line installer works | CI: all three systems | `node scripts/smoke-bundle.mjs` |
| Browser tests | The dashboard in Chromium against the labs, a mock model and every page (phone width, accessibility checks) | CI: Ubuntu; locally on the Mac | `pnpm build && pnpm test:e2e` |

**Gate:** all of the above green on the release commit, on every system in
the matrix. A red run is fixed, never re-run until it passes by luck.

## 2. Each operating system

Run these on a real machine (not only CI) once per release. CI proves it
builds and starts; a person proves it is usable.

| # | Scenario | Expect | macOS (Apple Silicon) | macOS (Intel) | Ubuntu / Debian | Fedora | Windows 11 | Windows 10 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| OS-1 | Install with the one-line installer ([install](install.md)) | `scopelace` command available; no admin rights needed | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |
| OS-2 | Start, open `http://127.0.0.1:8765` | Sign-in screen; the address is loopback only | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |
| OS-3 | Start with a host other than 127.0.0.1 | Refuses to start, says why | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |
| OS-4 | Port 8765 already in use | Clear message; `SCOPELACE_PORT` works | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |
| OS-5 | Data folder in the documented place, also with a space or non-ASCII letter in the user name | Starts; files created there | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |
| OS-6 | Import a HAR with the file picker and by dragging | Preview, then stored | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |
| OS-7 | Drop folder: drop a HAR, a JUnit XML, a .jtl | Imported within a minute; JUnit updates test cases | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |
| OS-8 | Browser extension in Chrome and Firefox sends traffic | Capture health shows it; out-of-scope refused | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |
| OS-9 | Local model (Ollama or LM Studio) reachable; ask about a request | Answer within the time limit | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |
| OS-10 | Report → Print / PDF | Cover, contents, page numbers, no cut tables | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |
| OS-11 | Backup with a passphrase, restore as a new program | Same counts; wrong passphrase refused | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |
| OS-12 | Team folder on a synced folder (Dropbox, Syncthing or a share) between two machines, one of them another system | Each sees the other's work within two minutes | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |
| OS-13 | Desktop notifications | Shown once allowed; silent when off | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |
| OS-14 | Update to the next version | Data kept; database migrated | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |
| OS-15 | Uninstall | Program removed; data folder kept unless you delete it | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |
| OS-16 | Dark and light theme, 200% zoom, phone width in the browser's device mode | Readable; no text cut off | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |

Windows only: also run from PowerShell and from cmd, with Windows Defender
on, and with a data folder on a second drive. See [windows-check](windows-check.md).

## 3. Each part of the app

**Auto** names the automated test that covers the scenario; "by hand" means
a person checks it. Every scenario marked by hand is done once per release.

### Program, scope and safety

| # | Scenario | Expect | Auto |
| --- | --- | --- | --- |
| S-1 | Guided setup: name, who is testing, hosts, exclusions | Program created; exclusions listed first | command-center.spec |
| S-2 | Load a platform scope export (HackerOne, Bugcrowd) | Rules and exclusions read | API tests |
| S-3 | Traffic for a host outside scope | Refused before storage; counted as "Not stored: outside scope" | API tests |
| S-4 | Kill switch on | Nothing stored until off | API tests |
| S-5 | Secrets in requests and responses (tokens, cookies, keys, in comments too) | Shown as [REDACTED:…] everywhere, export included | API tests |
| S-6 | A request from another web page to the API | Refused (no CSRF, no foreign origin) | API tests |

### Capture

| # | Scenario | Expect | Auto |
| --- | --- | --- | --- |
| C-1 | Import HAR, Burp XML, ZAP, Postman, Insomnia, Bruno, OpenAPI, curl | Preview, then stored; declared surface listed | API + core tests |
| C-2 | Tool results: nuclei, ffuf, Trivy, sqlmap, JMeter, k6 and the rest | Read into traffic, leads or findings to verify | core tests |
| C-3 | Drop folder, same file twice | Imported once, second marked duplicate | API tests |
| C-4 | Caido / ZAP live sync | New requests appear; resumes after restart | by hand |
| C-5 | Browser extension | Traffic arrives; token required | by hand |

### Attack surface

| # | Scenario | Expect | Auto |
| --- | --- | --- | --- |
| U-1 | Map (by resource, list), Relationships (cards around one endpoint, path as steps) | Readable at any window size, nothing jumps when it is resized | graph tests |
| U-4 | Hosts & subdomains | One card per root domain, hosts nested under their parent subdomain with alive dot and tested count; Find a host narrows; clicking a host shows its details, scope button and endpoints; Table keeps every column and the scope buttons | command-center.spec, host-tree.test |
| U-5 | Map by resource | One card per resource with a tested bar; a row selects its endpoint and shows its links beside the cards; Show more; search and links only | command-center.spec |
| U-7 | Start here and folder actions | Start here lists up to five untested endpoints by score with their reasons; cards follow the score; a folder's ✓ marks it tested, ⏭ skips only the untested, Skip static files skips untested static files, Undo puts each back | command-center.spec, insight.e2e |
| U-6 | Sidebar of jobs | Twelve entries, none named after its group; every page is a tab of one; one name per page in sidebar, tabs and breadcrumb; the focused endpoint stays across Map tabs; lab pages only in a lab | nav.test, command-center.spec |
| U-2 | Access Matrix with two or more users | Who got what; same-object rows flagged; Overview line | zz-new-views |
| U-3 | Ranking tags | Each explains itself on hover, tap or focus | zz-new-views, reasons.test |

### Test

| # | Scenario | Expect | Auto |
| --- | --- | --- | --- |
| T-1 | Next to test | One row per endpoint for model ideas; ideas from small models (8B or less) hidden until shown; checks and endpoints with Tested and Skip in the same list | model-size.test, command-center.spec |
| T-2 | Endpoint page | Opens on Requests; copy for Caido / curl; compare two | command-center.spec |
| T-3 | Back from Proxy | Your resend shown with what changed | command-center.spec |
| T-4 | Ask about a request; review a finding | Answer with evidence lines; expected/actual used in one click | ask API test, zz-new-views |

### QA

| # | Scenario | Expect | Auto |
| --- | --- | --- | --- |
| Q-1 | QA mode | Short sidebar, QA names, security pages under More tools | zz-new-views |
| Q-2 | Start the QA day | TeamBoard in QA mode; seven steps tick themselves | zz-new-views, qa-workflow API |
| Q-3 | Suggest test cases | Proposals per endpoint; picked ones added once | zz-new-views, qa-workflow API, suggest-cases.test |
| Q-4 | Test case → failed → defect → fixed → verified / reopened | Lifecycle with history; retest queue | qa-workflow API, zz-new-views |
| Q-5 | JUnit / Newman import and drop folder | Results on cases; new cases tagged automated | qa-workflow + hybrid API |
| Q-6 | Test runs, compare, release gate, sign-off | Verdict and decision kept per run | qa-workflow API, zz-new-views |
| Q-7 | Done for today, stand-up note | Counts since midnight; note copies | done-today.test, zz-new-views |
| Q-8 | CI: `scopelace results junit.xml`, then `gate --suite smoke --fail` | Results land on cases; exit 1 while no-go, 0 once met; the example workflow runs on a self-hosted runner | cli API test |
| Q-9 | Watch rules, every button | Pack views, switch on/off, show rules, remove; rule by hand with conditions added and removed, tested, saved, cancelled; ready-made rule; rule off/on at once, run, run all, delete; match filters, Reviewed, Dismiss; share and import a pack file | zz-watch-rules |
| Q-10 | QA quality pack | Slow, heavy, code values, error in a 200, HTML from an API, 429, placeholders, no title or language; quiet on a normal page and JSON | packs.test |
| Q-11 | Run environment and slowdowns | A run keeps its environment and owner; comparing two runs lists endpoints clearly slower; the report shows the environment | test-runs API test, test-runs.test |
| Q-12 | Checks over many requests | The same write accepted twice within a second; 10 or more calls to one endpoint within 2 seconds; not a slow repeat or calls spread out | checks.test |
| Q-13 | Coverage by role | One column per test user plus Guest; a cell records Verified, Pending review, Failed or N/A per environment with a note; Clear returns it to Not recorded; observed traffic is shown apart; Called but not recorded keeps the gaps; results survive team merges (newer wins) and test-user renames | role-coverage.e2e, zz-new-views |
| Q-20 | Flow | Show as → Flow draws host, resources and endpoints left to right; untested with a score; +N more opens a resource; an endpoint opens its details and stays focused in Cards | zz-new-views |
| Q-21 | Assign test cases | Assigned to on a case and Assign the N shown; Mine, Unassigned and per-person filters; a tester's merged file brings back newer results, an older file does not undo a newer assignment | zz-new-views, qa-workflow |
| Q-22 | Report a problem | Help → Report a problem → Copy system details: version, system, browser, services, recent errors; no URLs, hosts, IPs, e-mails, tokens or home folder | zz-new-views, notifications.e2e, report-problem |
| Q-19 | Roles side by side | One folder tree with a column per role; opens on the first filter with rows; same object shows the object ID and a compare link; folders fold; a role switches off; not tried by every role shows gaps | zz-new-views, role-tree.test |
| Q-18 | Investigate | A test user shows tokens with their issuer, endpoints reached and IDs answered; an ID also answered for another user is marked and opens the ID view with every user; a user there switches back; an endpoint focuses below | zz-new-views, role-coverage API test |
| Q-17 | Fill column or row | Fill the Guest column with N/A over the endpoints shown, only empty cells; fill a row; Undo restores; a bad cell writes nothing | zz-new-views, role-coverage API test |
| Q-16 | Report with coverage by role and what changed | Report has Coverage by role per environment (summary counts only, full has the table and Failed notes), a role-coverage CSV and JUnit suites per test user; What changed in the application after a second import, in the retest version | role-coverage API test |
| Q-15 | Token flow | Tokens & IDs opens with lanes Issued by → Token → Sent to; a login lane counts tokens and endpoints; clicking an endpoint focuses it below; no sideways scroll at phone width | zz-new-views, relations.test |
| Q-14 | What changed | B picked by import; counts for newly observed, answer changed, tested-then-changed and not seen; only changes drawn on a fixed map; a change shows per-user details and A/B side by side; Back to untested clears the retest; kinds switch off | zz-new-views |

### Findings and report

| # | Scenario | Expect | Auto |
| --- | --- | --- | --- |
| R-1 | Findings board / Defects board | Ideas stay unverified until confirmed by hand | command-center.spec |
| R-2 | Report export: full, summary, retest; cover, contents, page breaks | Preview matches the file; preview is not counted as an export | qa-workflow API |
| R-3 | Defects CSV, JUnit, Markdown | Opens in Jira import / CI / an editor | API tests |
| R-4 | Print to PDF | See OS-10 | by hand |
| R-5 | Coverage with OWASP references | WSTG and ASVS 5.0 chips link to the standards; the report table has an OWASP column and items done per ASVS chapter, worded as evidence, not compliance | leads API test |

### Team, data and system

| # | Scenario | Expect | Auto |
| --- | --- | --- | --- |
| D-1 | Share once by file, merge | No duplicates; authors kept | API tests |
| D-2 | Team folder | Merged every minute; claims visible | API tests + OS-12 |
| D-3 | Backup / restore | See OS-11 | API tests |
| D-4 | Notifications and ntfy push | Bell, desktop, phone (counts only) | API tests + by hand |
| D-5 | Settings in QA mode | Technical details folded | zz-new-views |
| D-6 | Every page opens without an error, at desktop and phone width | No console errors; accessibility checks pass | zz-every-page, zz-a11y |

### Labs

| # | Scenario | Expect | Auto |
| --- | --- | --- | --- |
| L-1 | Load each pre-recorded lab | Program with users named | API tests |
| L-2 | Live labs (`pnpm start --lab`) | Planted bugs found by the documented path | *-live.spec |

## 4. Release decision

A version ships when:

1. Every automated layer is green on the release commit (section 1).
2. Every OS scenario is ticked on at least one Mac, one Linux and one Windows
   machine (section 2).
3. Every "by hand" scenario in section 3 is ticked.
4. Two people who did not build it finished **Start the QA day** and one
   security walkthrough of a lab without help, and what confused them is
   fixed or written down as a known issue.

# Status and roadmap

**Version 1.1.0.** The CI workflow runs
every check on all three (lint, types, about 920 unit and API tests, the secrets scan, a dependency
audit, and the release bundle started and installed on each platform),
plus about 75 browser tests on Linux. Manual scenarios per platform and per
part are in [test-plan.md](maintainers/test-plan.md).

## New in 1.1

- Four stages (Capture, Understand, Test, Report) with where each stands.
- Test cards and Send to Analysis; who reached an operation, and a finding's
  request sequence in the report.
- Capture time, import time and source on every request, with filters.
- Check for updates (only when pressed); a database copy before any database
  change. The database itself is not encrypted: use full-disk encryption.

## What is in ScopeLace

- **Capture and import:** live sync from Caido, Burp and ZAP; HAR, Burp XML,
  OpenAPI, Postman and curl; result files of more than 40 security, cloud and QA
  tool formats and the QA
  formats (JUnit, Newman, Insomnia, Bruno, JMeter, k6); a browser extension.
- **Scope and safety:** one scope check for every source, secrets masked as
  fingerprints, kill switch and expiry, step-up password, loopback only.
- **Attack surface (App map for QA):** Hosts & subdomains, Endpoints, Endpoints
  by resource (cards with Start here, or a folder list) and Tokens & IDs,
  Access Matrix for test users, New since last import, Spec vs traffic against
  an OpenAPI document.
- **Testing and findings:** what to test next with the reason for each,
  coverage checklist, rule packs (OWASP web 2025, API 2023, stacks), findings
  with proof, retest against the captured proof, goal map.
- **QA:** QA mode with plain names, the guided first QA day, test cases
  (written, imported, suggested, from automated runs), defects with retest,
  test runs per build, release gate and sign-off, Done for today.
- **Reports:** Markdown, HTML and PDF; per role; copy a finding for
  HackerOne, Bugcrowd, Intigriti or a ticket.
- **AI, optional:** a local model (Ollama or any OpenAI-compatible server);
  cloud models (Claude, OpenAI, DeepSeek and others) only when switched on per
  program and per job, audited and with a monthly limit. AI never acts: it
  suggests, a person decides.
- **Automation:** command line (`import`, `query`, `retest`, `results`,
  `gate`, `report`), a read-only MCP server, team sharing by encrypted file.

## Decisions on record

- ScopeLace never sends requests to targets. Requests are changed and resent
  in your proxy; ScopeLace reads them back and keeps the evidence.
- It listens on this computer only. Teams share work as encrypted files, not
  through a shared server.
- Its own AI never calls outside tools and never chains attacks; the MCP
  server it offers to your AI client is read-only.
- No telemetry, analytics or update check.

## Ideas for after 1.0

Contributions welcome; open an idea issue first.

- OWASP WSTG and ASVS references on the coverage checklist.
- A community collection of tool readers, rule packs and lab captures.
- A container image that publishes the port to `127.0.0.1` only.
- More tool readers and more labs.

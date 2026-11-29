# Contributing

Thank you for helping. Tool readers, watch rules, lab exercises, bug
reports, documentation, tests and translations are all welcome.

## Licence and the CLA

ScopeLace is licensed under the [AGPL-3.0](LICENSE). Before your first pull
request is merged, sign the [Contributor License Agreement](CLA.md): a bot
asks you to post one comment, once. You keep the copyright to your work; the
CLA lets the maintainer also offer ScopeLace under other terms (for example a
commercial licence) and change the licence of future versions. Do not
contribute code you cannot license this way, such as code copied from a
project under another licence.

## Set up

```sh
pnpm install
pnpm check
```

`pnpm install` points Git at `.githooks/`, whose pre-commit hook refuses
commits that contain likely secrets. `pnpm check` runs lint, type check, unit
and API tests and the secrets scan; `pnpm test:e2e` runs the browser
walkthrough (it builds first).

## Good first contributions

### A tool reader

A reader turns one tool's output file into traffic, findings or leads. It
never runs the tool.

1. **Sample file.** Add `examples/tool-results/shoplab-<tool>.<ext>`: real
   output format, synthetic content. Point it at the ShopLab hosts
   (`*.shoplab.test`) and include at least one result that is out of scope
   (for example `cdn.thirdparty.test`), so the tests show it is dropped.
2. **Parser.** In `packages/core/src/adapters/` (`tools-more.ts` is a good
   neighbour), write `looksLike<Tool>(text)`, a cheap and specific check of
   the format, and `parse<Tool>(text): ToolResults`. Use the helpers in
   `tool-helpers.ts` (`records`, `httpUrl`, `str`, `when`, `MAX_LINES`): they
   cap sizes and refuse non-HTTP URLs.
3. **Register.** Add the id to `ToolId` in `tools.ts` and an entry to
   `TOOL_READERS` in `tool-readers.ts`. Order matters, because the first
   detector that matches wins, so put a specific format before a generic one.
4. **Test.** Add the file to `FILES` in `packages/core/test/tools-more.test.ts`
   and add a test for what your parser extracts. The shared tests then check
   that every sample is detected by its own reader only.
5. **Document.** Add a row to [docs/toolkit.md](docs/toolkit.md) with the
   output option to use.

Tool results go through the same scope check and redaction as proxy traffic.
A reader does not need its own scope logic, and must not add any.

### A watch rule or rule pack

Rules are conditions over stored traffic: `request.path`, `response.status`,
`response.headers`, `response.body` and more (`RULE_TARGETS` in
`packages/core/src/rules/watch.ts`). Packs live in
`packages/core/src/rules/packs*.ts` and are registered in `RULE_PACKS`.

- A match means "look at this", never "confirmed". Write the description as
  what the person should check by hand.
- Rate known issues as the public advisory does, and give the reference
  (CVE or vendor) in `ref`.
- `packages/core/test/packs.test.ts` checks every pack. Add a case that
  matches and one that must not.
- Rules only read traffic you already have. A rule that would need new
  requests to be sent does not belong here.

### A lab exercise

Each lab in `labs/` is a small deliberately vulnerable app that listens on
loopback only, with an `answer-key.json`. Each bug in the key has an id, a
class, the endpoint, keywords, and a `hint` that becomes a mission step in
the app.

1. Add the bug to the lab's `server.mjs`, with synthetic data only.
2. Add it to `answer-key.json`, and add a test in the lab's `test/` that
   shows the bug is there.
3. Re-record the pre-recorded session (`pnpm lab:record`,
   `pnpm lab:record:teamboard` …), so *Load* shows it too.

### A bug report

Use the bug report template. Say which page, what you did, what you expected
and what you saw. Leave out real traffic, hosts and tokens: describe them,
or reproduce the bug on a lab.

## Before you open a pull request

- `pnpm check` passes.
- New behaviour has tests. Safety features (scope, redaction, approval) need
  a negative test that shows the unsafe case is refused.
- Example data is synthetic: reserved hosts (`*.test`, `example.com`),
  reserved email domains, and credentials marked `FAKE` or `EXAMPLE`. The
  test suite enforces this.
- User-facing changes get a line in [CHANGELOG.md](CHANGELOG.md).

## Rules that are not negotiable

- ScopeLace never sends requests to targets. Requests are changed and resent
  in the researcher's proxy; ScopeLace reads them back.
- AI output must never trigger an action by itself.
- Nothing is sent to a cloud service unless the user opted in, confirmed
  their password and reviewed the redacted content.
- The API listens on loopback only. Collaboration happens through encrypted
  files, not by opening the server to a network.

## Reporting a vulnerability in ScopeLace

Do not open a public issue. Follow [SECURITY.md](SECURITY.md).

## Code of conduct

By taking part you agree to follow [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## What and why

<!-- One or two sentences. Link the issue if there is one. -->

## Checks

- [ ] `pnpm check` passes
- [ ] New behaviour has tests; a safety change (scope, redaction, step-up, kill switch) has a test showing the unsafe case is refused
- [ ] Example data is synthetic (`*.test` hosts, `FAKE`/`EXAMPLE` credentials)
- [ ] CHANGELOG.md has a line for anything a user would notice
- [ ] Nothing here sends requests to targets, lets AI act on its own, or opens the API beyond loopback
- [ ] I have signed the [CLA](../CLA.md) (the bot asks on your first pull request)

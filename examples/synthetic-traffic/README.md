# Synthetic traffic

Fixtures here are invented. They follow two rules, enforced by
`packages/core/test/synthetic-data.test.ts`:

- Every host is reserved for testing: `*.test`, `*.example`, `*.invalid`,
  `*.localhost`, `example.com/.net/.org`, `localhost` or `127.0.0.1`.
- Every email uses a reserved domain, and every credential contains `FAKE`
  or `EXAMPLE`.

`shoplab-basic.har` has 9 requests against the future ShopLab demo app,
deliberately including out-of-scope traffic (an excluded admin host, an
excluded payments path, a third-party CDN) so later steps can prove that
scope enforcement and redaction work. Never add real captured traffic here.

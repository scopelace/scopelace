# GraphLab

A small, **deliberately vulnerable** GraphQL API for ScopeLace labs: a
publishing platform where authors write posts and pay invoices. Its theme is
**GraphQL**: one URL for everything, introspection, nested objects, aliases.
Never deploy it publicly. It listens on 127.0.0.1 only, has no dependencies
(a tiny GraphQL engine is included) and makes no outbound connections. All
people and data are invented.

```sh
pnpm lab:graphlab                # http://127.0.0.1:4300 (POST /graphql)
pnpm lab:record:graphlab         # Alice's and Bob's HAR + the schema into captures/
```

| User | Password | Role |
| --- | --- | --- |
| `alice@graphlab.test` | `FAKE-alice-pass` | Author |
| `bob@graphlab.test` | `FAKE-bob-pass` | Author |

## Suggested walkthrough

1. Create a program from `examples/scopes/graphlab-live.scope.json`.
2. Import `graphlab-alice.har` and `graphlab-bob.har` (one at a time, naming
   each fingerprint on Access Matrix), then `graphlab-schema.json`: the GraphQL
   reader turns every query and mutation into a lead, sensitive mutations
   flagged.
3. ScopeLace splits `POST /graphql` per operation (`#query.invoice`,
   `#mutation.updatePost`), so Endpoints, the API Map, Access Matrix and Test
   Next work per operation. Compare what the schema offers (Leads) with what
   the app really calls.
4. Test by hand through your proxy, record findings, then load
   `answer-key.json` on the Scorecard.

There are six planted bugs. Try first; `pnpm --filter @scopelace/lab-graphlab
test` proves each one. `POST /api/__lab/reset` restores the starting state.

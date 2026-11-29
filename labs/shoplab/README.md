# ShopLab

A small, **deliberately vulnerable** online shop for ScopeLace labs.
Never deploy it publicly. It listens on 127.0.0.1 only, has no dependencies
and makes no outbound connections. All users and data are invented.

```sh
pnpm lab:shoplab                 # http://127.0.0.1:4100
pnpm lab:record                  # record Alice's and Bob's browsing as HAR into captures/
```

Then in the Command Center: create a program from
`examples/scopes/shoplab-live.scope.json`, import both HAR files, run AI
triage, and load `labs/shoplab/answer-key.json` on the Scorecard page.

Test users: `alice@shoplab.test` / `FAKE-alice-pass`, `bob@shoplab.test` /
`FAKE-bob-pass`. `POST /api/__lab/reset` restores the starting state (it is
excluded from the lab scope on purpose).

There are four planted bugs. Try to find them before opening
`answer-key.json`. `pnpm --filter @scopelace/lab-shoplab test` proves each
one exists.

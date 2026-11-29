# WalletLab

A small, **deliberately vulnerable** e-wallet for ScopeLace labs. Its theme
is **business logic**: the bugs are not in parsing or access checks but in the
rules about money: signs, timing, rounding, normalisation, trust. No real
money exists. Never deploy it publicly. It listens on 127.0.0.1 only, has no
dependencies and makes no outbound connections. All people and data are
invented.

```sh
pnpm lab:walletlab               # http://127.0.0.1:4400
pnpm lab:record:walletlab        # Alice's and Bob's normal use as HAR into captures/
```

| User | Password | Starts with |
| --- | --- | --- |
| `alice@walletlab.test` | `FAKE-alice-pass` | 100.00 EUR |
| `bob@walletlab.test` | `FAKE-bob-pass` | 50.00 EUR, 20.00 USD |

## Suggested walkthrough

1. Create a program from `examples/scopes/walletlab-live.scope.json`, or load
   the pre-recorded lab from the welcome page.
2. Business-logic bugs hide in what the app *allows*, so read the request
   bodies (Traffic Explorer, Compare Requests) and ask, per field: what if it
   is negative, tiny, sent twice at once, written differently, or chosen by me?
3. Test by hand, record findings, then load `answer-key.json` on the Scorecard.

There are six planted bugs. Try first; `pnpm --filter @scopelace/lab-walletlab
test` proves each one. `POST /api/__lab/reset` restores the starting state.

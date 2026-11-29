# FileHub

A small, **deliberately vulnerable** file sharing app for ScopeLace labs. Its
theme is **file handling**: downloads by name, uploads, share links, signed
links and quotas. Every file lives in memory (a small virtual disk): nothing is
read from or written to your real file system. Never deploy it publicly. It
listens on 127.0.0.1 only, has no dependencies and makes no outbound
connections. All people and data are invented.

```sh
pnpm lab:filehub                 # http://127.0.0.1:4500
pnpm lab:record:filehub          # Alice's and Bob's normal use as HAR into captures/
```

| User | Password | Has |
| --- | --- | --- |
| `alice@filehub.test` | `FAKE-alice-pass` | report.pdf, avatar.png |
| `bob@filehub.test` | `FAKE-bob-pass` | contract.txt |

## Suggested walkthrough

1. Create a program from `examples/scopes/filehub-live.scope.json`, or load the
   pre-recorded lab from the welcome page.
2. File bugs hide in names, types, links and sizes: look at how the download
   name, the upload's declared type and size, the share token and the signed
   link's parameters are built (Traffic Explorer, Compare Requests).
3. The ready-made watch rules and the Access Matrix help; then test by hand
   and load `answer-key.json` on the Scorecard.

There are six planted bugs. Try first; `pnpm --filter @scopelace/lab-filehub
test` proves each one. `POST /api/__lab/reset` restores the starting state.

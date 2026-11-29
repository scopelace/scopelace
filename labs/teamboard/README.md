# TeamBoard

A small, **deliberately vulnerable** team task board for ScopeLace labs. Its
theme is **access control**: two companies (Acme and Globex) share one
service, and each person has a role per workspace (owner, admin, member,
viewer). Never deploy it publicly. It listens on 127.0.0.1 only, has no
dependencies and makes no outbound connections. All people and data are
invented.

```sh
pnpm lab:teamboard               # http://127.0.0.1:4200
pnpm lab:record:teamboard        # record four users' normal work as HAR into captures/
```

| User | Password | Role |
| --- | --- | --- |
| `alice@teamboard.test` | `FAKE-alice-pass` | Owner of Acme (`ws-101`) |
| `bob@teamboard.test` | `FAKE-bob-pass` | Member of Acme |
| `dave@teamboard.test` | `FAKE-dave-pass` | Viewer at Acme (read only) |
| `carol@teamboard.test` | `FAKE-carol-pass` | Owner of Globex (`ws-102`), another company |

## Suggested walkthrough

1. In ScopeLace, create a program from `examples/scopes/teamboard-live.scope.json`.
2. Record (or browse through your proxy as each user) and import the four HAR files.
3. **Access Matrix:** add Alice, Bob, Dave and Carol and give each their
   fingerprint (the one only their requests carry). Read the grid and the
   **Check** column.
4. **Test Next** and the **API Map** (colour by Roles) show where to start.
5. Test by hand, record findings, then load `answer-key.json` on the
   Scorecard to see what you found.

There are six planted bugs. Try to find them before opening
`answer-key.json`. `pnpm --filter @scopelace/lab-teamboard test` proves each
one exists and that the correct paths stay correct. `POST /api/__lab/reset`
restores the starting state (excluded from the lab scope on purpose).

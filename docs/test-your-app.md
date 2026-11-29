# Test your own app with ScopeLace, step by step

For an app you built and run yourself, on a Mac, with the tools in an
Ubuntu VM in UTM and Caido on the Mac. Linux and Windows hosts work the same
way; only the VM software and paths differ
([hybrid-setup](hybrid-setup.md#per-host)).

## What runs where

| Piece | Where | Why there |
| --- | --- | --- |
| **ScopeLace** | Mac, `http://127.0.0.1:8765` | Your data, your models, your sign-in |
| **Your app** | Mac, listening on `192.168.64.1:3000` (the UTM network address; port as yours) | Reachable from Caido and the VM, but not from your Wi-Fi |
| **Caido** | Mac (installed there already). Two listeners: `127.0.0.1:8080` for Firefox on the Mac, `192.168.64.1:8080` for the VM | Every request from the browser and the tools passes through it and is recorded |
| **Firefox `research` profile** | Mac, proxied to `127.0.0.1:8080` | Your browsing as each test user |
| **Tools** (httpx, katana, nuclei, ffuf…) | Ubuntu VM in UTM, proxied to `192.168.64.1:8080`; firewall allows nothing else | Kept apart from your Mac, and every request visible in Caido |
| **Drop folder** | Mac `~/ScopeLaceInbox/<program>/` = VM `/mnt/inbox/<program>/` (UTM shared directory) | Tool results land straight in ScopeLace |
| **Ollama** (optional) | Mac | Local AI ideas |

**Use one address for the app everywhere: `http://192.168.64.1:3000`.**
Browser and tools then reach the same host, the scope has one entry, and
ScopeLace can compare browser and tool traffic per test user. (Inside the
VM, `127.0.0.1` would be the VM itself, and the VM's proxy settings never
send it to Caido.)

`192.168.64.1` exists while a UTM VM is running. Check yours in the VM:
`ip route | awk '/default/ {print $3}'`. If it differs, use yours throughout.

---

## Part 1: The VM (once, about 1 hour)

Follow [research-setup.md](research-setup.md) **step 3** (create the VM, shared
folder, Caido as its only way out, a clean clone) and **step 4** (tools).
In short:

1. UTM → New → Virtualize → Linux → **Use Apple Virtualization** → Ubuntu
   Server 24.04 arm64 ISO; 4 cores, 8 GB, 64 GB; **Shared Directory**
   `~/ScopeLaceInbox` (create it first); network **Shared Network**.
2. In the VM: update, mount the share at `/mnt/inbox` (virtiofs tag `share`).
3. **Caido on the Mac:** Settings → Listeners → add `192.168.64.1` port
   `8080` (keep the `127.0.0.1:8080` one for Firefox). Export Caido's CA
   certificate into `~/ScopeLaceInbox/caido.crt`.
4. In the VM: the proxy settings file (`/etc/profile.d/proxy.sh`), trust the
   Caido certificate, then the firewall that allows only `192.168.64.1:8080`.
   **Check:** `curl -sI https://example.com` works and shows up in Caido;
   `curl -sI --noproxy '*' https://example.com` fails.
5. Install the tools (owner-setup step 4: apt packages, `pdtm` for
   subfinder/dnsx/httpx/katana/nuclei, Go tools).
6. Shut down, clone `tools-base` to `tools-clean`; work in clones.

## Part 2: Your app and ScopeLace (once per app, 15 minutes)

1. **Start your app on the UTM address** (with a VM running), e.g.
   `HOST=192.168.64.1 PORT=3000 npm start`, `flask run --host 192.168.64.1`,
   `rails s -b 192.168.64.1`, `php -S 192.168.64.1:3000`. From the Mac,
   `curl -sI http://192.168.64.1:3000` should answer.
2. **ScopeLace:** `pnpm start`, sign in → **+ New program or lab → Set up
   a program**:
   - Authorization: `Own app on this machine`, confirmed by you, tick
     *covers active testing* (you will run tools).
   - Targets: `http://192.168.64.1:3000`. Exclude anything never to touch,
     e.g. `http://192.168.64.1:3000/admin/reset-all/`.
   - Rules: leave the noise filters on. Optional practice: header
     `X-Bug-Bounty: me` (then add it in Caido → Match & Replace).
   - Note the program id (e.g. `my-app`): its drop folder is
     `~/ScopeLaceInbox/my-app/`, in the VM `/mnt/inbox/my-app/`.
3. **Connect Caido:** ScopeLace → Import → **Live from Caido** → token →
   password. Turn on watching.
4. **Accounts:** create two or three users in your app (`alice`, `bob`,
   an admin) with some data each.

## Part 3: Capture as each user (15 minutes)

1. Open the Firefox `research` profile (proxy `127.0.0.1:8080`, Caido's
   certificate trusted: owner-setup **5b**). Use one Firefox container per
   user, or sign out between users.
2. As `alice`, go to `http://192.168.64.1:3000` and use every feature:
   create, view, edit, delete, upload, search, settings, export.
3. Sign out; do the same as `bob`, then as the admin.
4. In ScopeLace: **Traffic** fills within ~15 seconds. On the
   **Access Matrix**, name each credential fingerprint `alice`, `bob`,
   `admin`.

(No Caido? The browser extension works too: Import → Browser extension →
key → DevTools → ScopeLace → **Load program scope** → Start recording.)

## Part 4: Tools in the VM (30 minutes)

In a fresh clone of `tools-clean`:

```sh
# VM
P=/mnt/inbox/my-app; T=$(date +%Y%m%d-%H%M%S); APP=http://192.168.64.1:3000
httpx  -u $APP -json -o $P/httpx-$T.jsonl                        # what answers, title, tech
katana -u $APP -jsonl -d 3 -rl 10 -o $P/katana-$T.jsonl          # crawl routes (10 req/s)
nuclei -u $APP -jsonl -rl 10 -o $P/nuclei-$T.jsonl               # known misconfigurations
ffuf   -u $APP/FUZZ -w ~/wordlists/common.txt -rate 10 -of json -o $P/ffuf-$T.json
```

- Each file is imported automatically when the tool finishes (it moves to
  `done/`, and ScopeLace notifies you). Requests the tools send pass through
  Caido and arrive through the sync too.
- Your source code: copy it into the VM (or a shared folder of its own) and
  run `semgrep --sarif -o $P/semgrep-$T.sarif .`, `trufflehog filesystem .
  --json > $P/trufflehog-$T.jsonl`.
- Wordlist: any file with one word per line. SecLists'
  `Discovery/Web-Content/common.txt` is a good start:
  `mkdir -p ~/wordlists && curl -sL -o ~/wordlists/common.txt https://raw.githubusercontent.com/danielmiessler/SecLists/master/Discovery/Web-Content/common.txt`
  (it goes through Caido like everything else). Add words from your own app's
  routes too.
- Keep rates low: it is your own app, but a crawl at full speed still fills
  your logs and database.

## Part 5: Look, pick, test (as long as you like)

1. **Overview** and **API Map**: does the map match what your app does?
   Forgotten endpoints are the first thing to check. **Map → Tree**
   shows routes the crawler found but nobody used.
2. **Operations** → run **Data exposure**, **Security headers**, **Cookie
   flags**, **CORS**.
3. **Next to test**: work from the top; each row says why it is there.
4. On an endpoint page:
   - **Who can call it → Users compared**: the same request from `alice`
     and `bob`. *Same response* on an object `alice` owns deserves a look;
     **Make a finding to check** links both requests for you.
   - **Ideas & findings → Ask the local model**: read the ideas; check the
     ones that make sense by hand.
   - **Requests → Copy for Caido Replay**: paste into Caido Replay, put the
     right user's session in place of `[REDACTED:…]`, change what you want to
     check, send. The result comes back through the sync; **Compare** it with
     the original (tick both).

## Part 6: Confirm, report, fix, re-check

1. Confirm a finding with a note on how you reproduced it; on the endpoint's
   Requests tab, **Add to finding** the baseline and the proof.
2. **Report** → the finding with both requests, what differs, curl;
   **Copy as submission** if you want the bug-bounty format.
3. Fix the bug, capture the same flow again, **Compare** old and new.

## What to send back

For each part: what you expected, what ScopeLace showed, anything confusing
or missing. Screenshots of Overview, API Map, Access Matrix, Users compared
and Next to test say a lot. Also: did requests you sent from **Caido Replay**
show up in Traffic (test guide part 35)?

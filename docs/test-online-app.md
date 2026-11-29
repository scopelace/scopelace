# Test an online app you built, step by step

For an app of yours that runs on the internet, for example
`https://app.example.com` with its API on `https://api.example.com`. Everything
below happens on your Mac, with tools optionally in the UTM Ubuntu VM. (For an
app on your own machine, see [test-your-app.md](test-your-app.md).)

## Before you start (5 minutes, once)

- **It must be yours, or you must have written permission.** Shared hosting,
  a company's staging server or a third-party API are not yours to test.
- **Read your hosting and CDN terms.** Most cloud providers allow testing
  your own resources without asking, with limits (no denial of service, no
  testing of their infrastructure). A CDN or web application firewall
  (Cloudflare, AWS WAF…) may block tools or your IP; allowlist your own IP, or
  test a staging copy.
- **Prefer staging over production**: a copy with test data, so that a tool
  that deletes or creates things does no harm.
- **Back up** the database if you test production.

## What runs where

```
Firefox "research" ──► Caido (Mac, 127.0.0.1:8080) ──► internet ──► https://app.example.com
                          ▲                                           https://api.example.com
tools in the UTM VM ──────┘ (192.168.64.1:8080)
                          │ read-only sync
                          ▼
                     ScopeLace (Mac, 127.0.0.1:8765) ◄── drop folder ◄── tool results
```

| Capture with | When | Notes |
| --- | --- | --- |
| **Caido** (recommended) | Real online apps | Sees the browser *and* the tools, and lets you resend requests (Replay). Needs Caido's certificate in the Firefox research profile. |
| **Browser extension** | Quick look, no proxy set up | DevTools must stay open; sees only what the browser does; nothing to resend. |

Use **one of them per program**. If both are on, the same requests arrive
twice, from two sources.

---

## Step 1: Create the program (3 minutes)

ScopeLace → **+ New program or lab → Set up a program**:

1. **Authorization:** `My own app, hosted at <provider>`; confirmed by you;
   tick *covers active testing* if you will run tools.
2. **Targets**, one per line:
   ```
   https://app.example.com
   https://api.example.com
   ```
   Add `*.example.com` only if every subdomain is yours and you mean to test
   it. **Never:** third parties your app calls (payment provider, login
   provider, analytics, storage buckets you do not own), e.g.
   `https://checkout.stripe.com`. Exclusions you want, e.g.
   `https://app.example.com/admin/danger/`.
3. **Rules:** leave noise filters on (static files, analytics). A rate limit
   of 5 requests per second is a sensible ceiling for your own production.
4. **Create this program.** Note its id (e.g. `my-online-app`).

## Step 2: Caido on the Mac (10 minutes, once)

1. Open Caido → create a project `my-online-app`.
2. **Scope** (Caido's own scope, so its history stays clean too): add
   `app.example.com` and `api.example.com`.
3. Listener `127.0.0.1:8080` (the default).
4. ScopeLace → Import → **Live from Caido** → token → your password; turn
   watching on. From now on, what Caido records arrives in ScopeLace within
   ~15 seconds, scope-checked and redacted.

## Step 3: Firefox research profile (10 minutes, once)

As in [research-setup.md 5b](research-setup.md#5b-firefox-for-proxied-testing-10-minutes):
a separate profile with proxy `127.0.0.1:8080` for HTTP and HTTPS, and
Caido's CA certificate imported and trusted **in that profile only**.

**Check:** open `https://app.example.com` in that profile → the requests show
in Caido's history, then in ScopeLace's Traffic.

*(Without Caido: ScopeLace → Import → Browser extension → create a key;
F12 → ScopeLace tab → paste the key → **Load program scope** → **Start
recording**. Keep DevTools open while you browse.)*

## Step 4: Capture as each user (15 minutes)

1. Create two accounts in your app, `alice@…` and `bob@…` (and an admin if you
   have roles). Give each some data: a project, an order, a file.
2. In Firefox, use one **container** per user (Multi-Account Containers), or
   sign out between users.
3. As Alice: every feature once — sign up, sign in, profile, create, list,
   view, edit, delete, upload, download, search, invite, settings, sign out.
4. The same as Bob, then the admin.
5. ScopeLace → **Access Matrix**: name each credential fingerprint `alice`,
   `bob`, `admin`. From now on every request knows who sent it.

## Step 5: Tools (optional, 30 minutes)

In the UTM VM (its only way out is Caido, so every tool request is recorded):

```sh
# VM
P=/mnt/inbox/my-online-app; T=$(date +%Y%m%d-%H%M%S)
httpx  -u https://app.example.com -u https://api.example.com -json -o $P/httpx-$T.jsonl
katana -u https://app.example.com -jsonl -d 3 -rl 5 -o $P/katana-$T.jsonl
nuclei -u https://app.example.com -jsonl -rl 5 -o $P/nuclei-$T.jsonl
whatweb --log-json=$P/whatweb-$T.json https://app.example.com
```

On the Mac, against your own source and build:

```sh
# Mac, in your app's folder
semgrep --sarif -o ~/ScopeLaceInbox/my-online-app/semgrep-$(date +%s).sarif .
retire --path ./dist --outputformat json --outputpath ~/ScopeLaceInbox/my-online-app/retire-$(date +%s).json
```

Keep the rate low (`-rl 5`) on production. Results are imported by themselves.

## Step 6: Look and pick (20 minutes)

1. **Overview** and **API Map**: is every endpoint one you expected? Unknown
   ones first.
2. **Map → Tree**: routes the crawler or your OpenAPI file know that
   nobody used in the browser (drawn dashed).
3. **Operations** → run **Data exposure**, **Security headers**, **Cookie
   flags**, **CORS**.
4. **Next to test**: work from the top.

## Step 7: Test one endpoint, round trip through Caido (per idea)

Example: `GET https://api.example.com/v1/projects/{id}`.

1. Open the endpoint → **Who can call it → Users compared**. If Alice and Bob
   both fetched project 17 and got the *same response*, look closer; **Make a
   finding to check** links both requests for you.
2. **Ideas & findings → Ask the local model**: read the ideas; keep the ones
   that make sense.
3. **Requests** → pick Alice's request → **Copy for Caido Replay**.
4. Caido → **Replay** → new tab → paste. Replace the `[REDACTED:…]` values
   with Bob's current session (from Caido's history: one of Bob's own
   requests). Send.
5. Within ~15 seconds the request is in ScopeLace. On the endpoint's
   **Requests** tab, **Sent again** shows it under Alice's original, with what
   differs; **compare** opens both side by side.

## Step 8: Confirm, report, fix

1. Reproduced? On **Findings**: confirm with a note on how. On the endpoint's
   Requests tab: **Add to finding** — Alice's request as *baseline*, Bob's
   replay as *proof*.
2. **Report** → the finding with both requests, what differs, curl; **Copy as
   submission** if you want a bug-bounty format.
3. Fix your app, deploy, repeat step 7: **Sent again** shows the old and new
   answers one above the other.

## When something does not show up

| Symptom | Check |
| --- | --- |
| Nothing in Caido | Firefox profile's proxy and certificate; Caido listener running |
| In Caido, not in ScopeLace | Import → Live from Caido: token, watching on; the host is in the program's scope (import summaries list refused hosts) |
| Many requests refused | The host the browser uses differs from the scope (e.g. `www.` vs bare domain, or an API on another subdomain): add it if it is yours |
| Tools get 403 or timeouts | Your WAF/CDN blocking them: allowlist your IP or use staging |
| Replayed request missing | Test guide part 35: check your Caido version keeps Replay requests in its history |

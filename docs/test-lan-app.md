# Test an app on your local network, step by step

For an app of yours running on another machine in the same network as your
Mac: a Raspberry Pi, a home server, a second laptop or a VM bridged to your
LAN. Example: `http://192.168.1.50:8080`. For an app on the Mac itself see
[test-your-app.md](test-your-app.md); for one on the internet,
[test-online-app.md](test-online-app.md).

## What runs where

```
Mac ───────────────────────────────────────────────────────────── LAN ──────────
 Firefox "research" ──► Caido 127.0.0.1:8080 ─────────────────────► 192.168.1.50:8080 (your app)
        │ (or: browser extension ──► ScopeLace, no proxy)          ▲
 tools on the Mac ──────────────────────────────────────────────────┘ (HTTP tools: through Caido)
 ScopeLace 127.0.0.1:8765 ◄── Caido sync ◄── Caido
                          ◄── ~/ScopeLaceInbox/<program>/ ◄── tool results
```

- **ScopeLace stays on the Mac** and listens on `127.0.0.1` only; nothing
  on the LAN can reach it, and it does not need to.
- **No VM needed** for your own LAN app: the tools can run on the Mac. Use
  the UTM VM if you prefer isolation; it reaches the LAN through Caido like
  any other site ([test-your-app.md](test-your-app.md), part 1).
- **Pick one capture path per program:** Caido (sees browser and tools, lets
  you resend) or the browser extension (no proxy, browser only). If both are
  on, the same requests arrive twice.

**The address must be the same everywhere.** If you open
`http://192.168.1.50:8080`, the scope says `http://192.168.1.50:8080`. A
local name works too if it has a dot (`myapp.lan`, `pi.home.arpa`), not a
bare name like `myapp`. Give the app a fixed address (a DHCP reservation in
your router) so it does not move.

## Step 1: Check you can reach it (1 minute)

```sh
# Mac
curl -sI http://192.168.1.50:8080
```
If this fails: the app may listen on `127.0.0.1` on its machine (start it on
`0.0.0.0` or its LAN address), or that machine's firewall blocks the port.

## Step 2: Create the program (3 minutes)

ScopeLace → **+ New program or lab → Set up a program**:
- Authorization: `My own app on my home network`; confirmed by you; tick
  *covers active testing*.
- Targets: `http://192.168.1.50:8080`. Nothing else on the LAN: your router,
  printer and other devices stay out of scope, and their traffic is refused
  if it ever shows up.
- Rules: noise filters on; no header needed.

## Step 3a: Capture through Caido (recommended)

1. Caido → project `my-lan-app` → scope `192.168.1.50`.
2. Firefox research profile → proxy `127.0.0.1:8080` (owner-setup 5b). Plain
   `http://` needs no certificate; `https://` with a self-signed certificate
   does need Caido's CA in that profile.
3. ScopeLace → Import → **Live from Caido** → token → watching on.
4. **Check:** open `http://192.168.1.50:8080` → requests in Caido, then in
   ScopeLace's Traffic within ~15 seconds.

## Step 3b: Or capture with the browser extension (no proxy)

1. ScopeLace → Import → Browser extension → **Create key**.
2. On the app's page, F12 → **ScopeLace** tab → key → **Load program scope**
   (fills in `192.168.1.50:8080`) → **Start recording**. Keep DevTools open.

## Step 4: Use the app as each user (15 minutes)

Two or three accounts (`alice`, `bob`, admin), every feature once each, as in
[test-your-app.md](test-your-app.md) part 3. Then name the credentials on the
**Access Matrix**.

## Step 5: Tools on the Mac (20 minutes)

HTTP tools go through Caido so their requests are recorded too; results go
straight into the drop folder:

```sh
# Mac
P=~/ScopeLaceInbox/my-lan-app; T=$(date +%Y%m%d-%H%M%S); APP=http://192.168.1.50:8080
export HTTP_PROXY=http://127.0.0.1:8080 HTTPS_PROXY=http://127.0.0.1:8080   # through Caido
httpx    -u $APP -json -o $P/httpx-$T.jsonl
katana   -u $APP -jsonl -d 3 -rl 10 -o $P/katana-$T.jsonl
nuclei   -u $APP -jsonl -rl 10 -o $P/nuclei-$T.jsonl
whatweb  --log-json=$P/whatweb-$T.json $APP
unset HTTP_PROXY HTTPS_PROXY
nmap -sV -p- --open -oX $P/nmap-$T.xml 192.168.1.50   # not HTTP: direct, only to your app's machine
```

Every file is imported when the tool finishes; results for other addresses
are counted and dropped. Open ports nmap finds on the app's machine are kept
as **leads** (the host is in scope), but traffic to those ports is refused
until you add `http://192.168.1.50:<port>` to the scope, if it is yours to test.

## Step 6: Find, decide, report — all from traffic and tool output

| What you do | Where |
| --- | --- |
| See everything the app exposes | **API Map**, **Map → Tree** (crawled but never used routes dashed), **Endpoints → Side by side** |
| See what each user did | **Access Matrix → One user’s timeline** |
| Quick checks on all traffic | **Operations**: Data exposure, Security headers, Cookie flags, CORS |
| Pick what to test | **Next to test** (j / k, Enter) |
| Compare users on one object | endpoint → **Who can call it → Users compared** |
| Ideas | endpoint → **Ideas & findings → Ask the local model**; tool findings arrive as ideas too |
| Track them | **Findings → Board**: Ideas → Checking → Confirmed → Reported |
| Check one | **Copy for Caido Replay**, change, send; back in ScopeLace under **Sent again** |
| Prove it | **Add to finding**: baseline and proof |
| Write it up | **Report**; **Copy as submission** |

## When something does not show up

| Symptom | Check |
| --- | --- |
| `curl` from the Mac fails | App bound to `127.0.0.1` on its machine, or a firewall on it |
| Traffic refused in ScopeLace | The address or port you browse differs from the scope (`192.168.1.50` vs `myapp.lan`, `:8080` vs `:80`) |
| Other ports' traffic refused | The scope names one port (`:8080`); nmap's leads list the others. Add one to the scope if it is part of your app |
| Address changed overnight | Reserve it in your router (DHCP reservation) |

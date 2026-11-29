# Start here: set up and check everything, step by step

One path from nothing to testing your own app, with a **check** after every
step that says what you should see. Do the steps in order and tick the table
at the end, so you know what works before you move on.

The setup: ScopeLace, Caido and your app on the **Mac**; tools in an
**Ubuntu VM in UTM**. The demo labs that come with ScopeLace are the safe
test targets until step 7.

| Step | What | Time |
| --- | --- | --- |
| 1 | ScopeLace on the Mac | 10 min |
| 2 | Caido on the Mac, connected to ScopeLace | 10 min |
| 3 | Firefox through Caido, checked on a lab | 15 min |
| 4 | The browser extension (optional) | 5 min |
| 5 | The Ubuntu VM in UTM | 45 min |
| 6 | Tools in the VM, checked on a lab | 30 min |
| 7 | Your app on the Mac | 30 min |
| 8 | An online example | 20 min |
| 9 | The checklist | — |

---

## 1. ScopeLace on the Mac

```sh
cd ~/scopelace          # the repository folder
git pull                         # if you cloned it from somewhere
pnpm start --lab                 # ScopeLace on http://127.0.0.1:8765, labs on 4100–4500
```

Open http://127.0.0.1:8765, sign in (or create the account on the first
visit). Then **+ New program or lab → Load** the **TeamBoard** pre-recorded lab.

**Check:**
- `curl -s http://127.0.0.1:8765/api/health` prints `"status":"ok"` and the version.
- The TeamBoard program's Overview shows requests and endpoints; **API Map**
  draws a graph; **Access Matrix** shows several test users.
- Optional, local AI: `ollama list` shows `qwen3:8b`; Settings → AI shows
  Ollama *Online*.

**If not:** `pnpm preflight` says what is missing. Port in use: another
copy is already running (`pkill -f "node scripts/start.mjs"`, start again).

## 2. Caido on the Mac, connected to ScopeLace

1. Caido → create a project `scopelace-check`.
2. Caido → Settings → Listeners: `127.0.0.1:8080` (for Firefox). The VM
   listener comes in step 5.
3. Caido → its CA certificate → export it, keep the file (step 3 and 5).
4. ScopeLace → **Import → Live from Caido** → paste a Caido personal access
   token → confirm your password → turn **watching** on.

**Check:** the Live from Caido panel says it is connected (no error).

**If not:** the token is wrong or expired, or Caido is not running. The
panel shows Caido's own error message.

## 3. Firefox through Caido, checked on a lab

1. Firefox → `about:profiles` → **Create a New Profile** `research` →
   launch it. Use this profile only for testing.
2. Settings → Network Settings → **Manual proxy configuration**: HTTP proxy
   `127.0.0.1` port `8080`, tick **Also use this proxy for HTTPS**. Clear the
   *No proxy for* box.
3. `about:config` → set **`network.proxy.allow_hijacking_localhost`** to
   `true`. (Without it Firefox never sends `127.0.0.1` through a proxy, so the
   local labs and an app on the Mac would bypass Caido.)
4. Settings → Privacy & Security → Certificates → View Certificates →
   Authorities → **Import** Caido's certificate → tick *Trust this CA to
   identify websites*.
5. ScopeLace: **+ New program or lab → Or load a scope file** →
   `examples/scopes/teamboard-live.scope.json`.
6. In the research profile open http://127.0.0.1:4200 (TeamBoard), sign in
   as Alice (`alice@teamboard.test`, password `FAKE-alice-pass`; all demo
   accounts are in `labs/teamboard/README.md`) and click around.

**Check:**
- Caido's HTTP history shows the requests to `127.0.0.1:4200`.
- Within ~15 seconds ScopeLace's **teamboard-live** program shows them in
  **Traffic** and **Endpoints**.
- Import → *Live from Caido* shows the count going up.

**If Caido shows nothing:** the proxy is not set in *this* profile, or step
3 was skipped. **If Caido has them but ScopeLace does not:** watching is off,
or you are looking at another program (the program selector, top left).

## 4. The browser extension (optional)

Use it when you do not want a proxy. For one program, use **either** Caido
**or** the extension, not both.

1. Chrome → `chrome://extensions` → Developer mode → **Load unpacked** →
   `extensions/browser`. (Firefox: `about:debugging` → *Load Temporary
   Add-on* → `extensions/browser/manifest.json`.)
2. ScopeLace → Import → **Browser extension** → **Create key** → copy it.
3. On http://127.0.0.1:4100 (ShopLab), F12 → **ScopeLace** tab → paste the
   key → **Load program scope** → **Start recording**, then click around.

**Check:** the panel's *sent* and *kept* counters rise; the requests appear
in the key's program. (Create the program from
`examples/scopes/shoplab-live.scope.json` first.)

## 5. The Ubuntu VM in UTM

Follow [research-setup.md, step 3](research-setup.md#3-ubuntu-vm-in-utm-about-45-minutes).
In short:

1. `mkdir -p ~/ScopeLaceInbox` on the Mac (the drop folder keeps its old
   name).
2. UTM → New → **Virtualize** → Linux → **Use Apple Virtualization** →
   Ubuntu Server 24.04 **arm64** ISO; 4 cores, 8 GB, 64 GB; **Shared
   Directory** `~/ScopeLaceInbox`; network **Shared Network**. Install with
   OpenSSH.
3. In the VM:
   ```sh
   sudo apt update && sudo apt full-upgrade -y
   ip route | awk '/default/ {print $3}'     # the Mac's address, usually 192.168.64.1
   sudo mkdir -p /mnt/inbox
   echo 'share /mnt/inbox virtiofs rw,nofail 0 0' | sudo tee -a /etc/fstab
   sudo systemctl daemon-reload && sudo mount -a
   ```
4. **Caido on the Mac:** add a second listener on `192.168.64.1:8080`.
   Copy the CA certificate to `~/ScopeLaceInbox/caido.crt`.
5. In the VM: the proxy file, the certificate and the firewall (owner-setup
   step 3, *Caido as the only way out*).

**Check:**
- In the VM, `ls /mnt/inbox` shows the same files as `~/ScopeLaceInbox`.
- `curl -sI https://example.com | head -1` works **and appears in Caido**.
- `curl -sI --noproxy '*' https://example.com` **fails** (nothing bypasses
  Caido).

Then shut down and **clone** the VM (`tools-clean`); work in clones.

## 6. Tools in the VM, checked on a lab

Install (owner-setup step 4):

```sh
# VM
sudo apt install -y nmap nikto testssl.sh ffuf pipx golang-go unzip jq
pipx ensurepath && source ~/.bashrc
pipx install arjun && pipx install semgrep
go install -v github.com/projectdiscovery/pdtm/cmd/pdtm@latest
~/go/bin/pdtm -install subfinder,dnsx,httpx,katana,nuclei
echo 'export PATH="$HOME/go/bin:$HOME/.pdtm/go/bin:$PATH"' >> ~/.bashrc && source ~/.bashrc
httpx -version && katana -version && nuclei -version
```

Now a round trip through Caido to the TeamBoard lab on the Mac. The lab
listens on the Mac's `127.0.0.1`; through Caido, `127.0.0.1` means the Mac:

```sh
# VM
P=/mnt/inbox/teamboard-live; mkdir -p $P; T=$(date +%Y%m%d-%H%M%S)
httpx  -u http://127.0.0.1:4200 -http-proxy http://192.168.64.1:8080 -json -o $P/httpx-$T.jsonl
katana -u http://127.0.0.1:4200 -proxy http://192.168.64.1:8080 -d 2 -rl 5 -jsonl -o $P/katana-$T.jsonl
```

**Check:**
- Caido's history shows the tools' requests to `127.0.0.1:4200`.
- In ScopeLace, a notification says the files were imported, and the
  teamboard-live program has new endpoints (Endpoints, Map → Tree).
- On the Mac, the files moved to `~/ScopeLaceInbox/teamboard-live/done/`.

**If the file is not imported:** the folder name must be the program id
(`teamboard-live`); look in `~/ScopeLaceInbox/teamboard-live/failed/` for a
reason file.

## 7. Your app on the Mac

1. Start your app on the UTM network address so both Firefox and the VM
   reach it at the same address (with the VM running):
   `HOST=192.168.64.1 PORT=3000 npm start` (or your framework's `--host`).
   **Check:** `curl -sI http://192.168.64.1:3000` answers on the Mac.
2. ScopeLace → **Set up a program**: authorization *Own app on this
   machine*, target `http://192.168.64.1:3000`, noise filters on.
3. Caido: add `192.168.64.1` to the project's scope (or a new project).
4. In Firefox (research profile) use the app as **two or three users**
   (`alice`, `bob`, admin): every feature once each.
   **Check:** Traffic fills; on **Access Matrix** name each
   credential fingerprint; its **One user’s timeline** view shows each user's journey.
5. Tools in a VM clone, saving into `/mnt/inbox/<your program id>/`:
   ```sh
   P=/mnt/inbox/my-app; T=$(date +%Y%m%d-%H%M%S); APP=http://192.168.64.1:3000
   httpx  -u $APP -json -o $P/httpx-$T.jsonl
   katana -u $APP -jsonl -d 3 -rl 10 -o $P/katana-$T.jsonl
   nuclei -u $APP -jsonl -rl 10 -o $P/nuclei-$T.jsonl
   ```
   (`192.168.64.1` is not in the VM's no-proxy list, so these go through
   Caido by themselves.)
   **Check:** new endpoints and tool ideas appear; **Next to test** lists them.
6. Test one idea: endpoint → **Who can call it → Users compared**, or
   **Requests → Ask the local model about this request**. Copy the request
   for **Caido Replay**, change it, send it from Caido.
   **Check:** it comes back under **Sent again** on the endpoint's Requests
   tab. If it does not, note your Caido version: replayed requests may be
   kept apart from the history in some versions (export them as HAR into the
   drop folder instead).
7. Confirm a finding, **Add to finding** the baseline and proof, open
   **Report**. **Check:** both requests, what differs and a curl command are
   there.

## 8. An online example

Capture against a real website only when you own it or have written
permission to test it. Use your own deployed app
([test-online-app.md](test-online-app.md)): it takes the same steps as above,
with Firefox through Caido (or the browser extension), a low rate limit, and
the tools run gently from the VM.

1. ScopeLace → **Set up a program**: your authorization, your own target,
   noise filters on, a low rate limit (for example 2 requests per second).
2. Caido: add the target to the scope.
3. In the Firefox research profile, browse your app: pages, search, login, cart.
   **Check:** Caido's history has the requests (HTTPS works only with Caido's
   certificate trusted in this profile, step 3); ScopeLace shows them with
   static files and analytics skipped (the import summary counts them).
4. Look at **API Map**, **Operations → Data exposure / Security headers /
   Cookie flags**, and ask the local model about one request.

## 9. The checklist

Tick as you go; anything unticked is where to look (or to report back).

| # | Works? | What |
| --- | --- | --- |
| 1 | ☐ | ScopeLace starts; a pre-recorded lab loads with maps and users |
| 1 | ☐ | Ollama online (optional) |
| 2 | ☐ | Live from Caido connected |
| 3 | ☐ | Firefox research profile → Caido → lab requests in Caido |
| 3 | ☐ | …and in ScopeLace within ~15 s |
| 4 | ☐ | Browser extension sends and ScopeLace keeps (optional) |
| 5 | ☐ | VM sees the drop folder; proxy works; bypass fails |
| 6 | ☐ | Tools installed; a tool result from the VM is imported |
| 7 | ☐ | Your app reachable at `192.168.64.1:<port>` from the Mac |
| 7 | ☐ | Your app's traffic captured per user; users named |
| 7 | ☐ | Tools against your app imported |
| 7 | ☐ | A Caido Replay request comes back under *Sent again* |
| 7 | ☐ | A finding with baseline and proof in the Report |
| 8 | ☐ | Online example captured over HTTPS through Caido |

Guides for other setups: an app on another machine in your network
([test-lan-app.md](test-lan-app.md)), your app on the internet
([test-online-app.md](test-online-app.md)).

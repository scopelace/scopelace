# Research setup, step by step

**Two ways to run it.** *Offline only* (learning and practice on local
targets): do steps 1–2 here, then follow [offline-setup.md](offline-setup.md);
skip 3–5. *Hybrid* (real programs on the internet): do every step below.

Six steps take ScopeLace from "built" to "used for real research". Do them in
order; each ends with a check. Commands marked **Mac** run in Terminal on the
Mac, **VM** inside the Ubuntu VM. Addresses below assume UTM's default shared
network (the Mac is `192.168.64.1` as seen from the VM); step 3 shows how to
confirm yours.

## 1. Claude Code CLI (about 5 minutes)

**Mac**
```sh
curl -fsSL https://claude.ai/install.sh | bash
~/.local/bin/claude --version
```
If `claude` alone is "command not found", add the folder to your PATH once:
```sh
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc && source ~/.zshrc
```
Sign in with your Claude account: run `claude`, follow the browser login, then
type `/exit`.

**Check:** ScopeLace → Settings & Logs → Connections → "Claude Code" shows a
version and `~/.local/bin/claude`, with no warning. No restart needed (it is
picked up within a minute).

## 2. Your ScopeLace account (2 minutes)

1. Open http://127.0.0.1:8765 (start it with `scopelace` (or `pnpm start --lab` from the source folder) if it is not running).
2. Choose a user name and a password of 12 characters or more; keep it in your password manager.

**Check:** sign out (bottom left) and sign back in. Forgotten password later:
`pnpm auth:reset --yes` (programs and data stay).

## 3. Ubuntu VM in UTM (about 45 minutes)

### Create it

1. Download **Ubuntu Server 24.04 LTS for ARM (arm64)** from ubuntu.com and check it:
   ```sh
   # Mac, in the download folder
   shasum -a 256 ubuntu-24.04*-live-server-arm64.iso
   ```
   Compare with the `SHA256SUMS` file on the same download page.
2. UTM → **Create a New Virtual Machine** → **Virtualize** → **Linux** →
   tick **Use Apple Virtualization** → choose the ISO.
3. Hardware: 4 CPU cores, 8 GB memory, 64 GB disk.
4. **Shared Directory:** create the folder first (`mkdir -p ~/ScopeLaceInbox`
   on the Mac) and select it. Share nothing else.
5. Network: **Shared Network** (the default).
6. Name it `tools-base`, start it, install Ubuntu with the defaults, tick
   **Install OpenSSH server**, and reboot when asked.

### Inside the VM

```sh
# VM
sudo apt update && sudo apt full-upgrade -y
ip route | awk '/default/ {print $3}'      # the Mac's address on this network, usually 192.168.64.1
```
Mount the shared folder (Apple Virtualization shares it under the tag `share`):
```sh
# VM
sudo mkdir -p /mnt/inbox
echo 'share /mnt/inbox virtiofs rw,nofail 0 0' | sudo tee -a /etc/fstab
sudo systemctl daemon-reload && sudo mount -a
ls /mnt/inbox                               # the same files as ~/ScopeLaceInbox on the Mac
```

### Caido as the only way out

1. **Mac, Caido:** Settings → Listeners → add a listener on `192.168.64.1`
   port `8080` (the address from `ip route`, not `0.0.0.0`). If macOS asks
   whether Caido may accept connections, allow it.
2. **VM:** send everything through Caido and trust its certificate inside the VM only:
   ```sh
   # VM
   cat <<'EOF' | sudo tee /etc/profile.d/proxy.sh
   export HTTP_PROXY=http://192.168.64.1:8080 HTTPS_PROXY=http://192.168.64.1:8080
   export http_proxy=$HTTP_PROXY https_proxy=$HTTPS_PROXY NO_PROXY=localhost,127.0.0.1
   EOF
   echo 'Acquire::http::Proxy "http://192.168.64.1:8080"; Acquire::https::Proxy "http://192.168.64.1:8080";' | sudo tee /etc/apt/apt.conf.d/90proxy
   source /etc/profile.d/proxy.sh
   # Mac: export Caido's CA certificate (Caido settings → Certificate) and save it as
   #      ~/ScopeLaceInbox/caido.crt (the top of the inbox; only program subfolders are imported)
   sudo cp /mnt/inbox/caido.crt /usr/local/share/ca-certificates/caido.crt && sudo update-ca-certificates
   rm /mnt/inbox/caido.crt
   ```
3. **VM firewall:** only the proxy is reachable.
   ```sh
   # VM
   sudo ufw default deny incoming
   sudo ufw default deny outgoing
   sudo ufw allow out to 192.168.64.1 port 8080 proto tcp
   sudo ufw enable
   curl -sI https://example.com | head -1      # works, and shows up in Caido
   curl -sI --noproxy '*' https://example.com   # fails: nothing bypasses the proxy
   ```
   Tools that do not speak HTTP (nmap, testssl.sh, dnsx) cannot work through
   the proxy. For them, open a hole to the in-scope addresses only, for the
   time of the scan, then close it:
   ```sh
   sudo ufw allow out to <in-scope IP> && <run the scan> && sudo ufw delete allow out to <in-scope IP>
   ```

### Keep a clean copy

Shut the VM down. In UTM, right-click `tools-base` → **Clone** → name it
`tools-clean`. For each engagement, clone `tools-clean`, work in the clone,
delete the clone at the end. (UTM has no snapshots for Apple Virtualization
VMs; a clone does the same job.)

**Check:** the `curl` test above passes and fails as described, and a file
written to `/mnt/inbox` appears in `~/ScopeLaceInbox` on the Mac.

## 4. Tools in the VM (about 30 minutes)

Install what the engagement needs; [toolkit.md](toolkit.md) says what each is for.

```sh
# VM: packaged tools
sudo apt install -y nmap nikto testssl.sh ffuf pipx golang-go unzip jq
pipx ensurepath && source ~/.bashrc
pipx install arjun
pipx install semgrep

# VM: ProjectDiscovery tools (subfinder, dnsx, httpx, katana, nuclei) via their installer
go install -v github.com/projectdiscovery/pdtm/cmd/pdtm@latest
~/go/bin/pdtm -install subfinder,dnsx,httpx,katana,nuclei
echo 'export PATH="$HOME/go/bin:$HOME/.pdtm/go/bin:$PATH"' >> ~/.bashrc && source ~/.bashrc

# VM: other Go tools
go install github.com/lc/gau/v2/cmd/gau@latest
go install github.com/tomnomnom/waybackurls@latest
go install github.com/hahwul/dalfox/v2@latest
```
feroxbuster, x8, Kiterunner, trufflehog and gitleaks: download the Linux
arm64 build from each project's GitHub releases page, compare its checksum
with the one listed there, and put the binary in `~/bin`. Skip any that has
no arm64 build.

Write down the versions once, next to your results:
```sh
for t in subfinder dnsx httpx katana nuclei ffuf nmap; do $t -version 2>&1 | head -1; done > ~/tool-versions.txt
```

**Check:** run one tool through the proxy and save into the drop folder
(watched by default; no click needed). ShopLab listens on the
Mac's 127.0.0.1 only, so use a host you own and have put in a program's scope:
```sh
# VM
httpx -u https://<your in-scope host> -json -o /mnt/inbox/<program-id>/httpx-$(date +%s).jsonl
```
Within about 10 seconds the file moves to `done/` and ScopeLace shows a
notification.

## 5. Caido token (5 minutes)

0. **Start Caido's local instance and find its address.** Opening the Caido app is not enough: start its instance, and read the address it listens on (the desktop app shows it with the instance; with the Caido CLI it is the `--listen` option). ScopeLace looks for Caido at `http://127.0.0.1:8083`. If your instance uses another address, tell ScopeLace: `SCOPELACE_CAIDO_URL=http://127.0.0.1:<port> scopelace`. If another program (Docker, for example) already holds the port Caido wants, Caido cannot start there: choose a free port.

1. Create a personal access token for your Caido account (see Caido's
   documentation for where tokens live in your version).
2. ScopeLace → Import → **Live from Caido** → paste the token → confirm your
   password. It is stored in `data/` with owner-only permissions and used
   read-only.

**Check:** browse an in-scope site through Caido; within ~15 seconds the
requests appear in Traffic.

## 5b. Firefox for proxied testing (10 minutes)

Firefox keeps its own certificate store and proxy setting per profile, so
Caido's certificate is trusted in one research profile only, never by macOS
as a whole. Keep Chrome for everyday browsing.

1. Install Firefox from mozilla.org (or `brew install --cask firefox`).
2. Open `about:profiles` → **Create a New Profile** → name it `research` →
   **Launch profile in new browser**. Use only this profile for testing.
3. In that profile: Settings → Network Settings → **Manual proxy
   configuration** → HTTP Proxy `127.0.0.1`, port `8080` (Caido's listener for
   the Mac), tick **Also use this proxy for HTTPS**.
4. Export Caido's CA certificate, then Settings → Privacy & Security →
   Certificates → View Certificates → Authorities → **Import** → tick
   **Trust this CA to identify websites**.
5. Cut background noise so Caido records only your testing: in `about:config`
   set `network.captive-portal-service.enabled` and
   `browser.safebrowsing.malware.enabled` to `false`, and turn off telemetry
   under Privacy & Security.
6. Add **Firefox Multi-Account Containers** (by Mozilla) and make one
   container per test user ("User A", "User B", "Admin"). Each keeps its own
   cookies, which is what the authorization matrix needs.

**Check:** open an in-scope site in the `research` profile; it loads without
certificate warnings and appears in Caido. Your normal Firefox or Chrome
windows do not go through Caido.

## 5c. Phone notifications, iPhone or Android (5 minutes, optional)

ScopeLace pushes through [ntfy](https://ntfy.sh): a free app for iPhone (App
Store) and Android (Google Play or F-Droid). What reaches the phone is only an
event label and counts ("Import finished: 120 requests, 3 leads"), never
hosts, paths, names or values; the program name only if you turn that on.

1. Install **ntfy** on the phone.
2. Make up a long, unguessable topic name (anyone who knows it can read the
   topic on the public server), for example the output of
   `openssl rand -hex 12` on the Mac → `tl-3f9a…`.
3. In the app: **+** → *Subscribe to topic* → that name → server `ntfy.sh`.
4. ScopeLace → Settings & Logs → **Notification delivery** → URL
   `https://ntfy.sh/<your topic>` → minimum level (Warning is a good start) →
   turn it on → **Send test** (asks for your password).

**Check:** the test arrives on the phone within a few seconds.

Needs internet. Offline, keep desktop alerts (same panel) or run your own
ntfy server on the local network (`http://127.0.0.1` is allowed only for a
server on the Mac itself; anything else must be https). On iPhone, the public
ntfy.sh server delivers instantly; a self-hosted server needs its
"upstream" setting for instant iPhone delivery (see ntfy's documentation).

## 6. Walk the test guide (1–2 hours)

Follow [testing-guide.md](testing-guide.md) part by part against ShopLab. For
anything that does not match the "Expect" line, note the part number, what you
did and what you saw (a screenshot helps) and send it over; it gets fixed and
a test is added for it.

## And then

| Decision or task | Why it matters |
| --- | --- |
| Pick the GitHub account and repository name; say when to push | Nothing leaves the Mac until you do |
| Run `pnpm test:e2e` on a Windows machine or VM once | The 1.0 release needs a real Windows check, not only CI |
| Review [status.md](status.md) after each session | It lists what is done and what is next |

# Toolkit

ScopeLace does not run security tools. You run them, ideally in a separate
VM ([hybrid setup](hybrid-setup.md)), and ScopeLace reads what they produce:
live through Caido, or as result files saved into
`~/ScopeLaceInbox/<program>/` (watched automatically while ScopeLace runs;
no click, no browser needed) or uploaded on the Import page. Everything
passes the program's scope check and redaction before it is stored.

Use these tools only against systems you own or are authorized to test, and
configure each tool's own scope and rate limits: ScopeLace's scope check
happens when results come in, after the requests were already sent.

## What ScopeLace makes of each result

| Becomes | Where you see it | Meaning |
| --- | --- | --- |
| Traffic | Traffic, Endpoints, API Map | Requests and responses that were really exchanged |
| Findings | Findings (unverified) | A tool rule matched an endpoint; confirm or refute it by hand |
| Leads | Leads | Something to look at that is not an exchange: a host, service, TLS issue, parameter, GraphQL operation, code finding or secret |
| Declared surface | Map → Tree | URLs or operations that exist on paper, not yet seen in traffic |

Hosts and URLs outside the program's scope are counted and dropped. Secrets
are stored as fingerprints only, never their value. Tool command lines and
configs (which can hold tokens) are never stored.

## The set, by phase

Install the ones you need for the engagement. The phases match the Coverage
checklist in the app.

### Proxy and capture

| Tool | Use it for | Save as |
| --- | --- | --- |
| [Caido](https://caido.io) | Intercepting proxy; records every request from the browser and the tools | Live sync (Import → Live from Caido), or HAR |
| [Burp Suite](https://portswigger.net/burp) | Proxy and manual testing | "Save items" XML, or HAR |
| [mitmproxy](https://mitmproxy.org) | Scriptable proxy | `mitmdump --set hardump=file.har` |
| [OWASP ZAP](https://www.zaproxy.org) | Proxy and baseline scanner | Report → Traditional JSON (alerts become findings) |
| Browser DevTools | Quick captures | Network → Save all as HAR |

### Recon

| Tool | Use it for | Save as | Becomes |
| --- | --- | --- | --- |
| [subfinder](https://github.com/projectdiscovery/subfinder) | Subdomains from passive sources | `-oJ -o hosts.jsonl` | host leads |
| [dnsx](https://github.com/projectdiscovery/dnsx) | Resolve hosts; spot CNAMEs that point nowhere | `-json -o dns.jsonl` | host leads |
| [nmap](https://nmap.org) | Open ports and web services on odd ports | `-oX ports.xml` | service leads |
| [httpx](https://github.com/projectdiscovery/httpx) | Which hosts answer, status, title, technology | `-json -o live.jsonl` | traffic |
| [gau](https://github.com/lc/gau), [waybackurls](https://github.com/tomnomnom/waybackurls) | Historical URLs from public archives (sends nothing to the target) | one URL per line, `> urls.txt` | declared surface |
| [Amass](https://github.com/owasp-amass/amass) | Subdomains from many sources | default text output, `-o amass.txt` | host leads |
| [naabu](https://github.com/projectdiscovery/naabu) | Fast port discovery | `-json -o ports.jsonl` | service leads |
| [masscan](https://github.com/robertdavidgraham/masscan) | Very fast port discovery (your own ranges only) | `-oJ masscan.json` | service leads |
| [sslyze](https://github.com/nabla-c0d3/sslyze) | TLS versions, ciphers, Heartbleed, ROBOT | `--json_out=sslyze.json` | TLS leads |
| [gowitness](https://github.com/sensepost/gowitness) | Screenshots of every web page | `scan file -f urls.txt --write-jsonl` (the `.jsonl` it writes) | traffic + screenshot leads |
| [WhatWeb](https://github.com/urbanadventurer/WhatWeb) | Technologies and versions per site | `--log-json=whatweb.json` | traffic + technology leads |
| [wafw00f](https://github.com/EnableSecurity/wafw00f) | Which firewall sits in front of a site | `-o waf.json` (JSON by extension) | firewall leads |

### Map

| Tool | Use it for | Save as | Becomes |
| --- | --- | --- | --- |
| [katana](https://github.com/projectdiscovery/katana) | Crawl, including JavaScript | `-jsonl -o crawl.jsonl` | traffic |
| [ffuf](https://github.com/ffuf/ffuf) | Content and parameter discovery | `-of json -o ffuf.json` | traffic |
| [feroxbuster](https://github.com/epi052/feroxbuster) | Recursive content discovery | `--json -o ferox.jsonl` | traffic |
| [Kiterunner](https://github.com/assetnote/kiterunner) | API route discovery | default text output, `> kr.txt` | traffic |
| [dirsearch](https://github.com/maurosoria/dirsearch) | Content discovery | `-O json -o dirsearch.json` (0.5; older: `--format json`) | traffic |
| [Arjun](https://github.com/s0md3v/Arjun) | Hidden parameters | `-o params.json` (2.2; older: `-oJ`); no proxy option, set `HTTP_PROXY` | parameter leads |
| [x8](https://github.com/Sh1Yo/x8) | Hidden parameters | `-O json -o x8.json` | parameter leads |
| GraphQL introspection ([InQL](https://github.com/doyensec/inql), [clairvoyance](https://github.com/nikitastupin/clairvoyance)) | The schema's queries and mutations | the introspection JSON | operation leads |
| OpenAPI, Postman, curl | Documented API | the document as is | declared surface |

### Scan (verify every match by hand)

| Tool | Use it for | Save as | Becomes |
| --- | --- | --- | --- |
| [nuclei](https://github.com/projectdiscovery/nuclei) | Template checks: exposures, misconfigurations, known CVEs | `-jsonl -o nuclei.jsonl` | traffic + findings |
| [Nikto](https://github.com/sullo/nikto) | Web server checks | `-Format json -o nikto.json` (Nikto 2.5 from GitHub: the Ubuntu package 2.1.5 has no JSON) | traffic + findings |
| [dalfox](https://github.com/hahwul/dalfox) | Cross-site scripting | `--format json -o dalfox.json` (it adds to an existing file: use a new name each run) | traffic + findings |
| [testssl.sh](https://testssl.sh) | TLS protocols, ciphers, HSTS | `--jsonfile tls.json` | TLS leads (LOW and above) |

### Code and secrets (your own apps and repositories)

| Tool | Use it for | Save as | Becomes |
| --- | --- | --- | --- |
| [Semgrep](https://semgrep.dev), [CodeQL](https://codeql.github.com), [Trivy](https://trivy.dev), Bandit | Static analysis and dependency scanning | SARIF (`--sarif`) | code leads |
| [trufflehog](https://github.com/trufflesecurity/trufflehog) | Secrets in repos and files | `--json > secrets.jsonl` | secret leads (fingerprints) |
| [gitleaks](https://github.com/gitleaks/gitleaks) | Secrets in git history | `--report-format json -r leaks.json` | secret leads (fingerprints) |
| [retire.js](https://github.com/RetireJS/retire.js) | JavaScript libraries with known issues (your build output, or saved scripts) | `--outputformat json --outputpath retire.json` | library leads |
| Burp Scanner (Professional) | Burp's own scan issues | Issues → *Report selected issues* → XML, with requests and responses | findings to verify + traffic |
| Acunetix | Web vulnerability scan | Export → XML | findings to verify + traffic |
| Nessus | Infrastructure scan; only its web checks are read | Export → *Nessus* (.nessus) | findings to verify |
| [WPScan](https://github.com/wpscanteam/wpscan) | WordPress core, plugins and themes | `--format json -o wpscan.json` | findings to verify + leads |
| npm audit | Vulnerable npm dependencies of your app | `npm audit --json > npm-audit.json` | dependency leads |
| [osv-scanner](https://github.com/google/osv-scanner) | Vulnerable dependencies in any lockfile | `--format json --output osv.json .` | dependency leads |

### Cloud, containers and infrastructure-as-code

| Tool | Use it for | Save as | Becomes |
| --- | --- | --- | --- |
| [Trivy](https://trivy.dev) | Images, file systems and configuration (Terraform, Kubernetes, Dockerfiles) | `--format json -o trivy.json` (or `--format sarif`) | misconfiguration and vulnerability leads |
| [Checkov](https://www.checkov.io) | Terraform, Kubernetes, Dockerfile, CloudFormation checks | `-o json > checkov.json` (or `-o sarif`) | misconfiguration leads (Checkov gives no severity: shown as medium) |
| [KICS](https://kics.io) | Infrastructure-as-code checks | `--report-formats json` (or `sarif`) | misconfiguration leads |
| [tfsec](https://github.com/aquasecurity/tfsec) | Terraform checks (now part of Trivy) | `--format json --out tfsec.json` (or `sarif`) | misconfiguration leads |
| [Prowler](https://github.com/prowler-cloud/prowler) | Read-only checks of your own AWS, Azure, Google Cloud or Kubernetes account | `-M json-ocsf -o <folder>` | cloud account leads (failed checks only, one per check) |
| [ScoutSuite](https://github.com/nccgroup/ScoutSuite) | Read-only checks of your own AWS, Azure or Google Cloud account | the `scoutsuite_results_*.js` file from its report folder | cloud account leads (one per rule that flagged something) |

Trivy, Checkov, KICS and tfsec read your own configuration files. Prowler and ScoutSuite
call your own cloud account's APIs with your credentials (read-only checks): run them only
on accounts you are allowed to assess; ScopeLace only reads their result files.
The **Cloud platforms** and **Containers and Kubernetes** watch rule packs look
at web traffic instead (metadata services reached through the app, keys and
cluster APIs in answers).

Also useful, used through Caido rather than read from a file: `jwt_tool` for
token checks and [SecLists](https://github.com/danielmiessler/SecLists) as
wordlists for ffuf, feroxbuster and x8.

## Installing

Install from each project's official source and check what you download:

- ProjectDiscovery tools (subfinder, dnsx, httpx, katana, nuclei): their
  releases or the `pdtm` installer; releases list SHA-256 checksums.
- Go tools (gau, waybackurls, dalfox): `go install <module>@<version>` with a
  pinned version, or GitHub releases.
- nmap, testssl.sh, ffuf, WhatWeb, wafw00f: the Ubuntu package or the project release
  (Ubuntu names testssl.sh `testssl`).
- Nikto: version 2.5 from GitHub (`git clone https://github.com/sullo/nikto`);
  the Ubuntu package is 2.1.5 and cannot write JSON.
- Checkov: `pipx install checkov`. Trivy: its install script or release. KICS:
  the `checkmarx/kics` container image.
- Arjun: `pipx install arjun`. x8, feroxbuster, Kiterunner: GitHub releases.
- Semgrep: `pipx install semgrep`. trufflehog, gitleaks: GitHub releases.
- ZAP, Burp, Caido, mitmproxy: their own installers.

Pin versions and update on purpose (nuclei templates too), so a result can be
traced to the tool version that produced it. Keep a short note of versions next
to your results in the VM.

## Rate and scope

Set every tool's own limits before it runs: host lists from the scope file,
rate-limit and thread options, and the program's rules about automated
scanning. Some programs forbid scanners entirely; then use only Caido and
manual testing, and mark the scan items in Coverage as not applicable.

## Saving straight into the drop folder

Point each tool's output option at the program's folder and the result is
imported within seconds of the tool finishing. **Capture → Tool readers** in
ScopeLace gives the command for every tool with your program's folder filled
in. The folder is `~/ScopeLaceInbox/<program>/` on the computer running
ScopeLace; in a VM, the shared folder (for example `/mnt/inbox/<program>/`);
in WSL, `/mnt/c/Users/<you>/ScopeLaceInbox/<program>/`. Use a timestamp in the
name so runs never overwrite each other. Commands tested on 2026-11-28/29:

```sh
P=~/ScopeLaceInbox/<program>; U=https://<in-scope host>; T=$(date +%Y%m%d-%H%M%S)
httpx    -u $U -no-fallback-scheme -json -o $P/httpx-$T.jsonl
katana   -u $U -d 3 -jc -rl 10 -jsonl -o $P/katana-$T.jsonl
ffuf     -u $U/FUZZ -w words.txt -fc 404 -rate 10 -of json -o $P/ffuf-$T.json
dirsearch -u $U -w words.txt -O json -o $P/dirsearch-$T.json
nuclei   -u $U -as -ni -rl 50 -jsonl -o $P/.nuclei-$T.jsonl; mv $P/.nuclei-$T.jsonl $P/nuclei-$T.jsonl
nikto    -h $U -maxtime 120 -Format json -o $P/nikto-$T.json
dalfox   url "$U/search?q=test" --format json -o $P/dalfox-$T.json
arjun    -u $U/api/products -o $P/arjun-$T.json
nmap     -sV -p 1-10000 <in-scope address> -oX $P/nmap-$T.xml
naabu    -host <in-scope address> -p 1-10000 -s c -json -o $P/naabu-$T.jsonl
whatweb  $U --log-json=$P/whatweb-$T.json
wafw00f  $U -o $P/wafw00f-$T.json
testssl  --jsonfile $P/testssl-$T.json <in-scope host>
semgrep  --config p/default --sarif -o $P/semgrep-$T.sarif ./src
checkov  -d ./infra -o json > $P/checkov-$T.json
trivy    config --format json -o $P/trivy-$T.json ./infra
```

- A file is read once it stops changing; through a VM's shared folder it also
  waits until it looks the same twice. A tool that pauses mid-run can still be
  read early: write to a dot-file and rename it at the end (as nuclei above).
- A tool that found nothing (an empty file, `[]` or `[{}]`) shows as
  **nothing found**, not as a failure.
- A file of a kind the folder does not read stays where it is and is listed in
  the drop folder panel under **Not read**, with the reason.
- A proxy's own error page (Caido, Burp, ZAP answering 502 because the target
  was down) is left out and counted, never stored as the target's answer.
- Hosts and ports outside the program's scope are counted and never stored:
  an open port on an in-scope host is kept only if the scope allows that port.

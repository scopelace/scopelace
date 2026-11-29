/**
 * Every format ScopeLace reads: what to run, the output option, and what it
 * becomes. Shown on Tool readers, in the drop folder panel, Import and Help.
 *
 * Commands write into $P, the program's drop folder (~/ScopeLaceInbox/<program>,
 * or that folder shared into a VM or WSL); $U is the target URL. Where a tool
 * can be read while it is still writing, the command writes a hidden dot-file
 * and renames it at the end. "tested" names the version the command was run
 * with on 2026-11-28/29 (Ubuntu 24.04 and macOS).
 */
export type ToolCategory =
  | 'Proxies and traffic'
  | 'Web scanners'
  | 'Discovery'
  | 'Hosts and ports'
  | 'Technology and TLS'
  | 'Code, secrets and dependencies'
  | 'Cloud, containers and infrastructure'
  | 'QA, tests and performance'
  | 'Callbacks';

export type ToolAudience = 'security' | 'qa' | 'cloud';

export interface ToolFormat {
  tool: string;
  category: ToolCategory;
  for: ToolAudience[];
  /** The output option, short. */
  output: string;
  /** A complete command that writes the file into the drop folder ($P), when the tool has one. */
  command?: string;
  gives: string;
  tested?: string;
  note?: string;
}

export const TOOL_CATEGORIES: readonly ToolCategory[] = [
  'Proxies and traffic', 'Web scanners', 'Discovery', 'Hosts and ports', 'Technology and TLS',
  'Code, secrets and dependencies', 'Cloud, containers and infrastructure', 'QA, tests and performance', 'Callbacks',
];

export const TOOL_FORMATS: readonly ToolFormat[] = [
  // Proxies and traffic
  { tool: 'Caido', category: 'Proxies and traffic', for: ['security', 'qa'], output: 'live sync (read-only API), or HAR export', gives: 'full traffic', note: 'Capture → Import → Live from Caido, with a token' },
  { tool: 'Burp Suite', category: 'Proxies and traffic', for: ['security', 'qa'], output: 'Save items (XML), or HAR', gives: 'full traffic', note: 'Or the ScopeLace extension for Burp (extensions/burp)' },
  { tool: 'OWASP ZAP', category: 'Proxies and traffic', for: ['security', 'qa'], output: 'Report → Traditional JSON, or live sync', gives: 'traffic + findings to verify' },
  { tool: 'mitmproxy', category: 'Proxies and traffic', for: ['security', 'qa'], output: 'mitmdump --set hardump=file.har', command: 'mitmdump --set hardump=$P/mitm-$(date +%Y%m%d-%H%M%S).har', gives: 'full traffic' },
  { tool: 'Browser DevTools', category: 'Proxies and traffic', for: ['security', 'qa'], output: 'Network → Save all as HAR', gives: 'full traffic', note: 'Or the ScopeLace browser extension, which sends traffic as you browse' },
  { tool: 'OpenAPI / Postman / curl', category: 'Proxies and traffic', for: ['security', 'qa'], output: 'the document as it is', gives: 'documented endpoints (spec vs traffic)' },

  // Web scanners
  { tool: 'nuclei', category: 'Web scanners', for: ['security'], output: '-jsonl -o file.jsonl', command: 'T=$(date +%Y%m%d-%H%M%S); nuclei -u $U -as -ni -rl 50 -jsonl -o $P/.nuclei-$T.jsonl; mv $P/.nuclei-$T.jsonl $P/nuclei-$T.jsonl', gives: 'traffic + findings to verify', tested: 'v3.11.1', note: '-as runs the templates for the technology found; -ni uses no public callback server. No match: "nothing found".' },
  { tool: 'Nikto', category: 'Web scanners', for: ['security'], output: '-Format json -o file.json', command: 'nikto -h $U -maxtime 120 -Format json -o $P/nikto-$(date +%Y%m%d-%H%M%S).json', gives: 'traffic + findings to verify', tested: '2.5 (from GitHub; the Ubuntu package 2.1.5 has no JSON)' },
  { tool: 'dalfox', category: 'Web scanners', for: ['security'], output: '--format json -o file.json', command: 'dalfox url "$U/search?q=test" --format json -o $P/dalfox-$(date +%Y%m%d-%H%M%S).json', gives: 'cross-site scripting findings to verify', tested: 'v2.13.1', note: 'dalfox adds to an existing file: use a new name each run' },
  { tool: 'Burp Scanner', category: 'Web scanners', for: ['security'], output: 'Issues → Report selected issues → XML (with requests)', gives: 'traffic + findings to verify' },
  { tool: 'Acunetix', category: 'Web scanners', for: ['security'], output: 'Export → XML', gives: 'traffic + findings to verify' },
  { tool: 'Nessus', category: 'Web scanners', for: ['security'], output: 'Export → Nessus (.nessus)', gives: 'web findings to verify' },
  { tool: 'WPScan', category: 'Web scanners', for: ['security'], output: '--format json -o file.json', command: 'wpscan --url $U --format json -o $P/wpscan-$(date +%Y%m%d-%H%M%S).json', gives: 'findings + leads' },
  { tool: 'sqlmap', category: 'Web scanners', for: ['security'], output: 'results CSV (--results-file)', gives: 'findings to confirm' },

  // Discovery
  { tool: 'httpx', category: 'Discovery', for: ['security', 'qa'], output: '-json -o file.jsonl', command: 'httpx -u $U -no-fallback-scheme -json -o $P/httpx-$(date +%Y%m%d-%H%M%S).jsonl', gives: 'live URLs, status, title, technology', tested: 'v1.12.0', note: '-no-fallback-scheme: through a proxy, httpx otherwise records the proxy\'s error page for https' },
  { tool: 'katana', category: 'Discovery', for: ['security', 'qa'], output: '-jsonl -o file.jsonl', command: 'katana -u $U -d 3 -jc -rl 10 -jsonl -o $P/katana-$(date +%Y%m%d-%H%M%S).jsonl', gives: 'crawled requests', tested: 'v1.8.0' },
  { tool: 'ffuf', category: 'Discovery', for: ['security'], output: '-of json -o file.json', command: 'ffuf -u $U/FUZZ -w words.txt -fc 404 -rate 10 -of json -o $P/ffuf-$(date +%Y%m%d-%H%M%S).json', gives: 'paths that answered, with status', tested: '2.1.0' },
  { tool: 'dirsearch', category: 'Discovery', for: ['security'], output: '-O json -o file.json', command: 'dirsearch -u $U -w words.txt -O json -o $P/dirsearch-$(date +%Y%m%d-%H%M%S).json', gives: 'paths that answered', tested: '0.5.0 (older versions: --format json)' },
  { tool: 'feroxbuster', category: 'Discovery', for: ['security'], output: '--json -o file.jsonl', command: 'feroxbuster -u $U --json -o $P/ferox-$(date +%Y%m%d-%H%M%S).jsonl', gives: 'paths that answered' },
  { tool: 'Kiterunner', category: 'Discovery', for: ['security'], output: 'default text output (> file.txt)', gives: 'API routes that answered' },
  { tool: 'gowitness', category: 'Discovery', for: ['security', 'qa'], output: '--write-jsonl', gives: 'traffic + screenshot leads' },
  { tool: 'Arjun', category: 'Discovery', for: ['security'], output: '-o file.json', command: 'arjun -u $U/api/products -o $P/arjun-$(date +%Y%m%d-%H%M%S).json', gives: 'hidden parameter leads', tested: '2.2.7', note: 'No proxy option: set HTTP_PROXY. Nothing found: Arjun writes no file.' },
  { tool: 'x8', category: 'Discovery', for: ['security'], output: '-O json -o file.json', gives: 'hidden parameter leads' },
  { tool: 'GraphQL introspection', category: 'Discovery', for: ['security', 'qa'], output: 'the introspection answer (JSON)', gives: 'operation leads' },
  { tool: 'gau / waybackurls', category: 'Discovery', for: ['security'], output: 'one URL per line (> urls.txt)', gives: 'URLs seen before (not seen yet in your traffic)' },

  // Hosts and ports
  { tool: 'subfinder', category: 'Hosts and ports', for: ['security'], output: '-oJ -o file.jsonl', command: 'subfinder -d example.com -oJ -o $P/subfinder-$(date +%Y%m%d-%H%M%S).jsonl', gives: 'host leads (in scope only)' },
  { tool: 'dnsx', category: 'Hosts and ports', for: ['security'], output: '-json -o file.jsonl', gives: 'host leads, dangling CNAMEs' },
  { tool: 'Amass', category: 'Hosts and ports', for: ['security'], output: 'text output (> file.txt)', gives: 'host leads' },
  { tool: 'nmap', category: 'Hosts and ports', for: ['security'], output: '-oX file.xml', command: 'nmap -sV -p 1-10000 HOST -oX $P/nmap-$(date +%Y%m%d-%H%M%S).xml', gives: 'open service leads (ports outside the scope are refused)', tested: '7.94' },
  { tool: 'naabu', category: 'Hosts and ports', for: ['security'], output: '-json -o file.jsonl', command: 'naabu -host HOST -p 1-10000 -s c -json -o $P/naabu-$(date +%Y%m%d-%H%M%S).jsonl', gives: 'open port leads (ports outside the scope are refused)', tested: '2.7.0' },
  { tool: 'masscan', category: 'Hosts and ports', for: ['security'], output: '-oJ file.json', gives: 'open port leads' },

  // Technology and TLS
  { tool: 'WhatWeb', category: 'Technology and TLS', for: ['security'], output: '--log-json=file.json', command: 'whatweb $U --log-json=$P/whatweb-$(date +%Y%m%d-%H%M%S).json', gives: 'technology leads', tested: '0.5.5' },
  { tool: 'wafw00f', category: 'Technology and TLS', for: ['security'], output: '-o file.json', command: 'wafw00f $U -o $P/wafw00f-$(date +%Y%m%d-%H%M%S).json', gives: 'firewall leads', tested: 'v2.2.0' },
  { tool: 'testssl.sh', category: 'Technology and TLS', for: ['security'], output: '--jsonfile file.json', command: 'testssl --jsonfile $P/testssl-$(date +%Y%m%d-%H%M%S).json https://HOST', gives: 'TLS leads', tested: '3.2 (Ubuntu names the command testssl)' },
  { tool: 'sslyze', category: 'Technology and TLS', for: ['security'], output: '--json_out=file.json', command: 'sslyze --json_out=$P/sslyze-$(date +%Y%m%d-%H%M%S).json HOST:443', gives: 'TLS and certificate leads', tested: '6.3.1' },
  { tool: 'retire.js', category: 'Technology and TLS', for: ['security'], output: '--outputformat json', gives: 'vulnerable library leads' },

  // Code, secrets and dependencies
  { tool: 'Semgrep', category: 'Code, secrets and dependencies', for: ['security', 'qa'], output: '--sarif -o file.sarif', command: 'semgrep --config p/default --sarif -o $P/semgrep-$(date +%Y%m%d-%H%M%S).sarif ./src', gives: 'code leads with file and line', tested: '1.187.0' },
  { tool: 'CodeQL / Bandit / other SARIF', category: 'Code, secrets and dependencies', for: ['security', 'qa'], output: 'SARIF', gives: 'code leads' },
  { tool: 'gitleaks', category: 'Code, secrets and dependencies', for: ['security'], output: '--report-format json -r file.json', gives: 'secret leads (fingerprints only, never the value)' },
  { tool: 'trufflehog', category: 'Code, secrets and dependencies', for: ['security'], output: '--json > file.jsonl', gives: 'secret leads (fingerprints only, never the value)' },
  { tool: 'npm audit', category: 'Code, secrets and dependencies', for: ['security', 'qa'], output: 'npm audit --json > file.json', gives: 'dependency leads' },
  { tool: 'osv-scanner', category: 'Code, secrets and dependencies', for: ['security', 'qa'], output: '--format json', gives: 'dependency leads' },

  // Cloud, containers and infrastructure
  { tool: 'Trivy (image, filesystem, config)', category: 'Cloud, containers and infrastructure', for: ['security', 'cloud'], output: '--format json -o file.json (or sarif)', command: 'trivy config --format json -o $P/trivy-$(date +%Y%m%d-%H%M%S).json ./infra', gives: 'misconfiguration and vulnerability leads', tested: '0.6x' },
  { tool: 'Checkov', category: 'Cloud, containers and infrastructure', for: ['security', 'cloud'], output: '-o json > file.json (or -o sarif)', command: 'checkov -d ./infra -o json > $P/checkov-$(date +%Y%m%d-%H%M%S).json', gives: 'misconfiguration leads (Checkov gives no severity: medium)', tested: '3.4.11' },
  { tool: 'KICS', category: 'Cloud, containers and infrastructure', for: ['security', 'cloud'], output: '--report-formats json (or sarif)', command: 'docker run --rm -v "$PWD/infra":/path -v "$P":/out checkmarx/kics scan -p /path -o /out --output-name kics-$(date +%Y%m%d-%H%M%S) --report-formats json --ignore-on-exit all', gives: 'misconfiguration leads', tested: 'v2.2.1' },
  { tool: 'tfsec', category: 'Cloud, containers and infrastructure', for: ['security', 'cloud'], output: '--format json --out file.json (or sarif)', command: 'tfsec ./infra --format json --out $P/tfsec-$(date +%Y%m%d-%H%M%S).json --soft-fail', gives: 'Terraform misconfiguration leads', tested: '1.28 (stops at the first HCL syntax error)' },

  { tool: 'Prowler (AWS, Azure, Google Cloud, Kubernetes)', category: 'Cloud, containers and infrastructure', for: ['security', 'cloud'], output: '-M json-ocsf -o folder', command: 'prowler aws -M json-ocsf -o $P/prowler-$(date +%Y%m%d-%H%M%S)', gives: 'cloud account leads: one per failed check, with how many resources failed it', tested: '5.53 (against a local AWS emulator)', note: 'Read-only checks of your own cloud account, with your own credentials. Only failed checks become leads.' },
  { tool: 'ScoutSuite (AWS, Azure, Google Cloud)', category: 'Cloud, containers and infrastructure', for: ['security', 'cloud'], output: 'scoutsuite-results/scoutsuite_results_*.js', command: 'scout aws --no-browser --report-dir ./scout && cp ./scout/scoutsuite-results/scoutsuite_results_*.js $P/', gives: 'cloud account leads: one per rule that flagged something', tested: '5.14.0 (against a local AWS emulator)', note: 'Copy only the scoutsuite_results_*.js file into the drop folder, not the HTML report.' },

  // QA, tests and performance
  { tool: 'JUnit XML (any test runner)', category: 'QA, tests and performance', for: ['qa'], output: 'JUnit XML report', gives: 'test results on matching test cases' },
  { tool: 'Postman / Newman', category: 'QA, tests and performance', for: ['qa'], output: 'newman run … -r json --reporter-json-export file.json', gives: 'test results' },
  { tool: 'TestRail / Xray / Zephyr', category: 'QA, tests and performance', for: ['qa'], output: 'CSV export (Test cases → Import CSV)', gives: 'test cases' },
  { tool: 'JMeter', category: 'QA, tests and performance', for: ['qa'], output: 'results .jtl (CSV)', gives: 'traffic with response times' },
  { tool: 'k6', category: 'QA, tests and performance', for: ['qa'], output: '--out json=file.json', command: 'k6 run --out json=$P/k6-$(date +%Y%m%d-%H%M%S).jsonl script.js', gives: 'traffic with response times' },

  // Callbacks
  { tool: 'interactsh-client', category: 'Callbacks', for: ['security'], output: '-json -o file.jsonl', gives: 'out-of-band callbacks, linked to the request that caused them' },
];

/** How to get a result file into ScopeLace from where the tool ran. */
export const GETTING_FILES_IN: readonly { where: string; how: string }[] = [
  { where: 'This computer', how: 'Write the file into ~/ScopeLaceInbox/<program> (the commands above do, with P=~/ScopeLaceInbox/<program>). It is read within seconds and moved to done/ or failed/.' },
  { where: 'A VM (UTM, VirtualBox, VMware)', how: 'Share ~/ScopeLaceInbox into the VM (UTM: VirtFS or virtiofs) and use that shared path as P. Route the VM\'s traffic through your proxy on the host.' },
  { where: 'WSL on Windows', how: 'P=/mnt/c/Users/<you>/ScopeLaceInbox/<program>: the Windows folder, seen from Ubuntu.' },
  { where: 'Another computer', how: 'Copy the file over (scp, a synced folder, a USB stick) into the drop folder, or open Capture → Import and choose it.' },
];

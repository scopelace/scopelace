import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TOOL_READERS } from '../src/adapters/tool-readers.ts';
import { looksLikeUrlList, parseUrlList } from '../src/adapters/tools-more.ts';
import { looksLikeCurl, looksLikeOpenApi, looksLikePostman } from '../src/adapters/declared.ts';
import { hostInScope } from '../src/scope/match.ts';
import { parseProgram } from '../src/scope/schema.ts';

const dir = join(import.meta.dirname, '..', '..', '..', 'examples', 'tool-results');
const read = (f: string) => readFileSync(join(dir, f), 'utf8');
const reader = (id: string) => TOOL_READERS.find((r) => r.id === id)!;

const FILES: Record<string, string> = {
  nuclei: 'shoplab-nuclei.jsonl',
  httpx: 'shoplab-httpx.jsonl',
  ffuf: 'shoplab-ffuf.json',
  katana: 'shoplab-katana.jsonl',
  feroxbuster: 'shoplab-feroxbuster.jsonl',
  zap: 'shoplab-zap.json',
  sarif: 'shoplab-code-scan.sarif',
  subfinder: 'shoplab-subfinder.jsonl',
  dnsx: 'shoplab-dnsx.jsonl',
  arjun: 'shoplab-arjun.json',
  x8: 'shoplab-x8.json',
  dalfox: 'shoplab-dalfox.json',
  nikto: 'shoplab-nikto.json',
  testssl: 'shoplab-testssl.json',
  nmap: 'shoplab-nmap.xml',
  trufflehog: 'shoplab-trufflehog.jsonl',
  gitleaks: 'shoplab-gitleaks.json',
  graphql: 'shoplab-graphql.json',
  kiterunner: 'shoplab-kiterunner.txt',
  dirsearch: 'shoplab-dirsearch.json',
  naabu: 'shoplab-naabu.jsonl',
  whatweb: 'shoplab-whatweb.json',
  wpscan: 'shoplab-wpscan.json',
  amass: 'shoplab-amass.txt',
  wafw00f: 'shoplab-wafw00f.json',
  retire: 'shoplab-retire.json',
  masscan: 'shoplab-masscan.json',
  sslyze: 'shoplab-sslyze.json',
  gowitness: 'shoplab-gowitness.jsonl',
  'npm-audit': 'shoplab-npm-audit.json',
  'osv-scanner': 'shoplab-osv.json',
  interactsh: 'shoplab-interactsh.jsonl',
  'burp-issues': 'shoplab-burp-issues.xml',
  acunetix: 'shoplab-acunetix.xml',
  nessus: 'shoplab.nessus',
  trivy: 'shoplab-trivy.json',
  checkov: 'shoplab-checkov.json',
  kics: 'shoplab-kics.json',
  tfsec: 'shoplab-tfsec.json',
  scoutsuite: 'shoplab-scoutsuite.js',
  prowler: 'shoplab-prowler.ocsf.json',
  jmeter: 'shoplab-jmeter.jtl',
  k6: 'shoplab-k6.jsonl',
  sqlmap: 'shoplab-sqlmap.csv',
};

describe('every tool reader', () => {
  it('has a sample, and each sample is claimed by exactly its own reader', () => {
    expect(Object.keys(FILES).sort()).toEqual(TOOL_READERS.map((r) => r.id).sort());
    for (const [tool, file] of Object.entries(FILES)) {
      const text = read(file);
      expect(TOOL_READERS.filter((r) => r.detect(text)).map((r) => r.id), file).toEqual([tool]);
      expect(looksLikeUrlList(text), file).toBe(false);
    }
  });

  it('never mistakes a URL list for anything else, nor anything else for one', () => {
    const urls = read('shoplab-gau.txt');
    expect(looksLikeUrlList(urls)).toBe(true);
    expect(TOOL_READERS.filter((r) => r.detect(urls))).toEqual([]);
    expect(looksLikeCurl(urls) || looksLikeOpenApi(urls) || looksLikePostman(urls)).toBe(false);
  });
});

describe('new readers', () => {
  it('SARIF: one code lead per result with file:line and severity from security-severity', () => {
    const { leads } = reader('sarif').parse(read('shoplab-code-scan.sarif'));
    expect(leads).toHaveLength(2);
    expect(leads![0]).toMatchObject({ kind: 'code', source: 'Sample Code Scanner', severity: 'medium', location: 'labs/shoplab/src/routes/auth.js:42', target: null });
    expect(leads![1]!.severity).toBe('critical');
    expect(leads![1]!.evidence).toContain('CWE-89');
  });

  it('subfinder merges sources per host; dnsx flags a CNAME that does not resolve', () => {
    const sub = reader('subfinder').parse(read('shoplab-subfinder.jsonl')).leads!;
    expect(sub).toHaveLength(4);
    expect(sub[0]!.evidence[0]).toBe('sources: crtsh, certspotter');
    const dns = reader('dnsx').parse(read('shoplab-dnsx.jsonl')).leads!;
    expect(dns.map((l) => l.ruleId)).toEqual(['resolved-host', 'dangling-cname']);
    expect(dns[1]!.severity).toBe('medium');
  });

  it('URL lists become declared GET paths, merged per path, with parameter names and no values', () => {
    const d = parseUrlList(read('shoplab-gau.txt'));
    expect(d.map((x) => `${x.host}${x.pathTemplate}`)).toEqual([
      'shop.shoplab.test/', 'shop.shoplab.test/products', 'api.shoplab.test/api/v1/legacy/export', 'admin.shoplab.test/login',
    ]);
    expect(d[1]!.summary).toBe('parameters: id, ref, utm');
    expect(JSON.stringify(d)).not.toContain('mail');
  });

  it('Arjun and x8: parameter leads, never the headers Arjun saved', () => {
    const a = reader('arjun').parse(read('shoplab-arjun.json')).leads!;
    expect(a[0]).toMatchObject({ kind: 'parameter', severity: 'low', target: { url: 'https://api.shoplab.test/api/orders' } });
    expect(JSON.stringify(a)).not.toContain('FAKE-EXAMPLE');
    const x = reader('x8').parse(read('shoplab-x8.json')).leads!;
    expect(x[0]!.evidence).toEqual(['parameter: admin']);
  });

  it('dalfox: a finding on the clean path, without the payload in the URL', () => {
    const r = reader('dalfox').parse(read('shoplab-dalfox.json'));
    expect(r.entries[0]!.request.url).toBe('https://shop.shoplab.test/search');
    expect(r.findings[0]).toMatchObject({ severity: 'high', ruleId: 'xss-v', evidence: ['parameter: q', 'context: inHTML-none(1)-URL', 'CWE-79'] });
  });

  it('Nikto builds URLs from host, port and TLS', () => {
    const r = reader('nikto').parse(read('shoplab-nikto.json'));
    expect(r.entries.map((e) => e.request.url)).toEqual(['https://shop.shoplab.test/', 'https://shop.shoplab.test/backup.zip']);
    expect(r.findings).toHaveLength(2);
  });

  it('testssl.sh keeps LOW and above only', () => {
    const l = reader('testssl').parse(read('shoplab-testssl.json')).leads!;
    expect(l.map((x) => [x.ruleId, x.severity, x.location])).toEqual([
      ['TLS1', 'low', 'shop.shoplab.test:443'],
      ['HSTS', 'medium', 'shop.shoplab.test:443'],
    ]);
  });

  it('nmap: open ports only, unusual web ports raised', () => {
    const l = reader('nmap').parse(read('shoplab-nmap.xml')).leads!;
    expect(l.map((x) => [x.ruleId, x.severity])).toEqual([['tcp/443', 'info'], ['tcp/8443', 'low']]);
    expect(() => reader('nmap').parse('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "b">]><nmaprun/>')).toThrow(/ENTITY/);
  });

  it('trufflehog and gitleaks: the raw secret only in the transient field, never in title, location or evidence', () => {
    for (const [id, file] of [['trufflehog', 'shoplab-trufflehog.jsonl'], ['gitleaks', 'shoplab-gitleaks.json']] as const) {
      const [lead] = reader(id).parse(read(file)).leads!;
      expect(lead!.kind).toBe('secret');
      expect(lead!.secret).toBeTruthy();
      const { secret, ...rest } = lead!;
      expect(JSON.stringify(rest)).not.toContain(secret!);
    }
    const [g] = reader('gitleaks').parse(read('shoplab-gitleaks.json')).leads!;
    expect(g!.location).toBe('labs/shoplab/src/config.js:7 @ 000000000000');
  });

  it('GraphQL: one lead per operation, sensitive mutations raised', () => {
    const l = reader('graphql').parse(read('shoplab-graphql.json')).leads!;
    expect(l.map((x) => x.title)).toEqual(['query product(id)', 'query me()', 'mutation addToCart(productId, qty)', 'mutation deleteUser(id)']);
    expect(l[3]!.severity).toBe('low');
  });

  it('Kiterunner: traffic entries with method and status', () => {
    const r = reader('kiterunner').parse(read('shoplab-kiterunner.txt'));
    expect(r.entries.map((e) => [e.request.method, e.response.status])).toEqual([['GET', 200], ['POST', 401]]);
  });
});

describe('hostInScope', () => {
  const program = parseProgram(JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'examples', 'scopes', 'shoplab.scope.json'), 'utf8')));
  it('accepts hosts an include rule names, rejects wholly excluded and unknown hosts', () => {
    expect(hostInScope(program, 'api.shoplab.test')).toBe(true);
    expect(hostInScope(program, 'shop.shoplab.test:443')).toBe(true);
    expect(hostInScope(program, 'admin.shoplab.test')).toBe(false);
    expect(hostInScope(program, 'staging.shoplab.test')).toBe(false);
    expect(hostInScope({ ...program, killSwitch: true }, 'api.shoplab.test')).toBe(false);
  });
  it('judges the port: only the ports the scope allows (found when naabu stored every lab port on 127.0.0.1)', () => {
    const lab = parseProgram({
      schemaVersion: 1, id: 'lab', name: 'Lab',
      authorization: { source: 'Own lab', confirmedBy: 'me', confirmedAt: '2026-11-20', allowsActiveTesting: true },
      rules: [{ kind: 'include', host: '127.0.0.1', schemes: ['http'], ports: [4100] }, { kind: 'exclude', host: '127.0.0.1', ports: [4101] }],
    });
    expect(hostInScope(lab, '127.0.0.1', { port: 4100 })).toBe(true);
    expect(hostInScope(lab, '127.0.0.1:4100')).toBe(true);
    expect(hostInScope(lab, '127.0.0.1', { port: 4500 })).toBe(false);
    expect(hostInScope(lab, '127.0.0.1:4200')).toBe(false);
    expect(hostInScope(lab, '127.0.0.1')).toBe(true); // a host lead without a port (a subdomain, DNS)
    // No ports listed: the default ports of the rule's schemes.
    expect(hostInScope(program, 'shop.shoplab.test', { port: 443 })).toBe(true);
    expect(hostInScope(program, 'shop.shoplab.test', { port: 8443 })).toBe(false);
  });
});

describe('port leads carry their port; nmap also gives the address', () => {
  it('nmap: "localhost" with address 127.0.0.1 has both names and the port', () => {
    const xml = '<?xml version="1.0"?><nmaprun><host><address addr="127.0.0.1" addrtype="ipv4"/><hostnames><hostname name="localhost" type="PTR"/></hostnames><ports><port protocol="tcp" portid="4100"><state state="open"/><service name="http"/></port></ports></host></nmaprun>';
    expect(reader('nmap').parse(xml).leads![0]!.target).toEqual({ host: 'localhost', port: 4100, aliases: ['127.0.0.1'] });
  });
  it('naabu: the port is on the target', () => {
    expect(reader('naabu').parse('{"host":"127.0.0.1","ip":"127.0.0.1","port":4500,"protocol":"tcp"}').leads![0]!.target).toEqual({ host: '127.0.0.1', port: 4500 });
  });
});

describe('readers for masscan, sslyze, gowitness, npm audit and osv-scanner', () => {
  const lead = (id: string, f: string) => reader(id).parse(read(f));
  it('masscan: one lead per open port, tolerating the trailing comma older versions write', () => {
    expect(lead('masscan', 'shoplab-masscan.json').leads!.map((l) => l.location)).toEqual(['203.0.113.10:443', '203.0.113.10:8443']);
    const legacy = '[\n{ "ip": "203.0.113.11", "ports": [ {"port": 22, "proto": "tcp", "status": "open"} ] },\n]\n';
    expect(reader('masscan').parse(legacy).leads!.map((l) => l.location)).toEqual(['203.0.113.11:22']);
  });
  it('sslyze: old TLS and missing TLS 1.3, nothing for what is fine', () => {
    expect(lead('sslyze', 'shoplab-sslyze.json').leads!.map((l) => [l.ruleId, l.severity])).toEqual([['old-tls', 'medium'], ['no-tls13', 'info']]);
  });
  it('gowitness: traffic plus a screenshot lead per page', () => {
    const r = lead('gowitness', 'shoplab-gowitness.jsonl');
    expect(r.entries.map((e) => e.request.url)).toEqual(['https://api.shoplab.test/', 'https://admin.shoplab.test/login']);
    expect(r.leads![0]!.detail).toBe('Screenshot: https---api.shoplab.test.jpeg');
  });
  it('npm audit and osv-scanner: dependency leads with severity', () => {
    expect(lead('npm-audit', 'shoplab-npm-audit.json').leads!.map((l) => [l.location, l.severity])).toEqual([['package example-lib', 'high'], ['package other-lib', 'medium']]);
    const osv = lead('osv-scanner', 'shoplab-osv.json').leads!;
    expect(osv).toHaveLength(1);
    expect(osv[0]).toMatchObject({ severity: 'high', title: 'example-lib 1.9.0 has 1 known issue' });
  });
});

describe('commercial scanner exports', () => {
  it('Burp Scanner issues: findings to verify with the request and response, false positives dropped', () => {
    const r = reader('burp-issues').parse(read('shoplab-burp-issues.xml'));
    expect(r.findings.map((f) => [f.title, f.severity])).toEqual([['Cross-site scripting (reflected)', 'high'], ['Strict transport security not enforced', 'low']]);
    expect(r.findings[0]!.url).toBe('https://api.shoplab.test/api/products');
    expect(r.findings[0]!.description).toContain('The value of the q request parameter');
    expect(r.findings[0]!.evidence).toContain('Burp confidence: Firm');
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0]!.response.status).toBe(200);
  });

  it('Acunetix: alerts with CWE and parameter, raw request kept as traffic', () => {
    const r = reader('acunetix').parse(read('shoplab-acunetix.xml'));
    expect(r.findings.map((f) => [f.title, f.severity])).toEqual([['SQL injection', 'high'], ['Clickjacking: X-Frame-Options header', 'low']]);
    expect(r.findings[0]!.url).toBe('https://shop.shoplab.test/products');
    expect(r.findings[0]!.evidence).toEqual(expect.arrayContaining(['parameter: id', 'CWE-89']));
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0]!.response.status).toBe(500);
  });

  it('Nessus: web checks from Low up, by host name, with CVEs', () => {
    const r = reader('nessus').parse(read('shoplab.nessus'));
    expect(r.findings.map((f) => f.title)).toEqual(['HSTS Missing From HTTPS Server (RFC 6797)', 'Apache 2.4.x < 2.4.58 Multiple Vulnerabilities']);
    expect(r.findings[1]!.severity).toBe('high');
    expect(r.findings[1]!.url).toBe('https://api.shoplab.test/');
    expect(r.findings[1]!.evidence).toEqual(expect.arrayContaining(['CVE-2023-31122']));
    expect(r.entries).toHaveLength(1);
  });

  it('refuses entity declarations in all three', () => {
    const evil = '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]>';
    expect(() => reader('burp-issues').parse(`${evil}<issues burpVersion="1"></issues>`)).toThrow(/ENTITY/);
    expect(() => reader('acunetix').parse(`${evil}<ScanGroup><ReportItems/></ScanGroup>`)).toThrow(/ENTITY/);
    expect(() => reader('nessus').parse(`${evil}<NessusClientData_v2/>`)).toThrow(/ENTITY/);
  });
});

describe('SARIF from cloud and code scanners', () => {
  const sarif = (name: string, results: { level?: string; uri: string }[], rules: object[] = []) =>
    JSON.stringify({ version: '2.1.0', runs: [{ tool: { driver: { name, rules } }, results: results.map((r, i) => ({ ruleId: `R${i}`, level: r.level, message: { text: 'm' }, locations: [{ physicalLocation: { artifactLocation: { uri: r.uri }, region: { startLine: 3 } } }] })) }] });
  it('a tool that marks everything "error" and grades nothing (Checkov) is shown as medium, and says so', () => {
    const leads = reader('sarif').parse(sarif('Checkov', [{ level: 'error', uri: 'iac/iac/main.tf' }, { level: 'error', uri: 'iac/iac/deploy.yaml' }])).leads!;
    expect(leads.map((l) => [l.source, l.severity, l.location])).toEqual([['Checkov', 'medium', 'iac/main.tf:3'], ['Checkov', 'medium', 'iac/deploy.yaml:3']]);
    expect(leads[0]!.evidence).toContain('Checkov gives no severity: shown as medium');
  });
  it('graded levels are kept, and container paths lose their leading ../', () => {
    const leads = reader('sarif').parse(sarif('KICS', [{ level: 'error', uri: '../../path/main.tf' }, { level: 'note', uri: 'file:///work/a%20b.tf' }])).leads!;
    expect(leads.map((l) => [l.severity, l.location])).toEqual([['high', 'path/main.tf:3'], ['low', '/work/a b.tf:3']]);
  });
});

describe('real-world output shapes found while testing on macOS and Linux', () => {
  it('dalfox: two runs appended into one file ("[{}]" then "[{…}]") are both read', () => {
    const hit = '[{"type":"V","inject_type":"inHTML-none(1)-URL","poc_type":"plain","method":"GET","data":"http://127.0.0.1:4100/search?q=x","param":"q","payload":"<x>","message_str":"Triggered XSS Payload"}]';
    const r = reader('dalfox').parse(`[{}]\n${hit}`);
    expect(r.findings.map((f) => f.url)).toEqual(['http://127.0.0.1:4100/search']);
  });
  it('sslyze 6: a certificate no trust store accepts is a lead, with the reason', () => {
    const doc = { server_scan_results: [{ server_location: { hostname: 'localhost', port: 8443 }, scan_result: {
      tls_1_3_cipher_suites: { result: { accepted_cipher_suites: [{}] } },
      certificate_info: { status: 'COMPLETED', result: { certificate_deployments: [{
        path_validation_results: [{ trust_store: { name: 'Mozilla' }, was_validation_successful: false, validation_error: 'self-signed' }, { trust_store: { name: 'Apple' }, was_validation_successful: false }],
        received_certificate_chain: [{ not_valid_after: '2000-01-01T00:00:00Z' }],
      }] } } } }] };
    const leads = reader('sslyze').parse(JSON.stringify(doc)).leads!;
    expect(leads.map((l) => [l.ruleId, l.severity])).toEqual([['cert-untrusted', 'medium'], ['cert-expired', 'high']]);
    expect(leads[0]!.evidence).toEqual(['2 trust stores refused it', 'self-signed']);
  });
});

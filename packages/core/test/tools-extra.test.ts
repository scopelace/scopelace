import { describe, expect, it } from 'vitest';
import { TOOL_READERS } from '../src/index.ts';

const pick = (text: string) => TOOL_READERS.find((r) => r.detect(text))?.id;
const read = (text: string) => TOOL_READERS.find((r) => r.detect(text))!.parse(text);

const DIRSEARCH = JSON.stringify({ info: { args: 'dirsearch -u https://app.lab.test', time: '2026-11-21 10:00:00' }, results: [
  { url: 'https://app.lab.test/admin/', status: 403, 'content-length': 12, 'content-type': 'text/html', redirect: '' },
  { url: 'https://app.lab.test/backup.zip', status: 200, 'content-length': 2048, 'content-type': 'application/zip', redirect: '' },
] });
const NAABU = ['{"host":"app.lab.test","ip":"10.0.0.5","port":443,"protocol":"tcp","tls":true}', '{"host":"app.lab.test","ip":"10.0.0.5","port":8080,"protocol":"tcp"}', '{"host":"app.lab.test","ip":"10.0.0.5","port":443,"protocol":"tcp"}'].join('\n');
const WHATWEB = JSON.stringify([{ target: 'https://app.lab.test/', http_status: 200, plugins: { Apache: { version: ['2.4.58'] }, HTTPServer: { string: ['Apache/2.4.58 (Ubuntu)'] }, jQuery: { version: ['3.5.1'] } } }]);
const WPSCAN = JSON.stringify({
  target_url: 'https://blog.lab.test/', start_time: 1763719200,
  interesting_findings: [{ url: 'https://blog.lab.test/xmlrpc.php', to_s: 'XML-RPC seems to be enabled', type: 'xmlrpc' }],
  version: { number: '6.1', status: 'insecure', vulnerabilities: [{ title: 'Example core issue', references: { cve: ['2026-0001'] } }] },
  plugins: { 'contact-form': { version: { number: '1.2' }, outdated: true, vulnerabilities: [{ title: 'Example plugin issue', references: {} }] } },
});
const AMASS = 'app.lab.test (FQDN) --> a_record --> 10.0.0.5 (IPAddress)\nlab.test (FQDN) --> ns_record --> ns1.lab.test (FQDN)\n10.0.0.0/24 (Netblock) --> contains --> 10.0.0.5 (IPAddress)';
const WAFW00F = JSON.stringify([{ url: 'https://app.lab.test', detected: true, firewall: 'ExampleWAF', manufacturer: 'Example Inc.' }, { url: 'https://api.lab.test', detected: false, firewall: 'None', manufacturer: 'None' }]);
const RETIRE = JSON.stringify({ version: '5.0.0', start: '2026-11-21T10:00:00Z', data: [
  { file: 'https://app.lab.test/static/jquery.min.js', results: [{ component: 'jquery', version: '3.4.1', vulnerabilities: [{ severity: 'medium', identifiers: { CVE: ['CVE-2020-11022'], summary: 'XSS in htmlPrefilter' } }] }] },
  { file: 'https://app.lab.test/static/ok.js', results: [{ component: 'lodash', version: '4.17.21', vulnerabilities: [] }] },
] });

describe('more tool readers', () => {
  it('each sample is recognised by its own reader', () => {
    expect([DIRSEARCH, NAABU, WHATWEB, WPSCAN, AMASS, WAFW00F, RETIRE].map(pick)).toEqual(['dirsearch', 'naabu', 'whatweb', 'wpscan', 'amass', 'wafw00f', 'retire']);
  });

  it('dirsearch gives traffic with statuses', () => {
    const r = read(DIRSEARCH);
    expect(r.entries.map((e) => [e.request.url, e.response.status])).toEqual([['https://app.lab.test/admin/', 403], ['https://app.lab.test/backup.zip', 200]]);
  });

  it('naabu gives one service lead per open port', () => {
    expect(read(NAABU).leads!.map((l) => l.location)).toEqual(['app.lab.test:443', 'app.lab.test:8080']);
  });

  it('whatweb gives traffic and a technology lead', () => {
    const r = read(WHATWEB);
    expect(r.entries).toHaveLength(1);
    expect(r.leads![0]!.detail).toBe('Apache 2.4.58, HTTPServer, jQuery 3.5.1');
  });

  it('WPScan gives findings to verify and leads', () => {
    const r = read(WPSCAN);
    expect(r.findings.map((f) => f.title)).toEqual(['WordPress 6.1: Example core issue', 'plugin contact-form: Example plugin issue']);
    expect(r.leads!.map((l) => [l.title, l.severity])).toEqual([['WordPress 6.1 (insecure)', 'medium'], ['Plugin contact-form 1.2', 'low'], ['XML-RPC seems to be enabled', 'info']]);
  });

  it('Amass gives host leads for names only', () => {
    expect(read(AMASS).leads!.map((l) => l.location).sort()).toEqual(['app.lab.test', 'lab.test', 'ns1.lab.test']);
  });

  it('wafw00f says what is in front of each host', () => {
    expect(read(WAFW00F).leads!.map((l) => l.title)).toEqual(['ExampleWAF in front of app.lab.test', 'No firewall detected in front of api.lab.test']);
  });

  it('retire.js lists only libraries with known issues', () => {
    const l = read(RETIRE).leads!;
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ title: 'jquery 3.4.1 has 1 known issue', severity: 'medium', evidence: ['CVE-2020-11022', 'XSS in htmlPrefilter'] });
  });
});

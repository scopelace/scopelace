import type { HarEntry } from '../har/schema.ts';
import { MAX_LINES, bare, firstJson, httpUrl, isObj, num, type Obj, records, str, when } from './tool-helpers.ts';
import type { Severity, ToolFinding, ToolLead, ToolResults } from './tools.ts';

/**
 * More tool readers: dirsearch, naabu, whatweb, WPScan, Amass, wafw00f and
 * retire.js. Same contract as the others: untrusted input, sizes capped,
 * nothing here sends anything; scope checks happen in the importer.
 */

const hostOnly = (v: unknown): string | undefined => {
  const s = str(v, 300)?.trim().toLowerCase().replace(/\.$/, '');
  return s && /^[a-z0-9*_.-]+(:\d{1,5})?$/.test(s) ? s : undefined;
};
const sevOf = (v: unknown, fallback: Severity = 'info'): Severity => {
  const s = String(v ?? '').toLowerCase();
  return s === 'critical' || s === 'high' || s === 'medium' || s === 'low' || s === 'info' ? s : fallback;
};
const parseArray = (text: string): unknown[] => {
  const v = JSON.parse(text.trim()) as unknown;
  if (!Array.isArray(v)) throw new Error('expected a JSON array');
  return v.slice(0, MAX_LINES);
};

/* ---------- dirsearch (--format json) ---------- */

export const looksLikeDirsearch = (text: string) => {
  const o = firstJson(text);
  if (!o || !Array.isArray(o['results']) || 'config' in o || 'commandline' in o) return false;
  const r = (o['results'] as unknown[])[0];
  return isObj(o['info']) || (isObj(r) && 'url' in r && 'status' in r && 'content-length' in r);
};

export function parseDirsearch(text: string): ToolResults {
  const doc = JSON.parse(text) as Obj;
  const at = when(isObj(doc['info']) ? doc['info']['time'] : undefined);
  const entries: HarEntry[] = [];
  for (const r of (doc['results'] as unknown[]).slice(0, MAX_LINES)) {
    if (!isObj(r)) continue;
    const url = httpUrl(r['url']);
    if (!url) continue;
    const headers = [
      ...(str(r['content-type'], 200) ? [{ name: 'Content-Type', value: str(r['content-type'], 200)! }] : []),
      ...(str(r['redirect'], 2000) ? [{ name: 'Location', value: str(r['redirect'], 2000)! }] : []),
    ];
    entries.push(bare('GET', url, num(r['status']) ?? 0, at, headers));
  }
  return { tool: 'dirsearch', entries, findings: [] };
}

/* ---------- naabu (-json) ---------- */

export const looksLikeNaabu = (text: string) => {
  const o = firstJson(text);
  // naabu lines are small: host/ip, a numeric port, protocol or tls. Nikto's JSON also has host, ip and port, plus vulnerabilities.
  return Boolean(o && typeof o['port'] === 'number' && 'ip' in o && ('protocol' in o || 'tls' in o) && !('vulnerabilities' in o) && !('template-id' in o) && !('status_code' in o));
};

export function parseNaabu(text: string): ToolResults {
  const leads: ToolLead[] = [];
  const seen = new Set<string>();
  for (const r of records(text)) {
    const host = hostOnly(r['host']) ?? hostOnly(r['ip']);
    const port = num(r['port']) ?? num(isObj(r['port']) ? r['port']['Port'] : undefined);
    if (!host || !port) continue;
    const key = `${host}:${port}`;
    if (seen.has(key)) continue;
    seen.add(key);
    leads.push({
      tool: 'naabu',
      kind: 'service',
      ruleId: 'open-port',
      title: `Open port ${port} on ${host}`,
      severity: 'info',
      target: { host, port, ...(hostOnly(r['ip']) && hostOnly(r['ip']) !== host && { aliases: [hostOnly(r['ip'])!] }) },
      location: key,
      evidence: [str(r['ip'], 60) ? `ip ${str(r['ip'], 60)}` : '', r['tls'] === true ? 'TLS' : ''].filter(Boolean),
    });
  }
  return { tool: 'naabu', entries: [], findings: [], leads };
}

/* ---------- whatweb (--log-json) ---------- */

export const looksLikeWhatweb = (text: string) => {
  const o = firstJson(text);
  return Boolean(o && 'target' in o && isObj(o['plugins']) && 'http_status' in o);
};

export function parseWhatweb(text: string): ToolResults {
  const t = text.trim();
  const rows = t.startsWith('[') ? parseArray(t).filter(isObj) : records(t);
  const entries: HarEntry[] = [];
  const leads: ToolLead[] = [];
  const at = when(undefined);
  for (const r of rows) {
    const url = httpUrl(r['target']);
    if (!url || !isObj(r['plugins'])) continue;
    const plugins = r['plugins'];
    const tech = Object.entries(plugins)
      .slice(0, 60)
      .map(([name, v]) => {
        const version = isObj(v) && Array.isArray(v['version']) ? String(v['version'][0] ?? '') : '';
        return version ? `${name} ${version}`.slice(0, 80) : name.slice(0, 80);
      });
    const headers = isObj(plugins['HTTPServer']) && Array.isArray(plugins['HTTPServer']['string']) ? [{ name: 'Server', value: String(plugins['HTTPServer']['string'][0]).slice(0, 200) }] : [];
    entries.push(bare('GET', url, num(r['http_status']) ?? 0, at, headers));
    leads.push({
      tool: 'whatweb',
      kind: 'service',
      ruleId: 'technologies',
      title: `Technologies on ${url.host}`,
      severity: 'info',
      target: { url: url.toString() },
      location: url.toString(),
      detail: tech.join(', '),
      evidence: tech.slice(0, 20),
    });
  }
  return { tool: 'whatweb', entries, findings: [], leads };
}

/* ---------- WPScan (--format json) ---------- */

export const looksLikeWpscan = (text: string) => {
  const o = firstJson(text);
  return Boolean(o && 'target_url' in o && ('interesting_findings' in o || 'plugins' in o || 'version' in o));
};

export function parseWpscan(text: string): ToolResults {
  const doc = JSON.parse(text) as Obj;
  const base = httpUrl(doc['target_url']);
  if (!base) throw new Error('expected a WPScan report with "target_url"');
  const findings: ToolFinding[] = [];
  const leads: ToolLead[] = [];
  const vulns = (owner: string, v: unknown) => {
    for (const x of (Array.isArray(v) ? v : []).slice(0, 200)) {
      if (!isObj(x)) continue;
      const title = str(x['title'], 300);
      if (!title) continue;
      const refs = isObj(x['references']) ? Object.entries(x['references']).flatMap(([k, list]) => (Array.isArray(list) ? list.slice(0, 3).map((r) => `${k}: ${String(r).slice(0, 120)}`) : [])) : [];
      findings.push({ tool: 'wpscan', ruleId: `wpscan:${owner}`, title: `${owner}: ${title}`, severity: 'medium', method: 'GET', url: base.toString(), description: 'Known vulnerability for the detected version (from the WPScan database). Check that the version and conditions really apply.', evidence: refs.slice(0, 6) });
    }
  };
  const ver = isObj(doc['version']) ? doc['version'] : undefined;
  if (ver) {
    leads.push({ tool: 'wpscan', kind: 'service', ruleId: 'wordpress-version', title: `WordPress ${str(ver['number'], 40) ?? '?'} (${str(ver['status'], 40) ?? 'status unknown'})`, severity: str(ver['status'], 40) === 'insecure' ? 'medium' : 'info', target: { url: base.toString() }, location: base.toString(), evidence: [] });
    vulns(`WordPress ${str(ver['number'], 40) ?? ''}`.trim(), ver['vulnerabilities']);
  }
  for (const [name, p] of Object.entries(isObj(doc['plugins']) ? doc['plugins'] : {}).slice(0, 500)) {
    if (!isObj(p)) continue;
    const v = isObj(p['version']) ? str(p['version']['number'], 40) : undefined;
    leads.push({ tool: 'wpscan', kind: 'code', ruleId: 'plugin', title: `Plugin ${name}${v ? ` ${v}` : ''}`, severity: p['outdated'] === true ? 'low' : 'info', target: { url: base.toString() }, location: `${base.origin}/wp-content/plugins/${name.slice(0, 80)}/`, evidence: p['outdated'] === true ? ['outdated'] : [] });
    vulns(`plugin ${name}`, p['vulnerabilities']);
  }
  for (const f of (Array.isArray(doc['interesting_findings']) ? doc['interesting_findings'] : []).slice(0, 200)) {
    if (!isObj(f)) continue;
    const url = httpUrl(f['url']) ?? base;
    leads.push({ tool: 'wpscan', kind: 'route', ruleId: `interesting:${str(f['type'], 40) ?? 'other'}`, title: str(f['to_s'], 300) ?? 'Interesting finding', severity: 'info', target: { url: url.toString() }, location: url.toString(), evidence: [] });
  }
  return { tool: 'wpscan', entries: [bare('GET', base, 200, when(doc['start_time'] ? new Date(Number(doc['start_time']) * 1000).toISOString() : undefined))], findings, leads };
}

/* ---------- Amass (text: "name (FQDN) --> record --> value") ---------- */

export const looksLikeAmass = (text: string) => /^\S+ \(FQDN\) --> /m.test(text.slice(0, 4000));

export function parseAmass(text: string): ToolResults {
  const hosts = new Set<string>();
  for (const line of text.split(/\r?\n/).slice(0, MAX_LINES)) {
    for (const m of line.matchAll(/(\S+) \(FQDN\)/g)) {
      const h = hostOnly(m[1]);
      if (h) hosts.add(h);
    }
  }
  const leads = [...hosts].map((host): ToolLead => ({ tool: 'amass', kind: 'host', ruleId: 'subdomain', title: `Subdomain ${host}`, severity: 'info', target: { host }, location: host, evidence: [] }));
  return { tool: 'amass', entries: [], findings: [], leads };
}

/* ---------- wafw00f (-o result.json) ---------- */

export const looksLikeWafw00f = (text: string) => {
  const t = text.trimStart();
  if (!t.startsWith('[')) return false;
  const o = firstJson(t);
  return Boolean(o && 'url' in o && 'detected' in o && 'firewall' in o);
};

export function parseWafw00f(text: string): ToolResults {
  const leads: ToolLead[] = [];
  for (const r of parseArray(text)) {
    if (!isObj(r)) continue;
    const url = httpUrl(r['url']);
    if (!url) continue;
    const detected = r['detected'] === true;
    leads.push({
      tool: 'wafw00f',
      kind: 'service',
      ruleId: detected ? 'waf' : 'no-waf',
      title: detected ? `${str(r['firewall'], 80) ?? 'A firewall'} in front of ${url.host}` : `No firewall detected in front of ${url.host}`,
      severity: 'info',
      target: { url: url.toString() },
      location: url.toString(),
      evidence: [str(r['manufacturer'], 80) ?? ''].filter(Boolean),
    });
  }
  return { tool: 'wafw00f', entries: [], findings: [], leads };
}

/* ---------- retire.js (--outputformat json) ---------- */

export const looksLikeRetire = (text: string) => {
  const o = firstJson(text);
  return Boolean(o && Array.isArray(o['data']) && ('version' in o || 'start' in o) && (o['data'] as unknown[]).some((d) => isObj(d) && 'results' in d));
};

export function parseRetire(text: string): ToolResults {
  const doc = JSON.parse(text) as Obj;
  const leads: ToolLead[] = [];
  for (const d of (doc['data'] as unknown[]).slice(0, 5000)) {
    if (!isObj(d)) continue;
    const file = str(d['file'], 500) ?? '(unknown file)';
    const url = httpUrl(d['file']);
    for (const r of (Array.isArray(d['results']) ? d['results'] : []).slice(0, 100)) {
      if (!isObj(r)) continue;
      const component = str(r['component'], 80) ?? 'library';
      const version = str(r['version'], 40) ?? '?';
      const vulns = (Array.isArray(r['vulnerabilities']) ? r['vulnerabilities'] : []).filter(isObj);
      if (vulns.length === 0) continue;
      const order: Severity[] = ['info', 'low', 'medium', 'high', 'critical'];
      const worst = vulns.map((v) => sevOf(v['severity'], 'medium')).sort((a, b) => order.indexOf(b) - order.indexOf(a))[0]!;
      const ids = vulns.flatMap((v) => (isObj(v['identifiers']) ? [...(Array.isArray(v['identifiers']['CVE']) ? v['identifiers']['CVE'] : []), v['identifiers']['summary']] : [])).filter((x): x is string => typeof x === 'string');
      leads.push({
        tool: 'retire',
        kind: 'code',
        ruleId: `vulnerable-library:${component}`,
        title: `${component} ${version} has ${vulns.length} known issue${vulns.length === 1 ? '' : 's'}`,
        severity: worst,
        target: url ? { url: url.toString() } : null,
        location: file,
        detail: 'A library version with published vulnerabilities. Check whether the vulnerable function is reachable before reporting.',
        evidence: ids.slice(0, 8).map((x) => x.slice(0, 200)),
      });
    }
  }
  return { tool: 'retire', entries: [], findings: [], leads };
}

/* ---------- masscan (-oJ) ---------- */

export const looksLikeMasscan = (text: string) => {
  const t = text.trimStart();
  return t.startsWith('[') && /"ip"\s*:/.test(t.slice(0, 400)) && /"ports"\s*:\s*\[/.test(t.slice(0, 600));
};

export function parseMasscan(text: string): ToolResults {
  // Older masscan versions leave a trailing comma before the closing bracket.
  const rows = JSON.parse(text.trim().replace(/,\s*\]\s*$/, ']')) as unknown[];
  const leads: ToolLead[] = [];
  const seen = new Set<string>();
  for (const r of rows.slice(0, MAX_LINES)) {
    if (!isObj(r)) continue;
    const host = hostOnly(r['ip']);
    if (!host) continue;
    for (const p of Array.isArray(r['ports']) ? r['ports'] : []) {
      if (!isObj(p) || (p['status'] !== undefined && p['status'] !== 'open')) continue;
      const port = num(p['port']);
      if (!port || seen.has(`${host}:${port}`)) continue;
      seen.add(`${host}:${port}`);
      leads.push({ tool: 'masscan', kind: 'service', ruleId: 'open-port', title: `Open port ${port} on ${host}`, severity: 'info', target: { host, port }, location: `${host}:${port}`, evidence: [str(p['proto'], 10) ?? 'tcp'] });
    }
  }
  return { tool: 'masscan', entries: [], findings: [], leads };
}

/* ---------- sslyze (--json_out) ---------- */

export const looksLikeSslyze = (text: string) => {
  const o = firstJson(text);
  return Boolean(o && Array.isArray(o['server_scan_results']) && ('sslyze_version' in o || 'sslyze_url' in o));
};

const accepted = (cmd: unknown) => isObj(cmd) && isObj(cmd['result']) && Array.isArray(cmd['result']['accepted_cipher_suites']) && (cmd['result']['accepted_cipher_suites'] as unknown[]).length > 0;

export function parseSslyze(text: string): ToolResults {
  const doc = JSON.parse(text) as Obj;
  const leads: ToolLead[] = [];
  for (const s of (doc['server_scan_results'] as unknown[]).slice(0, 2000)) {
    if (!isObj(s) || !isObj(s['server_location'])) continue;
    const host = hostOnly(s['server_location']['hostname']);
    if (!host) continue;
    const port = num(s['server_location']['port']) ?? 443;
    const res = isObj(s['scan_result']) ? s['scan_result'] : {};
    const add = (ruleId: string, title: string, severity: Severity) => leads.push({ tool: 'sslyze', kind: 'tls', ruleId, title: `${title} on ${host}:${port}`, severity, target: { host, port }, location: `${host}:${port}`, evidence: [] });
    if (accepted(res['ssl_2_0_cipher_suites']) || accepted(res['ssl_3_0_cipher_suites'])) add('ssl-enabled', 'SSL 2.0 or 3.0 accepted', 'high');
    if (accepted(res['tls_1_0_cipher_suites']) || accepted(res['tls_1_1_cipher_suites'])) add('old-tls', 'TLS 1.0 or 1.1 accepted', 'medium');
    if (!accepted(res['tls_1_3_cipher_suites']) && isObj(res['tls_1_3_cipher_suites'])) add('no-tls13', 'TLS 1.3 not offered', 'info');
    const hb = isObj(res['heartbleed']) && isObj(res['heartbleed']['result']) ? res['heartbleed']['result'] : undefined;
    if (hb?.['is_vulnerable_to_heartbleed'] === true) add('heartbleed', 'Heartbleed', 'critical');
    const robot = isObj(res['robot']) && isObj(res['robot']['result']) ? String(res['robot']['result']['robot_result'] ?? '') : '';
    if (/VULNERABLE/.test(robot) && !/NOT_VULNERABLE/.test(robot)) add('robot', 'ROBOT (RSA padding oracle)', 'high');
    // The certificate (sslyze 5 and 6: certificate_info.result.certificate_deployments[]).
    const cert = isObj(res['certificate_info']) && isObj(res['certificate_info']['result']) ? res['certificate_info']['result'] : undefined;
    for (const dep of (cert && Array.isArray(cert['certificate_deployments']) ? cert['certificate_deployments'] : []).slice(0, 5)) {
      if (!isObj(dep)) continue;
      const paths = Array.isArray(dep['path_validation_results']) ? dep['path_validation_results'].filter(isObj) : [];
      if (paths.length && paths.every((v) => v['was_validation_successful'] === false)) {
        const why = str(paths[0]!['validation_error'], 200);
        leads.push({ tool: 'sslyze', kind: 'tls', ruleId: 'cert-untrusted', title: `Certificate not trusted on ${host}:${port}`, severity: 'medium', target: { host, port }, location: `${host}:${port}`, evidence: [`${paths.length} trust stores refused it`, ...(why ? [why] : [])] });
      }
      const leaf = Array.isArray(dep['received_certificate_chain']) && isObj(dep['received_certificate_chain'][0]) ? dep['received_certificate_chain'][0] : undefined;
      const after = leaf ? Date.parse(String(leaf['not_valid_after'] ?? '')) : NaN;
      if (Number.isFinite(after) && after < Date.now()) leads.push({ tool: 'sslyze', kind: 'tls', ruleId: 'cert-expired', title: `Certificate expired on ${host}:${port}`, severity: 'high', target: { host, port }, location: `${host}:${port}`, evidence: [`not valid after ${String(leaf!['not_valid_after'])}`] });
      if (dep['verified_chain_has_sha1_signature'] === true) add('cert-sha1', 'Certificate chain signed with SHA-1', 'medium');
    }
  }
  return { tool: 'sslyze', entries: [], findings: [], leads };
}

/* ---------- gowitness (--write-jsonl) ---------- */

export const looksLikeGowitness = (text: string) => {
  const o = firstJson(text);
  return Boolean(o && 'final_url' in o && 'response_code' in o && ('filename' in o || 'screenshot' in o || 'title' in o));
};

export function parseGowitness(text: string): ToolResults {
  const entries: HarEntry[] = [];
  const leads: ToolLead[] = [];
  for (const r of records(text)) {
    const url = httpUrl(r['final_url']) ?? httpUrl(r['url']);
    if (!url) continue;
    entries.push(bare('GET', url, num(r['response_code']) ?? 0, when(r['probed_at']), []));
    const tech = Array.isArray(r['technologies']) ? r['technologies'].map((t) => (isObj(t) ? str(t['value'], 60) : str(t, 60))).filter((x): x is string => Boolean(x)) : [];
    leads.push({ tool: 'gowitness', kind: 'route', ruleId: 'screenshot', title: `${str(r['title'], 120) ?? url.host} (screenshot)`, severity: 'info', target: { url: url.toString() }, location: url.toString(), ...(str(r['filename'], 300) ? { detail: `Screenshot: ${str(r['filename'], 300)}` } : {}), evidence: tech.slice(0, 10) });
  }
  return { tool: 'gowitness', entries, findings: [], leads };
}

/* ---------- npm audit (--json) ---------- */

export const looksLikeNpmAudit = (text: string) => {
  const o = firstJson(text);
  return Boolean(o && 'auditReportVersion' in o && isObj(o['vulnerabilities']));
};

export function parseNpmAudit(text: string): ToolResults {
  const doc = JSON.parse(text) as Obj;
  const leads: ToolLead[] = [];
  for (const [name, v] of Object.entries(doc['vulnerabilities'] as Obj).slice(0, 5000)) {
    if (!isObj(v)) continue;
    const via = (Array.isArray(v['via']) ? v['via'] : []).filter(isObj).map((x) => str(x['title'], 200)).filter((x): x is string => Boolean(x));
    leads.push({ tool: 'npm-audit', kind: 'code', ruleId: `dependency:${name}`, title: `${name} ${str(v['range'], 60) ?? ''}`.trim() + (via[0] ? `: ${via[0]}` : ''), severity: sevOf(v['severity'] === 'moderate' ? 'medium' : v['severity'], 'medium'), target: null, location: `package ${name}`, detail: v['fixAvailable'] ? 'A fix is available (npm audit fix, or a major upgrade).' : 'No fix available yet.', evidence: via.slice(0, 5) });
  }
  return { tool: 'npm-audit', entries: [], findings: [], leads };
}

/* ---------- osv-scanner (--format json) ---------- */

export const looksLikeOsv = (text: string) => {
  const o = firstJson(text);
  return Boolean(o && Array.isArray(o['results']) && (o['results'] as unknown[]).some((x) => isObj(x) && 'packages' in x && 'source' in x));
};

const cvssLevel = (n: number): Severity => (n >= 9 ? 'critical' : n >= 7 ? 'high' : n >= 4 ? 'medium' : n > 0 ? 'low' : 'info');

export function parseOsv(text: string): ToolResults {
  const doc = JSON.parse(text) as Obj;
  const leads: ToolLead[] = [];
  for (const res of (doc['results'] as unknown[]).slice(0, 1000)) {
    if (!isObj(res)) continue;
    const file = isObj(res['source']) ? (str(res['source']['path'], 300) ?? 'lockfile') : 'lockfile';
    for (const p of (Array.isArray(res['packages']) ? res['packages'] : []).slice(0, 5000)) {
      if (!isObj(p) || !isObj(p['package'])) continue;
      const vulns = (Array.isArray(p['vulnerabilities']) ? p['vulnerabilities'] : []).filter(isObj);
      if (vulns.length === 0) continue;
      const max = Math.max(0, ...(Array.isArray(p['groups']) ? p['groups'] : []).filter(isObj).map((g) => Number(g['max_severity']) || 0));
      const name = str(p['package']['name'], 120) ?? 'package';
      leads.push({ tool: 'osv-scanner', kind: 'code', ruleId: `dependency:${name}`, title: `${name} ${str(p['package']['version'], 40) ?? ''} has ${vulns.length} known issue${vulns.length === 1 ? '' : 's'}`, severity: max ? cvssLevel(max) : 'medium', target: null, location: `${file} · ${str(p['package']['ecosystem'], 30) ?? ''}`.trim(), evidence: vulns.slice(0, 6).map((v) => `${str(v['id'], 40) ?? ''} ${str(v['summary'], 150) ?? ''}`.trim()) });
    }
  }
  return { tool: 'osv-scanner', entries: [], findings: [], leads };
}

/* ---------- Trivy (trivy fs|image|repo --format json) ---------- */

export const looksLikeTrivy = (text: string) => {
  const o = firstJson(text);
  return Boolean(o && 'SchemaVersion' in o && 'ArtifactName' in o && (Array.isArray(o['Results']) || !('Results' in o)));
};

const trivySev = (v: unknown): Severity => {
  const s = String(v ?? '').toLowerCase();
  return s === 'critical' || s === 'high' || s === 'medium' || s === 'low' ? s : 'info';
};

/** Vulnerable packages, misconfigurations and secrets (secret values are never kept). */
export function parseTrivy(text: string): ToolResults {
  const doc = JSON.parse(text) as Obj;
  const leads: ToolLead[] = [];
  for (const res of (Array.isArray(doc['Results']) ? doc['Results'] : []).filter(isObj).slice(0, 2000)) {
    const target = str(res['Target'], 300) ?? str(doc['ArtifactName'], 300) ?? 'artifact';
    for (const v of (Array.isArray(res['Vulnerabilities']) ? res['Vulnerabilities'] : []).filter(isObj).slice(0, 5000)) {
      const pkg = str(v['PkgName'], 120) ?? 'package';
      const id = str(v['VulnerabilityID'], 60) ?? 'vulnerability';
      leads.push({ tool: 'trivy', kind: 'code', ruleId: `dependency:${pkg}:${id}`, title: `${pkg} ${str(v['InstalledVersion'], 40) ?? ''}: ${id}${v['Title'] ? ` ${str(v['Title'], 160)}` : ''}`.replace(/\s+/g, ' ').trim(), severity: trivySev(v['Severity']), target: null, location: target, detail: v['FixedVersion'] ? `Fixed in ${str(v['FixedVersion'], 80)}.` : 'No fixed version yet.', evidence: [str(v['PrimaryURL'], 300)].filter((x): x is string => Boolean(x)) });
    }
    for (const m of (Array.isArray(res['Misconfigurations']) ? res['Misconfigurations'] : []).filter(isObj).slice(0, 5000)) {
      if (m['Status'] === 'PASS') continue;
      leads.push({ tool: 'trivy', kind: 'code', ruleId: `config:${str(m['ID'], 60) ?? 'misconfig'}`, title: str(m['Title'], 200) ?? 'Misconfiguration', severity: trivySev(m['Severity']), target: null, location: target, ...(m['Resolution'] ? { detail: str(m['Resolution'], 400)! } : {}), evidence: [str(m['Message'], 300)].filter((x): x is string => Boolean(x)) });
    }
    for (const sct of (Array.isArray(res['Secrets']) ? res['Secrets'] : []).filter(isObj).slice(0, 2000)) {
      leads.push({ tool: 'trivy', kind: 'secret', ruleId: `secret:${str(sct['RuleID'], 60) ?? 'secret'}`, title: str(sct['Title'], 200) ?? 'Secret in code', severity: trivySev(sct['Severity']), target: null, location: `${target}${sct['StartLine'] ? `:${num(sct['StartLine'])}` : ''}`, evidence: [] });
    }
  }
  return { tool: 'trivy', entries: [], findings: [], leads };
}

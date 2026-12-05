import type { HarEntry } from '../har/schema.ts';
import type { DeclaredEndpoint } from './declared.ts';
import { UnsafeXmlError } from './burp.ts';
import { MAX_LINES, bare, firstJson, httpUrl, isObj, num, type Obj, records, str, when } from './tool-helpers.ts';
import type { Severity, ToolFinding, ToolLead, ToolResults } from './tools.ts';
import { declaresEntities, elements } from './xml-text.ts';

/**
 * More readers: code scanners (SARIF), recon (subfinder, dnsx, nmap, archived
 * URL lists), parameter discovery (Arjun, x8), targeted checks (dalfox, Nikto,
 * testssl.sh), secret scanners (trufflehog, gitleaks), GraphQL schemas and
 * Kiterunner. Same rules as the first readers: the file is untrusted input,
 * nothing here runs a tool or sends a request, and command lines and raw
 * secret values are never kept (secrets leave this module only in the
 * transient `secret` field, which the importer replaces with a fingerprint).
 */

const MAX_LEADS = 20_000;
const cap = <T>(list: T[]) => list.slice(0, MAX_LEADS);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const strs = (v: unknown, n = 20, max = 200): string[] => arr(v).filter((x): x is string => typeof x === 'string').slice(0, n).map((x) => x.slice(0, max));

/** JSON array, JSON lines, or a single object, as a list of objects. */
function anyRecords(text: string): Obj[] {
  const t = text.trim();
  if (t.startsWith('{') && !t.includes('\n{')) {
    const v = JSON.parse(t) as unknown;
    return isObj(v) ? [v] : [];
  }
  return records(t);
}

// The first object with content: firstJson skips the [{}] a tool writes when it found nothing,
// and reads several arrays appended to one file (dalfox).
const firstOf = (text: string): Obj | undefined => {
  const o = firstJson(text);
  return o && Object.keys(o).length === 0 ? undefined : o;
};

const hostOnly = (v: unknown): string | undefined => {
  const s = str(v, 300)?.trim().toLowerCase().replace(/\.$/, '');
  return s && /^[a-z0-9*_.-]+(:\d{1,5})?$/.test(s) ? s : undefined;
};

/* ---------- SARIF (Semgrep, CodeQL, Trivy, gitleaks, Bandit, ...) ---------- */

export const looksLikeSarif = (text: string) => {
  const o = firstJson(text);
  return Boolean(o && Array.isArray(o['runs']) && (String(o['$schema'] ?? '').includes('sarif') || o['version'] === '2.1.0'));
};

const SARIF_LEVEL: Record<string, Severity> = { error: 'high', warning: 'medium', note: 'low', none: 'info' };

function sarifSeverity(level: unknown, rule: Obj | undefined): Severity {
  const props = isObj(rule?.['properties']) ? (rule['properties'] as Obj) : {};
  const score = Number(props['security-severity']);
  if (Number.isFinite(score) && score > 0) return score >= 9 ? 'critical' : score >= 7 ? 'high' : score >= 4 ? 'medium' : 'low';
  const cfg = isObj(rule?.['defaultConfiguration']) ? (rule['defaultConfiguration'] as Obj) : {};
  return SARIF_LEVEL[String(level ?? cfg['level'] ?? 'warning')] ?? 'medium';
}

/** A file path as the tool wrote it, made readable: no file://, no leading ../ (a container mount), no doubled first folder. */
export function sarifPath(uri: string): string {
  let p = uri.replace(/^file:\/\//, '');
  try {
    p = decodeURIComponent(p);
  } catch {
    /* keep it as written */
  }
  p = p.replace(/^(\.\.?\/)+/, '');
  const parts = p.split('/');
  if (parts.length > 2 && parts[0] && parts[0] === parts[1]) parts.shift();
  return parts.join('/');
}

export function parseSarif(text: string): ToolResults {
  const doc = JSON.parse(text) as unknown;
  if (!isObj(doc) || !Array.isArray(doc['runs'])) throw new Error('expected a SARIF file with "runs"');
  const leads: ToolLead[] = [];
  for (const run of arr(doc['runs']).slice(0, 50)) {
    if (!isObj(run)) continue;
    const driver = isObj(run['tool']) && isObj((run['tool'] as Obj)['driver']) ? ((run['tool'] as Obj)['driver'] as Obj) : {};
    const source = str(driver['name'], 80) ?? 'SARIF';
    const rules = new Map<string, Obj>();
    for (const r of arr(driver['rules'])) if (isObj(r) && typeof r['id'] === 'string') rules.set(r['id'], r);
    // Some tools (Checkov) mark every result "error" and grade nothing: that says nothing about severity.
    const results = arr(run['results']).filter(isObj);
    const scored = [...rules.values()].some((r) => isObj(r['properties']) && Number((r['properties'] as Obj)['security-severity']) > 0);
    const ungraded = !scored && results.length > 1 && results.every((r) => (r['level'] ?? 'warning') === 'error');
    for (const res of results) {
      if (!isObj(res) || leads.length >= MAX_LEADS) continue;
      const ruleId = str(res['ruleId'], 200) ?? 'rule';
      const rule = rules.get(ruleId);
      const message = isObj(res['message']) ? str((res['message'] as Obj)['text'], 1000) : undefined;
      const short = isObj(rule?.['shortDescription']) ? str((rule['shortDescription'] as Obj)['text'], 200) : undefined;
      const loc = arr(res['locations'])[0];
      const phys = isObj(loc) && isObj(loc['physicalLocation']) ? (loc['physicalLocation'] as Obj) : {};
      const rawFile = isObj(phys['artifactLocation']) ? str((phys['artifactLocation'] as Obj)['uri'], 500) : undefined;
      const file = rawFile ? sarifPath(rawFile) : undefined;
      const line = isObj(phys['region']) ? num((phys['region'] as Obj)['startLine']) : undefined;
      const tags = isObj(rule?.['properties']) ? strs((rule['properties'] as Obj)['tags'], 10, 80) : [];
      leads.push({
        tool: 'sarif',
        kind: 'code',
        source,
        ruleId,
        title: (short ?? message ?? ruleId).slice(0, 200),
        severity: ungraded ? 'medium' : sarifSeverity(res['level'], rule),
        target: null,
        location: file ? `${file}${line ? `:${line}` : ''}` : '(no location)',
        ...(message && { detail: message }),
        evidence: [`reported by ${source}`, ...(ungraded ? [`${source} gives no severity: shown as medium`] : []), ...tags.filter((t) => /cwe|owasp|security/i.test(t)).slice(0, 5)],
      });
    }
  }
  return { tool: 'sarif', entries: [], findings: [], leads };
}

/* ---------- subfinder and dnsx: candidate hosts ---------- */

export const looksLikeSubfinder = (text: string) => {
  const o = firstJson(text);
  return Boolean(o && typeof o['host'] === 'string' && 'source' in o && 'input' in o && !('url' in o));
};

export function parseSubfinder(text: string): ToolResults {
  const byHost = new Map<string, Set<string>>();
  for (const r of records(text)) {
    const host = hostOnly(r['host']);
    if (!host) continue;
    const set = byHost.get(host) ?? new Set<string>();
    const src = str(r['source'], 50);
    if (src) set.add(src);
    byHost.set(host, set);
  }
  const leads = [...byHost].map(([host, sources]): ToolLead => ({
    tool: 'subfinder',
    kind: 'host',
    ruleId: 'subdomain',
    title: `Subdomain ${host}`,
    severity: 'info',
    target: { host },
    location: host,
    evidence: sources.size ? [`sources: ${[...sources].slice(0, 10).join(', ')}`] : [],
  }));
  return { tool: 'subfinder', entries: [], findings: [], leads: cap(leads) };
}

export const looksLikeDnsx = (text: string) => {
  const o = firstJson(text);
  return Boolean(o && typeof o['host'] === 'string' && ('resolver' in o || 'a' in o || 'cname' in o) && !('url' in o) && !('source' in o));
};

export function parseDnsx(text: string): ToolResults {
  const leads: ToolLead[] = [];
  for (const r of records(text)) {
    const host = hostOnly(r['host']);
    if (!host) continue;
    const a = strs(r['a'], 10, 60);
    const aaaa = strs(r['aaaa'], 10, 80);
    const cname = strs(r['cname'], 5, 300);
    const status = str(r['status_code'], 20) ?? 'NOERROR';
    const dangling = cname.length > 0 && a.length === 0 && aaaa.length === 0 && status !== 'NOERROR';
    leads.push({
      tool: 'dnsx',
      kind: 'host',
      ruleId: dangling ? 'dangling-cname' : 'resolved-host',
      title: dangling ? `${host} points at ${cname[0]} which does not resolve` : `Host ${host}`,
      severity: dangling ? 'medium' : 'info',
      target: { host },
      location: host,
      ...(dangling && { detail: 'A CNAME to a name that does not resolve can be a subdomain takeover candidate. Check whether the target service lets anyone claim that name; do not claim it without permission.' }),
      evidence: [`status: ${status}`, ...a.map((x) => `A ${x}`), ...aaaa.map((x) => `AAAA ${x}`), ...cname.map((x) => `CNAME ${x}`)],
    });
  }
  return { tool: 'dnsx', entries: [], findings: [], leads: cap(leads) };
}

/* ---------- Archived and crawled URL lists (gau, waybackurls, hakrawler, ...) ---------- */

const URL_LINE = /^https?:\/\/\S+$/i;

export function looksLikeUrlList(text: string): boolean {
  const t = text.trimStart();
  if (t.startsWith('{')) {
    const o = firstJson(t);
    return Boolean(o && typeof o['url'] === 'string' && Object.keys(o).length <= 3 && !('status_code' in o) && !('status' in o));
  }
  const lines = t.split(/\r?\n/, 50).filter((l) => l.trim());
  return lines.length > 0 && lines.every((l) => URL_LINE.test(l.trim()));
}

/**
 * URLs a tool says exist (archives, crawlers): declared surface, not traffic,
 * because nobody saw a response. Query values are dropped, names are kept in
 * the summary. One declared endpoint per method-less path.
 */
export function parseUrlList(text: string): DeclaredEndpoint[] {
  const out = new Map<string, DeclaredEndpoint>();
  for (const [i, raw] of text.split(/\r?\n/).entries()) {
    if (i >= MAX_LINES) break;
    let line = raw.trim();
    if (!line) continue;
    if (line.startsWith('{')) {
      try {
        const o = JSON.parse(line) as unknown;
        line = isObj(o) && typeof o['url'] === 'string' ? o['url'] : '';
      } catch {
        continue;
      }
    }
    const u = httpUrl(line);
    if (!u) continue;
    const params = [...new Set([...u.searchParams.keys()])].slice(0, 20);
    const key = `${u.host} ${u.pathname}`;
    const prev = out.get(key);
    const summary = params.length ? `parameters: ${[...new Set([...(prev?.summary?.slice(12).split(', ') ?? []), ...params])].slice(0, 20).join(', ')}` : prev?.summary;
    out.set(key, { method: 'GET', host: u.host, pathTemplate: u.pathname || '/', source: 'archive', ...(summary && { summary: summary.slice(0, 200) }) });
  }
  return [...out.values()];
}

/* ---------- Arjun and x8: hidden parameters ---------- */

export const looksLikeArjun = (text: string) => {
  const o = firstJson(text);
  if (!o) return false;
  const [k, v] = Object.entries(o)[0] ?? [];
  return Boolean(k && /^https?:\/\//.test(k) && isObj(v) && Array.isArray(v['params']));
};

export function parseArjun(text: string): ToolResults {
  const doc = JSON.parse(text) as unknown;
  if (!isObj(doc)) throw new Error('expected an Arjun JSON report');
  const leads: ToolLead[] = [];
  for (const [rawUrl, v] of Object.entries(doc).slice(0, MAX_LEADS)) {
    const u = httpUrl(rawUrl);
    if (!u || !isObj(v)) continue;
    const params = strs(v['params'], 50, 100);
    if (!params.length) continue;
    const method = str(v['method'], 16)?.toUpperCase() ?? 'GET';
    leads.push(paramLead('arjun', method, u, params));
  }
  return { tool: 'arjun', entries: [], findings: [], leads };
}

function paramLead(tool: 'arjun' | 'x8', method: string, u: URL, params: string[]): ToolLead {
  const url = `${u.origin}${u.pathname}`;
  return {
    tool,
    kind: 'parameter',
    ruleId: 'hidden-parameters',
    title: `Hidden parameters on ${method} ${u.pathname}: ${params.slice(0, 6).join(', ')}${params.length > 6 ? '…' : ''}`,
    severity: params.some((p) => /debug|admin|test|role|is_?admin|internal|redirect|url|callback|file|path/i.test(p)) ? 'low' : 'info',
    target: { url },
    location: `${method} ${url}`,
    detail: 'Parameters the application reacts to but the normal traffic does not use. Try each one by hand on an in-scope request.',
    evidence: params.map((p) => `parameter: ${p}`),
  };
}

export const looksLikeX8 = (text: string) => {
  const o = firstOf(text);
  return Boolean(o && 'found_params' in o && 'url' in o);
};

export function parseX8(text: string): ToolResults {
  const leads: ToolLead[] = [];
  for (const r of anyRecords(text)) {
    const u = httpUrl(r['url']);
    if (!u) continue;
    const params = arr(r['found_params'])
      .map((p) => (isObj(p) ? str(p['name'], 100) : str(p, 100)))
      .filter((p): p is string => Boolean(p));
    if (!params.length) continue;
    leads.push(paramLead('x8', str(r['method'], 16)?.toUpperCase() ?? 'GET', u, params));
  }
  return { tool: 'x8', entries: [], findings: [], leads: cap(leads) };
}

/* ---------- dalfox (XSS) ---------- */

export const looksLikeDalfox = (text: string) => {
  const o = firstOf(text);
  return Boolean(o && ('poc_type' in o || ('inject_type' in o && 'payload' in o)));
};

const DALFOX_TYPE: Record<string, { title: string; severity: Severity }> = {
  V: { title: 'Reflected XSS confirmed in a browser check', severity: 'high' },
  G: { title: 'Possible XSS (payload reflected)', severity: 'medium' },
  R: { title: 'Parameter reflected without encoding', severity: 'low' },
};

export function parseDalfox(text: string): ToolResults {
  const entries: HarEntry[] = [];
  const findings: ToolFinding[] = [];
  for (const r of anyRecords(text)) {
    const u = httpUrl(r['data']) ?? httpUrl(r['url']);
    if (!u) continue;
    const method = str(r['method'], 16)?.toUpperCase() ?? 'GET';
    const clean = new URL(`${u.origin}${u.pathname}`);
    const t = DALFOX_TYPE[String(r['type'] ?? 'G')] ?? DALFOX_TYPE['G']!;
    entries.push(bare(method, clean, 0, when(r['timestamp'])));
    findings.push({
      tool: 'dalfox',
      ruleId: `xss-${String(r['type'] ?? 'G').toLowerCase()}`,
      title: t.title,
      severity: t.severity,
      method,
      url: clean.toString(),
      description: str(r['message_str'], 500) ?? 'dalfox reported a cross-site scripting candidate.',
      evidence: [
        ...(str(r['param'], 100) ? [`parameter: ${str(r['param'], 100)}`] : []),
        ...(str(r['inject_type'], 50) ? [`context: ${str(r['inject_type'], 50)}`] : []),
        ...(str(r['cwe'], 20) ? [str(r['cwe'], 20)!] : []),
      ],
    });
  }
  return { tool: 'dalfox', entries, findings };
}

/* ---------- Nikto ---------- */

export const looksLikeNikto = (text: string) => {
  const o = firstOf(text);
  return Boolean(o && Array.isArray(o['vulnerabilities']) && ('host' in o || 'ip' in o));
};

export function parseNikto(text: string): ToolResults {
  const entries: HarEntry[] = [];
  const findings: ToolFinding[] = [];
  for (const site of anyRecords(text)) {
    const host = hostOnly(site['host']) ?? hostOnly(site['ip']);
    if (!host) continue;
    const port = Number(site['port'] ?? 80) || 80;
    const tls = site['ssl'] === true || String(site['ssl']) === '1' || port === 443;
    const base = `${tls ? 'https' : 'http'}://${host}${(tls && port === 443) || (!tls && port === 80) ? '' : `:${port}`}`;
    for (const v of arr(site['vulnerabilities']).slice(0, 2000)) {
      if (!isObj(v)) continue;
      const path = str(v['url'], 2000) ?? '/';
      const u = httpUrl(`${base}${path.startsWith('/') ? path : `/${path}`}`);
      if (!u) continue;
      const method = str(v['method'], 16)?.toUpperCase() ?? 'GET';
      entries.push(bare(method, u, 0, when(undefined)));
      const msg = str(v['msg'], 500) ?? 'Nikto check matched';
      findings.push({
        tool: 'nikto',
        ruleId: str(String(v['id'] ?? ''), 20) ?? 'nikto',
        title: msg.slice(0, 200),
        severity: 'low',
        method,
        url: u.toString(),
        description: msg,
        evidence: [...(str(v['references'], 300) ? [`references: ${str(v['references'], 300)}`] : [])],
      });
    }
  }
  return { tool: 'nikto', entries, findings };
}

/* ---------- testssl.sh ---------- */

export const looksLikeTestssl = (text: string) => {
  const o = firstOf(text);
  if (o && Array.isArray(o['scanResult'])) return true;
  return Boolean(o && 'id' in o && 'finding' in o && 'severity' in o && ('ip' in o || 'port' in o));
};

const TESTSSL_SEV: Record<string, Severity> = { LOW: 'low', MEDIUM: 'medium', HIGH: 'high', CRITICAL: 'critical' };

export function parseTestssl(text: string): ToolResults {
  let rows: Obj[] = anyRecords(text);
  const first = rows[0];
  if (rows.length === 1 && first && Array.isArray(first['scanResult'])) {
    // --jsonfile-pretty: sections of rows per target
    rows = [];
    for (const target of arr(first['scanResult'])) {
      if (!isObj(target)) continue;
      for (const section of Object.values(target)) {
        for (const row of arr(section)) if (isObj(row)) rows.push({ ip: target['targetHost'] ?? target['ip'], port: target['port'], ...row });
      }
    }
  }
  const leads: ToolLead[] = [];
  for (const r of rows) {
    const sev = TESTSSL_SEV[String(r['severity'] ?? '').toUpperCase()];
    if (!sev) continue; // OK, INFO, WARN (scan problems), DEBUG
    const host = hostOnly(String(r['ip'] ?? '').split('/')[0]);
    if (!host) continue;
    const port = str(String(r['port'] ?? '443'), 6) ?? '443';
    const id = str(r['id'], 80) ?? 'tls';
    leads.push({
      tool: 'testssl',
      kind: 'tls',
      ruleId: id,
      title: `${id}: ${str(r['finding'], 160) ?? ''}`.slice(0, 200),
      severity: sev,
      target: { host, ...(Number(port) > 0 && { port: Number(port) }) },
      location: `${host}:${port}`,
      evidence: [...(str(r['cve'], 100) ? [str(r['cve'], 100)!] : []), ...(str(r['cwe'], 40) ? [str(r['cwe'], 40)!] : [])],
    });
  }
  return { tool: 'testssl', entries: [], findings: [], leads: cap(leads) };
}

/* ---------- nmap XML ---------- */

export const looksLikeNmap = (text: string) => /<nmaprun\b/i.test(text.slice(0, 3000));

const attr = (tag: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];

export function parseNmap(text: string): ToolResults {
  if (declaresEntities(text)) throw new UnsafeXmlError('XML with ENTITY declarations is refused');
  const leads: ToolLead[] = [];
  for (const hostXml of elements(text, /<host\b/g, '</host>').slice(0, 5000)) {
    const addr = attr(/<address\b[^>]*>/.exec(hostXml)?.[0] ?? '', 'addr');
    const name = attr(/<hostname\b[^>]*>/.exec(hostXml)?.[0] ?? '', 'name');
    const host = hostOnly(name) ?? hostOnly(addr);
    if (!host) continue;
    for (const portXml of elements(hostXml, /<port\b/g, '</port>')) {
      const state = attr(/<state\b[^>]*>/.exec(portXml)?.[0] ?? '', 'state');
      if (state !== 'open') continue;
      const portTag = /<port\b[^>]*>/.exec(portXml)?.[0] ?? '';
      const port = attr(portTag, 'portid') ?? '?';
      const proto = attr(portTag, 'protocol') ?? 'tcp';
      const svc = /<service\b[^>]*>/.exec(portXml)?.[0] ?? '';
      const service = attr(svc, 'name') ?? 'unknown';
      const product = [attr(svc, 'product'), attr(svc, 'version')].filter(Boolean).join(' ');
      const tls = attr(svc, 'tunnel') === 'ssl';
      const web = /http/.test(service) || tls;
      const unusual = web && !['80', '443'].includes(port);
      leads.push({
        tool: 'nmap',
        kind: 'service',
        ruleId: `${proto}/${port}`,
        title: `${port}/${proto} open: ${tls ? 'ssl/' : ''}${service}${product ? ` (${product.slice(0, 80)})` : ''}`,
        severity: unusual ? 'low' : 'info',
        target: { host, ...(Number(port) > 0 && { port: Number(port) }), ...(addr && hostOnly(addr) && hostOnly(addr) !== host && { aliases: [hostOnly(addr)!] }) },
        location: `${host}:${port}`,
        ...(unusual && { detail: 'A web service on a non-standard port is often a forgotten admin panel, staging copy or API. Capture its traffic through Caido if it is in scope.' }),
        evidence: [...(addr && addr !== host ? [`address: ${addr}`] : [])],
      });
    }
  }
  return { tool: 'nmap', entries: [], findings: [], leads: cap(leads) };
}

/* ---------- trufflehog and gitleaks: secrets ---------- */

export const looksLikeTrufflehog = (text: string) => {
  const o = firstJson(text);
  return Boolean(o && 'DetectorName' in o && 'SourceMetadata' in o);
};

/** Walks trufflehog's SourceMetadata.Data.<Source> for a file/line, link or URL. */
function truffleLocation(meta: unknown): { location: string; url?: string } {
  const data = isObj(meta) && isObj(meta['Data']) ? (meta['Data'] as Obj) : {};
  for (const [kind, v] of Object.entries(data)) {
    if (!isObj(v)) continue;
    const file = str(v['file'], 500);
    const line = num(v['line']);
    const link = str(v['link'], 500) ?? str(v['url'], 500);
    const u = httpUrl(link);
    if (file) return { location: `${file}${line ? `:${line}` : ''}`, ...(u && { url: u.toString() }) };
    if (link) return { location: link, ...(u && { url: u.toString() }) };
    return { location: kind };
  }
  return { location: '(unknown source)' };
}

export function parseTrufflehog(text: string): ToolResults {
  const leads: ToolLead[] = [];
  for (const r of records(text)) {
    const detector = str(r['DetectorName'], 80) ?? 'secret';
    const verified = r['Verified'] === true;
    const loc = truffleLocation(r['SourceMetadata']);
    const raw = str(r['RawV2'], 4000) ?? str(r['Raw'], 4000);
    leads.push({
      tool: 'trufflehog',
      kind: 'secret',
      ruleId: detector,
      title: `${detector} credential${verified ? ' (verified as live by trufflehog)' : ''}`,
      severity: verified ? 'critical' : 'medium',
      target: loc.url ? { url: loc.url } : null,
      location: loc.location,
      detail: verified
        ? 'trufflehog confirmed the credential works. Report it to the owner so it can be revoked; do not use it.'
        : 'Unverified: may be a test value, revoked or a false match.',
      evidence: [],
      ...(raw && { secret: raw }),
    });
  }
  return { tool: 'trufflehog', entries: [], findings: [], leads: cap(leads) };
}

export const looksLikeGitleaks = (text: string) => {
  const o = firstOf(text);
  return Boolean(o && 'RuleID' in o && ('Secret' in o || 'Match' in o) && 'File' in o);
};

export function parseGitleaks(text: string): ToolResults {
  const leads: ToolLead[] = [];
  for (const r of anyRecords(text)) {
    const rule = str(r['RuleID'], 80) ?? 'secret';
    const file = str(r['File'], 500) ?? '(unknown file)';
    const line = num(r['StartLine']);
    const commit = str(r['Commit'], 12);
    const raw = str(r['Secret'], 4000) ?? str(r['Match'], 4000);
    leads.push({
      tool: 'gitleaks',
      kind: 'secret',
      ruleId: rule,
      title: str(r['Description'], 200) ?? `${rule} secret`,
      severity: 'high',
      target: null,
      location: `${file}${line ? `:${line}` : ''}${commit ? ` @ ${commit}` : ''}`,
      detail: 'Check whether it is real and still valid with the owner; rotate it if so. Do not use it.',
      evidence: [],
      ...(raw && { secret: raw }),
    });
  }
  return { tool: 'gitleaks', entries: [], findings: [], leads: cap(leads) };
}

/* ---------- GraphQL introspection ---------- */

export const looksLikeGraphqlSchema = (text: string) => {
  const o = firstJson(text);
  if (!o) return false;
  const data = isObj(o['data']) ? (o['data'] as Obj) : o;
  return isObj(data['__schema']);
};

const SENSITIVE_OP = /delete|remove|admin|role|permission|grant|password|reset|token|secret|impersonat|transfer|refund|payout|export|upload|invite/i;

export function parseGraphqlSchema(text: string): ToolResults {
  const o = JSON.parse(text) as Obj;
  const schema = (isObj(o['data']) ? (o['data'] as Obj)['__schema'] : o['__schema']) as Obj;
  const roots: [string, unknown][] = [
    ['query', isObj(schema['queryType']) ? (schema['queryType'] as Obj)['name'] : undefined],
    ['mutation', isObj(schema['mutationType']) ? (schema['mutationType'] as Obj)['name'] : undefined],
    ['subscription', isObj(schema['subscriptionType']) ? (schema['subscriptionType'] as Obj)['name'] : undefined],
  ];
  const types = new Map<string, Obj>();
  for (const t of arr(schema['types'])) if (isObj(t) && typeof t['name'] === 'string') types.set(t['name'], t);
  const leads: ToolLead[] = [];
  for (const [op, typeName] of roots) {
    const type = typeof typeName === 'string' ? types.get(typeName) : undefined;
    for (const f of arr(type?.['fields']).slice(0, 2000)) {
      if (!isObj(f) || typeof f['name'] !== 'string') continue;
      const args = arr(f['args']).map((a) => (isObj(a) ? str(a['name'], 60) : undefined)).filter(Boolean) as string[];
      const sensitive = op === 'mutation' && SENSITIVE_OP.test(f['name']);
      leads.push({
        tool: 'graphql',
        kind: 'route',
        ruleId: `${op}.${f['name'].slice(0, 100)}`,
        title: `${op} ${f['name'].slice(0, 100)}(${args.slice(0, 8).join(', ')})`,
        severity: sensitive ? 'low' : 'info',
        target: null,
        location: `${op} ${f['name'].slice(0, 100)}`,
        ...(sensitive && { detail: 'Sensitive-looking mutation: check who is allowed to call it (authorization matrix).' }),
        evidence: [...(f['isDeprecated'] === true ? ['deprecated'] : [])],
      });
    }
  }
  return { tool: 'graphql', entries: [], findings: [], leads: cap(leads) };
}

/* ---------- Kiterunner ---------- */

const KR_LINE = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\d{3})\s+\[[^\]]*\]\s+(https?:\/\/\S+)/;

export const looksLikeKiterunner = (text: string) => {
  const lines = text.trimStart().split(/\r?\n/, 20).filter((l) => l.trim());
  return lines.length > 0 && lines.filter((l) => KR_LINE.test(l.trim())).length >= Math.ceil(lines.length / 2);
};

export function parseKiterunner(text: string): ToolResults {
  const entries: HarEntry[] = [];
  const at = when(undefined);
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    if (i >= MAX_LINES) break;
    const m = KR_LINE.exec(line.trim());
    if (!m) continue;
    const u = httpUrl(m[3]);
    if (u) entries.push(bare(m[1]!, u, Number(m[2]), at));
  }
  return { tool: 'kiterunner', entries, findings: [] };
}

import type { HarEntry } from '../har/schema.ts';
import { rawToHarEntry } from './raw-http.ts';

/**
 * Readers for the result files of common web tools (nuclei, httpx, ffuf,
 * katana, feroxbuster, OWASP ZAP).
 * ScopeLace never runs these tools; it reads what they wrote, as untrusted
 * input, and turns it into the same HAR entries every import uses (so scope
 * checks and redaction apply), plus tool findings for nuclei.
 *
 * Deliberately ignored: command lines and tool config (ffuf "commandline" and
 * "config", nuclei "curl-command"), which can contain tokens and headers.
 */

export type ToolId =
  | 'nuclei' | 'httpx' | 'ffuf' | 'katana' | 'feroxbuster' | 'zap'
  | 'sarif' | 'subfinder' | 'dnsx' | 'arjun' | 'x8' | 'dalfox' | 'nikto'
  | 'testssl' | 'nmap' | 'trufflehog' | 'gitleaks' | 'graphql' | 'kiterunner'
  | 'dirsearch' | 'naabu' | 'whatweb' | 'wpscan' | 'amass' | 'wafw00f' | 'retire'
  | 'masscan' | 'sslyze' | 'gowitness' | 'npm-audit' | 'osv-scanner' | 'interactsh'
  | 'burp-issues' | 'acunetix' | 'nessus' | 'trivy' | 'jmeter' | 'k6' | 'sqlmap'
  | 'checkov' | 'kics' | 'tfsec' | 'scoutsuite' | 'prowler'
  /** A reader the user defined (see custom-reader.ts). */
  | `custom:${string}`;

export type Severity = 'info' | 'low' | 'medium' | 'high' | 'critical';

/**
 * Something a tool reported that is not an HTTP exchange: a host, an open
 * service, a TLS weakness, a code finding, a leaked secret, hidden parameters,
 * a GraphQL operation. Stored as a lead to review, never as a confirmed finding.
 */
export interface ToolLead {
  tool: ToolId;
  kind: 'host' | 'service' | 'tls' | 'code' | 'secret' | 'parameter' | 'route' | 'callback' | 'cloud';
  /** The scanner inside a multi-tool format, e.g. "Semgrep" in a SARIF file. */
  source?: string;
  ruleId: string;
  title: string;
  severity: Severity;
  /**
   * What the lead is about, for scope checks. Null for source code and schemas.
   * A port (open services, TLS) is judged against the scope's ports; aliases are
   * other names of the same machine (nmap gives "localhost" and 127.0.0.1): in
   * scope when any of them is.
   */
  target: { url: string } | { host: string; port?: number; aliases?: string[] } | null;
  /** file:line, host:port or URL. */
  location: string;
  detail?: string;
  evidence: string[];
  /** A raw secret value. The importer turns it into a fingerprint and never stores it. */
  secret?: string;
}

export interface ToolFinding {
  tool: ToolId;
  /** Tool's own rule id, e.g. a nuclei template id. */
  ruleId: string;
  title: string;
  severity: Severity;
  method: string;
  url: string;
  description?: string;
  /** Short facts from the result (matcher, extracted values). Redacted later. */
  evidence: string[];
}

export interface ToolResults {
  tool: ToolId;
  entries: HarEntry[];
  findings: ToolFinding[];
  leads?: ToolLead[];
}

import { MAX_LINES, SEVERITIES, bare, firstJson, httpUrl, isObj, num, type Obj, records, str, when } from './tool-helpers.ts';

export const looksLikeNuclei = (text: string) => {
  const o = firstJson(text);
  return Boolean(o && 'template-id' in o && isObj(o['info']));
};
export const looksLikeHttpx = (text: string) => {
  const o = firstJson(text);
  return Boolean(o && 'url' in o && ('status_code' in o || 'status-code' in o) && !('template-id' in o) && o['type'] !== 'response');
};
export const looksLikeKatana = (text: string) => {
  const o = firstJson(text);
  return Boolean(o && isObj(o['request']) && 'endpoint' in (o['request'] as Obj));
};
export const looksLikeFeroxbuster = (text: string) => {
  const o = firstJson(text);
  return Boolean(o && (o['type'] === 'response' || o['type'] === 'configuration' || o['type'] === 'statistics') && ('url' in o || 'target_url' in o || 'type' in o) && !('results' in o));
};
export const looksLikeZap = (text: string) => {
  const o = firstJson(text);
  return Boolean(o && Array.isArray(o['site']) && ('@programName' in o || '@version' in o));
};
export const looksLikeFfuf = (text: string) => {
  const o = firstJson(text);
  return Boolean(o && Array.isArray(o['results']) && ('commandline' in o || 'config' in o));
};

export function parseNuclei(text: string): ToolResults {
  const entries: HarEntry[] = [];
  const findings: ToolFinding[] = [];
  for (const r of records(text)) {
    const info = isObj(r['info']) ? r['info'] : {};
    const url = httpUrl(r['matched-at']) ?? httpUrl(r['url']) ?? httpUrl(r['host']);
    if (!url) continue;
    const at = when(r['timestamp']);
    const req = str(r['request'], 1_000_000);
    let method = 'GET';
    if (req && /^[A-Z]+ \S+ HTTP\/\d/.test(req)) {
      const isTls = url.protocol === 'https:';
      const entry = rawToHarEntry({
        request: req,
        response: str(r['response'], 5_000_000) ?? null,
        isTls,
        host: url.hostname,
        port: Number(url.port || (isTls ? 443 : 80)),
        startedAt: new Date(at),
      });
      method = entry.request.method;
      entries.push(entry);
    } else {
      entries.push(bare('GET', url, 0, at));
    }
    const sev = String(info['severity'] ?? 'info').toLowerCase();
    const extracted = Array.isArray(r['extracted-results']) ? (r['extracted-results'] as unknown[]).map((x) => String(x).slice(0, 200)).slice(0, 5) : [];
    const description = str(info['description'], 1000);
    findings.push({
      tool: 'nuclei',
      ruleId: str(r['template-id'], 200) ?? 'unknown',
      title: str(info['name'], 200) ?? str(r['template-id'], 200) ?? 'nuclei match',
      severity: (SEVERITIES as readonly string[]).includes(sev) ? (sev as ToolFinding['severity']) : 'info',
      method,
      url: url.toString(),
      ...(description && { description }),
      evidence: [
        ...(str(r['matcher-name'], 200) ? [`matcher: ${str(r['matcher-name'], 200)}`] : []),
        ...extracted.map((x) => `extracted: ${x}`),
      ],
    });
  }
  return { tool: 'nuclei', entries, findings };
}

export function parseHttpx(text: string): ToolResults {
  const entries: HarEntry[] = [];
  for (const r of records(text)) {
    const url = httpUrl(r['url']);
    if (!url) continue;
    const status = num(r['status_code']) ?? num(r['status-code']) ?? 0;
    const headers = [
      ...(str(r['content_type'], 200) ? [{ name: 'Content-Type', value: str(r['content_type'], 200)! }] : []),
      ...(str(r['webserver'], 200) ? [{ name: 'Server', value: str(r['webserver'], 200)! }] : []),
      ...(str(r['location'], 2000) ? [{ name: 'Location', value: str(r['location'], 2000)! }] : []),
    ];
    const entry = bare(str(r['method'], 16)?.toUpperCase() ?? 'GET', url, status, when(r['timestamp']), headers);
    const title = str(r['title'], 300);
    const tech = Array.isArray(r['tech']) ? (r['tech'] as unknown[]).map((t) => String(t).slice(0, 80)).slice(0, 20) : [];
    if (title || tech.length) (entry as HarEntry & { _tool?: unknown })._tool = { tool: 'httpx', ...(title && { title }), ...(tech.length && { tech }) };
    entries.push(entry);
  }
  return { tool: 'httpx', entries, findings: [] };
}

export function parseFfuf(text: string): ToolResults {
  const doc = JSON.parse(text) as unknown;
  if (!isObj(doc) || !Array.isArray(doc['results'])) throw new Error('expected an ffuf JSON report with "results"');
  const config = isObj(doc['config']) ? doc['config'] : {};
  const method = str(config['method'], 16)?.toUpperCase() ?? 'GET';
  const at = when(doc['time']);
  const entries: HarEntry[] = [];
  for (const r of (doc['results'] as unknown[]).slice(0, MAX_LINES)) {
    if (!isObj(r)) continue;
    const url = httpUrl(r['url']);
    if (!url) continue;
    const headers = [
      ...(str(r['content-type'], 200) ? [{ name: 'Content-Type', value: str(r['content-type'], 200)! }] : []),
      ...(str(r['redirectlocation'], 2000) ? [{ name: 'Location', value: str(r['redirectlocation'], 2000)! }] : []),
    ];
    entries.push(bare(method, url, num(r['status']) ?? 0, at, headers));
  }
  return { tool: 'ffuf', entries, findings: [] };
}


const headerList = (h: unknown): { name: string; value: string }[] =>
  isObj(h)
    ? Object.entries(h)
        .slice(0, 100)
        .map(([name, value]) => ({ name: name.slice(0, 200), value: (Array.isArray(value) ? value.join(', ') : String(value)).slice(0, 4000) }))
    : [];

/** katana crawl results: one request/response per line; the raw exchange when katana stored it. */
export function parseKatana(text: string): ToolResults {
  const entries: HarEntry[] = [];
  for (const r of records(text)) {
    const req = isObj(r['request']) ? r['request'] : {};
    const res = isObj(r['response']) ? r['response'] : {};
    const url = httpUrl(req['endpoint']);
    if (!url) continue;
    const at = when(r['timestamp']);
    const rawReq = str(req['raw'], 1_000_000);
    if (rawReq && /^[A-Z]+ \S+ HTTP\/\d/.test(rawReq)) {
      const isTls = url.protocol === 'https:';
      entries.push(
        rawToHarEntry({
          request: rawReq,
          response: str(res['raw'], 5_000_000) ?? null,
          isTls,
          host: url.hostname,
          port: Number(url.port || (isTls ? 443 : 80)),
          startedAt: new Date(at),
        }),
      );
    } else {
      entries.push(bare(str(req['method'], 16)?.toUpperCase() ?? 'GET', url, num(res['status_code']) ?? 0, at, headerList(res['headers'])));
    }
  }
  return { tool: 'katana', entries, findings: [] };
}

/** feroxbuster --json: only "response" lines; configuration and statistics lines are skipped. */
export function parseFeroxbuster(text: string): ToolResults {
  const entries: HarEntry[] = [];
  for (const r of records(text)) {
    if (r['type'] !== 'response') continue;
    const url = httpUrl(r['url']);
    if (!url) continue;
    entries.push(bare(str(r['method'], 16)?.toUpperCase() ?? 'GET', url, num(r['status']) ?? 0, when(r['timestamp']), headerList(r['headers'])));
  }
  return { tool: 'feroxbuster', entries, findings: [] };
}

const ZAP_RISK: ToolFinding['severity'][] = ['info', 'low', 'medium', 'high'];
const stripTags = (s: string) => s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

/** OWASP ZAP JSON report: one finding per alert instance (capped), plus the URLs they were seen on. */
export function parseZap(text: string): ToolResults {
  const doc = JSON.parse(text) as unknown;
  if (!isObj(doc) || !Array.isArray(doc['site'])) throw new Error('expected a ZAP JSON report with "site"');
  const entries: HarEntry[] = [];
  const findings: ToolFinding[] = [];
  const at = when(doc['@generated']);
  for (const site of (doc['site'] as unknown[]).slice(0, 1000)) {
    if (!isObj(site) || !Array.isArray(site['alerts'])) continue;
    for (const a of site['alerts'] as unknown[]) {
      if (!isObj(a)) continue;
      const risk = Number(a['riskcode']);
      const description = str(a['desc'], 4000);
      for (const inst of (Array.isArray(a['instances']) ? (a['instances'] as unknown[]) : []).slice(0, 25)) {
        if (!isObj(inst)) continue;
        const url = httpUrl(inst['uri']);
        if (!url) continue;
        const method = str(inst['method'], 16)?.toUpperCase() ?? 'GET';
        entries.push(bare(method, url, 0, at));
        const plainDescription = description ? stripTags(description).slice(0, 1000) : undefined;
        findings.push({
          tool: 'zap',
          ruleId: str(a['alertRef'], 50) ?? str(a['pluginid'], 50) ?? 'zap',
          title: str(a['alert'], 200) ?? str(a['name'], 200) ?? 'ZAP alert',
          severity: ZAP_RISK[risk] ?? 'info',
          method,
          url: url.toString(),
          ...(plainDescription && { description: plainDescription }),
          evidence: [
            ...(str(inst['param'], 200) ? [`parameter: ${str(inst['param'], 200)}`] : []),
            ...(str(inst['evidence'], 300) ? [`evidence: ${str(inst['evidence'], 300)}`] : []),
            ...(str(a['cweid'], 10) && a['cweid'] !== '-1' ? [`CWE-${str(a['cweid'], 10)}`] : []),
          ],
        });
      }
    }
  }
  return { tool: 'zap', entries, findings };
}

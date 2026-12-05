import type { HarEntry } from '../har/schema.ts';
import { UnsafeXmlError } from './burp.ts';
import { rawToHarEntry } from './raw-http.ts';
import { bare, httpUrl } from './tool-helpers.ts';
import type { ToolFinding, ToolResults } from './tools.ts';
import { declaresEntities, elements } from './xml-text.ts';

/*
 * Commercial scanner exports: Burp Scanner issues, Acunetix and Nessus (its
 * web checks). Each issue becomes a finding to verify, never a confirmed
 * one: scanners are often wrong, and you decide. Where the export carries the
 * request and response, they come in as traffic too (redacted on import like
 * everything else).
 *
 * Read with narrow extractors, not an XML parser; any file declaring a
 * DOCTYPE or ENTITY is refused, which rules out external-entity attacks.
 */

const MAX_ISSUES = 20_000;
type Sev = ToolFinding['severity'];

const refuseEntities = (text: string) => {
  if (declaresEntities(text)) throw new UnsafeXmlError('XML with ENTITY declarations is refused');
};

/** The text of the first <tag>, CDATA unwrapped; attributes alongside. */
function tag(xml: string, name: string): { attrs: string; value: string } | undefined {
  const m = new RegExp(`<${name}(\\s[^>]*)?(?:/>|>([\\s\\S]*?)</${name}>)`).exec(xml);
  if (!m) return undefined;
  const raw = (m[2] ?? '').trim();
  const cdata = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(raw);
  return { attrs: m[1] ?? '', value: cdata ? cdata[1]! : unescape(raw) };
}
const text = (xml: string, name: string) => tag(xml, name)?.value ?? '';
const attr = (attrs: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(attrs)?.[1];
const unescape = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');
/** Scanner prose comes as HTML: keep the words. */
const plain = (s: string, max = 1500) => unescape(s.replace(/<br\s*\/?>|<\/p>|<\/li>/gi, '\n').replace(/<[^<>]+>/g, '')).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
const blocks = (xml: string, name: string) => elements(xml, new RegExp(`<${name}\\b`, 'g'), `</${name}>`).slice(0, MAX_ISSUES);

function rawPair(request: string, response: string | null, url: URL, at: Date): HarEntry | null {
  if (!/^[A-Z]+ \S+ HTTP\/\d/.test(request.trimStart())) return null;
  const tls = url.protocol === 'https:';
  try {
    return rawToHarEntry({ request: request.trimStart(), response, isTls: tls, host: url.hostname, port: Number(url.port || (tls ? 443 : 80)), startedAt: at });
  } catch {
    return null;
  }
}

/* ---------- Burp Scanner: Issues → Report selected issues → XML ---------- */

export const looksLikeBurpIssues = (t: string) => /<issues\b[^>]*burpVersion/i.test(t.slice(0, 3000));

const BURP_SEV: Record<string, Sev> = { high: 'high', medium: 'medium', low: 'low', information: 'info' };

export function parseBurpIssues(xml: string): ToolResults {
  refuseEntities(xml);
  const at = new Date(Date.parse(attr(/<issues\b[^>]*>/.exec(xml)?.[0] ?? '', 'exportTime') ?? '') || Date.now());
  const entries: HarEntry[] = [];
  const findings: ToolFinding[] = [];
  for (const issue of blocks(xml, 'issue')) {
    const severity = text(issue, 'severity').toLowerCase();
    if (severity === 'false positive') continue;
    const base = httpUrl(text(issue, 'host'));
    if (!base) continue;
    const url = httpUrl(new URL(text(issue, 'path') || '/', base).toString()) ?? base;
    const rr = tag(issue, 'requestresponse')?.value ?? '';
    const req = tag(rr, 'request');
    const method = (req && attr(req.attrs, 'method')) || 'GET';
    if (req?.value) {
      const decode = (t: { attrs: string; value: string } | undefined) => (t?.value ? (attr(t.attrs, 'base64') === 'true' ? Buffer.from(t.value, 'base64').toString('latin1') : t.value) : null);
      const e = rawPair(decode(req)!, decode(tag(rr, 'response')), url, at);
      if (e) entries.push(e);
    }
    const confidence = text(issue, 'confidence');
    const location = text(issue, 'location');
    findings.push({
      tool: 'burp-issues',
      ruleId: text(issue, 'type') || 'burp',
      title: plain(text(issue, 'name'), 200) || 'Burp Scanner issue',
      severity: BURP_SEV[severity] ?? 'info',
      method: method.toUpperCase(),
      url: url.toString(),
      description: plain(text(issue, 'issueDetail') || text(issue, 'issueBackground')),
      evidence: [...(confidence ? [`Burp confidence: ${confidence}`] : []), ...(location ? [`location: ${plain(location, 300)}`] : [])],
    });
  }
  return { tool: 'burp-issues', entries, findings };
}

/* ---------- Acunetix: XML export ---------- */

export const looksLikeAcunetix = (t: string) => /<ScanGroup\b/i.test(t.slice(0, 3000)) && /<ReportItems?\b/i.test(t);

const ACU_SEV: Record<string, Sev> = { critical: 'critical', high: 'high', medium: 'medium', low: 'low', info: 'info', informational: 'info' };

export function parseAcunetix(xml: string): ToolResults {
  refuseEntities(xml);
  const entries: HarEntry[] = [];
  const findings: ToolFinding[] = [];
  for (const scan of blocks(xml, 'Scan')) {
    const start = httpUrl(text(scan, 'StartURL'));
    if (!start) continue;
    const at = new Date(Date.parse(text(scan, 'StartTime')) || Date.now());
    for (const item of blocks(scan, 'ReportItem')) {
      const affects = text(item, 'Affects') || '/';
      const url = httpUrl(new URL(affects.split(/\s/)[0]!, start).toString()) ?? start;
      const request = text(item, 'Request');
      const method = /^([A-Z]+) /.exec(request.trimStart())?.[1] ?? 'GET';
      if (request) {
        const e = rawPair(request, text(item, 'Response') || null, url, at);
        if (e) entries.push(e);
      }
      const parameter = text(item, 'Parameter');
      const cwe = attr(tag(item, 'CWE')?.attrs ?? '', 'id');
      findings.push({
        tool: 'acunetix',
        ruleId: text(item, 'ModuleName') || text(item, 'Type') || 'acunetix',
        title: plain(text(item, 'Name'), 200) || 'Acunetix alert',
        severity: ACU_SEV[text(item, 'Severity').toLowerCase()] ?? 'info',
        method,
        url: url.toString(),
        description: plain(text(item, 'Description')),
        evidence: [...(parameter ? [`parameter: ${plain(parameter, 200)}`] : []), ...(cwe ? [`CWE-${cwe}`] : []), ...(text(item, 'Details') ? [plain(text(item, 'Details'), 400)] : [])],
      });
    }
  }
  return { tool: 'acunetix', entries, findings };
}

/* ---------- Nessus: .nessus (v2), web checks only ---------- */

export const looksLikeNessus = (t: string) => /<NessusClientData_v2\b/i.test(t.slice(0, 3000));

const NESSUS_SEV: Sev[] = ['info', 'low', 'medium', 'high', 'critical'];
const WEB_FAMILY = /web servers|cgi abuses|web application/i;
const WEB_SVC = /^(www|https?|http-alt|https-alt|http-proxy)$/i;

export function parseNessus(xml: string): ToolResults {
  refuseEntities(xml);
  const entries: HarEntry[] = [];
  const findings: ToolFinding[] = [];
  const seen = new Set<string>();
  for (const host of blocks(xml, 'ReportHost')) {
    const props = tag(host, 'HostProperties')?.value ?? '';
    const fqdn = /<tag name="host-fqdn">([^<]+)<\/tag>/.exec(props)?.[1];
    const name = (fqdn ?? attr(/<ReportHost\b[^>]*>/.exec(host)?.[0] ?? '', 'name') ?? '').trim().toLowerCase();
    if (!/^[a-z0-9.-]+$|^\[?[0-9a-f:]+\]?$/.test(name)) continue;
    const at = new Date(Date.parse(/<tag name="HOST_START">([^<]+)<\/tag>/.exec(props)?.[1] ?? '') || Date.now());
    for (const item of blocks(host, 'ReportItem')) {
      const open = /<ReportItem\b[^>]*>/.exec(item)?.[0] ?? '';
      const svc = attr(open, 'svc_name') ?? '';
      const family = attr(open, 'pluginFamily') ?? '';
      const level = Number(attr(open, 'severity') ?? 0);
      // Web checks only, and nothing below Low: the rest is about the host, not the app.
      if (!(WEB_SVC.test(svc) || WEB_FAMILY.test(family)) || level < 1) continue;
      const port = Number(attr(open, 'port') ?? 0) || 80;
      const tls = port === 443 || port === 8443 || /https/i.test(svc) || /<tag name="ssl-supported">/i.test(props);
      const url = httpUrl(`${tls ? 'https' : 'http'}://${name}${(tls && port === 443) || (!tls && port === 80) ? '' : `:${port}`}/`);
      if (!url) continue;
      if (!seen.has(url.origin)) {
        seen.add(url.origin);
        entries.push(bare('GET', url, 0, at.toISOString()));
      }
      const cves = (item.match(/<cve>([^<]+)<\/cve>/g) ?? []).slice(0, 5).map((c) => c.replace(/<\/?cve>/g, ''));
      const output = text(item, 'plugin_output');
      findings.push({
        tool: 'nessus',
        ruleId: attr(open, 'pluginID') ?? 'nessus',
        title: plain(attr(open, 'pluginName') ?? text(item, 'plugin_name'), 200) || 'Nessus finding',
        severity: NESSUS_SEV[Math.min(4, level)] ?? 'info',
        method: 'GET',
        url: url.toString(),
        description: plain(text(item, 'synopsis') || text(item, 'description')),
        evidence: [`${family || 'Nessus'} · port ${port}`, ...cves, ...(output ? [plain(output, 400)] : [])],
      });
    }
  }
  return { tool: 'nessus', entries, findings };
}

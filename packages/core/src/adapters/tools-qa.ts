import type { HarEntry } from '../har/schema.ts';
import { bare, httpUrl, isObj, MAX_LINES, num, type Obj, str } from './tool-helpers.ts';
import type { ToolFinding, ToolResults } from './tools.ts';

/*
 * Readers for load-test and injection-test results:
 * - JMeter results (.jtl as CSV) and k6 (--out json): one timed request per
 *   sample, so response times per endpoint show up like any other traffic.
 *   No bodies are kept: these tools do not save them.
 * - sqlmap's results CSV (--results-file, or results-*.csv in its output
 *   folder): one finding to review per reported parameter. Payloads are not in
 *   that file and are not read from anywhere else.
 */

/* ---------- CSV ---------- */

function csvRows(text: string, max = MAX_LINES): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => x !== '')) rows.push(row);
      row = [];
      if (rows.length > max) break;
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); if (row.some((x) => x !== '')) rows.push(row); }
  return rows;
}

/* ---------- JMeter (.jtl, CSV with a header row) ---------- */

export const looksLikeJmeter = (text: string) => /^\uFEFF?timeStamp,elapsed,label,responseCode\b/.test(text.trimStart().slice(0, 200));

export function parseJmeter(text: string): ToolResults {
  const [head, ...rows] = csvRows(text.replace(/^\uFEFF/, ''));
  const col = (n: string) => head?.indexOf(n) ?? -1;
  const [iTs, iEl, iCode, iUrl, iLabel] = [col('timeStamp'), col('elapsed'), col('responseCode'), col('URL'), col('label')];
  const entries: HarEntry[] = [];
  for (const r of rows) {
    // JMeter writes the URL only when it is configured to; a label that is a URL also works.
    const url = httpUrl(r[iUrl]) ?? httpUrl(r[iLabel]);
    if (!url) continue;
    const ts = Number(r[iTs]);
    const at = Number.isFinite(ts) && ts > 0 ? new Date(ts).toISOString() : new Date().toISOString();
    // A label like "GET /api/x" names the method; JMeter does not store it otherwise.
    const method = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/.exec(r[iLabel] ?? '')?.[1] ?? 'GET';
    const status = Number(r[iCode]);
    const e = bare(method, url, Number.isInteger(status) && status >= 100 && status < 600 ? status : 0, at);
    e.time = Math.max(0, Number(r[iEl]) || 0);
    entries.push(e);
  }
  return { tool: 'jmeter', entries, findings: [] };
}

/* ---------- k6 (k6 run --out json=results.json) ---------- */

export const looksLikeK6 = (text: string) => {
  const line = text.trimStart().split('\n', 1)[0] ?? '';
  try {
    const o = JSON.parse(line) as unknown;
    return isObj(o) && (o['type'] === 'Metric' || o['type'] === 'Point') && typeof o['metric'] === 'string' && isObj(o['data']);
  } catch {
    return false;
  }
};

export function parseK6(text: string): ToolResults {
  const entries: HarEntry[] = [];
  let n = 0;
  for (const line of text.split(/\r?\n/)) {
    if (++n > MAX_LINES * 20 || entries.length >= MAX_LINES) break;
    // Every request writes about ten metric points; only its duration is one entry.
    if (!line.includes('"http_req_duration"') || !line.includes('"Point"')) continue;
    let o: Obj;
    try {
      const v = JSON.parse(line) as unknown;
      if (!isObj(v)) continue;
      o = v;
    } catch {
      continue;
    }
    const d = isObj(o['data']) ? o['data'] : {};
    const tags = isObj(d['tags']) ? d['tags'] : {};
    const url = httpUrl(tags['url']);
    if (!url) continue;
    const e = bare((str(tags['method'], 10) ?? 'GET').toUpperCase(), url, Number(tags['status']) || 0, str(d['time'], 64) && !Number.isNaN(Date.parse(String(d['time']))) ? new Date(String(d['time'])).toISOString() : new Date().toISOString());
    e.time = Math.max(0, num(d['value']) ?? 0);
    entries.push(e);
  }
  return { tool: 'k6', entries, findings: [] };
}

/* ---------- sqlmap results CSV ---------- */

export const looksLikeSqlmap = (text: string) => /^\uFEFF?Target URL,Place,Parameter,Technique\(s\),Note\(s\)/i.test(text.trimStart().slice(0, 200));

const TECH: Record<string, string> = { B: 'boolean-based blind', E: 'error-based', U: 'UNION query', S: 'stacked queries', T: 'time-based blind', Q: 'inline query' };

export function parseSqlmap(text: string): ToolResults {
  const [, ...rows] = csvRows(text.replace(/^\uFEFF/, ''));
  const entries: HarEntry[] = [];
  const findings: ToolFinding[] = [];
  const now = new Date().toISOString();
  for (const [target, place, param, tech, note] of rows) {
    const url = httpUrl(target);
    if (!url || !param) continue;
    const method = place === 'POST' ? 'POST' : 'GET';
    const how = [...(tech ?? '')].map((c) => TECH[c.toUpperCase()]).filter(Boolean);
    entries.push(bare(method, url, 0, now));
    findings.push({
      tool: 'sqlmap',
      ruleId: `sqli:${(place ?? '').slice(0, 20)}:${param.slice(0, 80)}`,
      title: `SQL injection reported in ${(place ?? 'parameter').slice(0, 20)} parameter "${param.slice(0, 80)}"`,
      severity: 'high',
      method,
      url: url.toString(),
      description: 'sqlmap reported this parameter as injectable. Confirm it by hand within the program rules before reporting it.',
      evidence: [`place: ${(place ?? '').slice(0, 20)}`, ...(how.length ? [`technique: ${how.join(', ')}`] : []), ...(note ? [`note: ${note.slice(0, 200)}`] : [])],
    });
  }
  return { tool: 'sqlmap', entries, findings };
}

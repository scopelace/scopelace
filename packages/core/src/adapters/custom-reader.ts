import { z } from 'zod';
import { safeRegex } from '../rules/watch.ts';
import type { HarEntry } from '../har/schema.ts';
import { MAX_LINES } from './tool-helpers.ts';
import type { Severity, ToolFinding, ToolLead, ToolResults } from './tools.ts';

/*
 * Tool readers written by the user, without code: a small JSON definition
 * says how the tool's output is laid out (JSON lines, a JSON array, CSV, or
 * lines matched by a pattern), how to recognise it, and which field is the
 * URL, the host, the title or the severity. Shareable as a file. Results go
 * through the same import as built-in readers: scope check, redaction, leads
 * and findings to review. A definition can only map fields; it cannot run
 * anything.
 */

const Field = z.string().min(1).max(120);

export const ReaderDefinition = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{1,40}$/, 'id: lowercase letters, digits and dashes'),
    name: z.string().min(2).max(80),
    /** What the output looks like. */
    format: z.enum(['jsonl', 'json', 'csv', 'lines']),
    /** For "json": where the list of results is (dot path), when it is not the top level. */
    recordsPath: z.string().max(120).optional(),
    /** For "lines": a pattern with named groups, e.g. (?<url>https?://\S+) \[(?<status>\d+)\]. */
    linePattern: z.string().max(200).optional(),
    detect: z
      .object({
        /** File name pattern, e.g. ^mytool-.*\.json$ */
        fileName: z.string().max(200).optional(),
        /** Keys the first record must have (JSON formats). */
        keys: z.array(Field).max(10).optional(),
        /** Text the first 2 KB must contain. */
        contains: z.string().max(200).optional(),
        /** CSV: header columns that must be present. */
        columns: z.array(Field).max(10).optional(),
      })
      .refine((d) => Boolean(d.fileName || d.keys?.length || d.contains || d.columns?.length), 'Say at least one way to recognise the file'),
    /** What each result becomes. */
    produces: z.enum(['finding', 'lead', 'traffic']),
    leadKind: z.enum(['host', 'service', 'tls', 'code', 'secret', 'parameter', 'route', 'cloud']).default('route'),
    /** Field names (dot paths for JSON, column names for CSV, group names for lines). */
    map: z.object({
      url: Field.optional(),
      host: Field.optional(),
      port: Field.optional(),
      method: Field.optional(),
      status: Field.optional(),
      title: Field.optional(),
      severity: Field.optional(),
      ruleId: Field.optional(),
      detail: Field.optional(),
      evidence: z.array(Field).max(8).optional(),
    }),
    /** Used when the severity field is missing or not one of info/low/medium/high/critical. */
    defaultSeverity: z.enum(['info', 'low', 'medium', 'high', 'critical']).default('info'),
    /** Maps the tool's own severity words, e.g. {"P1": "critical", "warning": "medium"}. */
    severityMap: z.record(z.string().max(40), z.enum(['info', 'low', 'medium', 'high', 'critical'])).optional(),
  })
  .superRefine((d, ctx) => {
    if (d.format === 'lines' && !d.linePattern) ctx.addIssue({ code: 'custom', message: 'The "lines" format needs a linePattern with named groups' });
    if (d.linePattern) {
      try {
        safeRegex(d.linePattern);
      } catch (e) {
        ctx.addIssue({ code: 'custom', message: `linePattern: ${(e as Error).message}` });
      }
    }
    if (d.detect.fileName) {
      try {
        safeRegex(d.detect.fileName);
      } catch (e) {
        ctx.addIssue({ code: 'custom', message: `detect.fileName: ${(e as Error).message}` });
      }
    }
    if (d.produces !== 'lead' && !d.map.url && !d.map.host) ctx.addIssue({ code: 'custom', message: 'Map a url (or a host) field: findings and traffic need one' });
    if (d.produces === 'lead' && !d.map.url && !d.map.host && !d.map.title) ctx.addIssue({ code: 'custom', message: 'Map at least a url, host or title for leads' });
  });
export type ReaderDefinition = z.infer<typeof ReaderDefinition>;

type Row = Record<string, unknown>;

function at(row: Row, path: string | undefined): string | undefined {
  if (!path) return undefined;
  let v: unknown = row;
  for (const part of path.split('.')) {
    if (v && typeof v === 'object' && !Array.isArray(v)) v = (v as Row)[part];
    else if (Array.isArray(v) && /^\d+$/.test(part)) v = v[Number(part)];
    else return undefined;
  }
  if (v === undefined || v === null) return undefined;
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(', ').slice(0, 2000);
  return (typeof v === 'object' ? JSON.stringify(v) : String(v)).slice(0, 2000);
}

function csv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length && rows.length <= MAX_LINES; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows.filter((r) => r.some((c) => c.trim()));
}

/** The results in a file as flat rows, whatever the format. */
export function readerRows(def: ReaderDefinition, text: string): Row[] {
  const t = text.replace(/^\uFEFF/, '').trim();
  if (def.format === 'jsonl') {
    return t
      .split('\n')
      .slice(0, MAX_LINES)
      .map((l) => {
        try {
          return JSON.parse(l) as unknown;
        } catch {
          return null;
        }
      })
      .filter((x): x is Row => Boolean(x) && typeof x === 'object' && !Array.isArray(x));
  }
  if (def.format === 'json') {
    let v: unknown = JSON.parse(t);
    for (const part of (def.recordsPath ?? '').split('.').filter(Boolean)) v = v && typeof v === 'object' ? (v as Row)[part] : undefined;
    if (!Array.isArray(v)) throw new Error(def.recordsPath ? `"${def.recordsPath}" is not a list in this file` : 'The file is not a JSON list: set recordsPath');
    return v.filter((x): x is Row => Boolean(x) && typeof x === 'object' && !Array.isArray(x)).slice(0, MAX_LINES);
  }
  if (def.format === 'csv') {
    const [head, ...rest] = csv(t);
    if (!head) return [];
    return rest.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), r[i] ?? ''])));
  }
  const re = safeRegex(def.linePattern!, 'i');
  return t
    .split('\n')
    .slice(0, MAX_LINES)
    .map((l) => re.exec(l)?.groups)
    .filter((g): g is Record<string, string> => Boolean(g))
    .map((g) => ({ ...g }));
}

/** Whether a file looks like this reader's tool. */
export function readerMatches(def: ReaderDefinition, text: string, fileName = ''): boolean {
  const d = def.detect;
  if (d.fileName && !safeRegex(d.fileName).test(fileName)) return false;
  const head = text.slice(0, 2048);
  if (d.contains && !head.includes(d.contains)) return false;
  if (d.keys?.length || d.columns?.length) {
    try {
      const first = readerRows(def, def.format === 'json' ? text : head.split('\n').slice(0, 5).join('\n'))[0];
      if (!first) return false;
      if (d.keys?.some((k) => at(first, k) === undefined)) return false;
      if (d.columns?.some((c) => !(c in first))) return false;
    } catch {
      return false;
    }
  }
  return true;
}

const SEVERITY_WORDS: Record<string, Severity> = { informational: 'info', information: 'info', none: 'info', note: 'info', minor: 'low', moderate: 'medium', warning: 'medium', major: 'high', error: 'high', severe: 'high', crit: 'critical' };

function severityOf(def: ReaderDefinition, raw: string | undefined): Severity {
  if (!raw) return def.defaultSeverity;
  if (def.severityMap?.[raw]) return def.severityMap[raw]!;
  const w = raw.trim().toLowerCase();
  if (['info', 'low', 'medium', 'high', 'critical'].includes(w)) return w as Severity;
  return SEVERITY_WORDS[w] ?? def.defaultSeverity;
}

function urlOf(row: Row, def: ReaderDefinition): URL | null {
  const raw = at(row, def.map.url);
  const host = at(row, def.map.host);
  const port = at(row, def.map.port);
  try {
    if (raw && /^https?:\/\//i.test(raw)) return new URL(raw);
    if (host) return new URL(`${port === '443' ? 'https' : port === '80' || !port ? 'https' : 'http'}://${host}${port && !['80', '443'].includes(port) ? `:${port}` : ''}${raw?.startsWith('/') ? raw : '/'}`);
  } catch {
    return null;
  }
  return null;
}

/** Runs a reader over a file. tool is "custom:<id>". */
export function runReader(def: ReaderDefinition, text: string): ToolResults {
  const tool = `custom:${def.id}` as ToolResults['tool'];
  const rows = readerRows(def, text);
  const entries: HarEntry[] = [];
  const findings: ToolFinding[] = [];
  const leads: ToolLead[] = [];
  const now = new Date().toISOString();
  for (const row of rows) {
    const u = urlOf(row, def);
    const title = at(row, def.map.title) ?? (u ? `${def.name}: ${u.host}${u.pathname}` : def.name);
    const evidence = (def.map.evidence ?? []).map((f) => at(row, f)).filter((x): x is string => Boolean(x)).map((x) => x.slice(0, 300));
    const method = (at(row, def.map.method) ?? 'GET').toUpperCase().slice(0, 10);
    const ruleId = (at(row, def.map.ruleId) ?? def.id).slice(0, 200);
    const severity = severityOf(def, at(row, def.map.severity));
    if (def.produces === 'traffic') {
      if (!u) continue;
      const status = Number(at(row, def.map.status)) || 0;
      entries.push({ startedDateTime: now, time: 0, request: { method, url: u.toString(), headers: [] }, response: { status, headers: [], content: {} } } as unknown as HarEntry);
    } else if (def.produces === 'finding') {
      if (!u) continue;
      // Like built-in scanners: the URL is recorded too, so the finding has an endpoint to belong to.
      entries.push({ startedDateTime: now, time: 0, request: { method, url: u.toString(), headers: [] }, response: { status: Number(at(row, def.map.status)) || 0, headers: [], content: {} } } as unknown as HarEntry);
      const detail = at(row, def.map.detail);
      findings.push({ tool, ruleId, title: title.slice(0, 200), severity, method, url: u.toString(), ...(detail && { description: detail.slice(0, 1000) }), evidence });
    } else {
      const host = at(row, def.map.host);
      const detail = at(row, def.map.detail);
      leads.push({
        tool,
        kind: def.leadKind,
        ruleId,
        title: title.slice(0, 200),
        severity,
        target: u ? (def.map.url ? { url: u.toString() } : { host: u.host }) : host ? { host } : null,
        location: (u?.toString() ?? host ?? title).slice(0, 500),
        ...(detail && { detail: detail.slice(0, 1000) }),
        evidence,
      });
    }
  }
  return { tool, entries, findings, leads };
}

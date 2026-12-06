import { UnsafeXmlError } from '../adapters/burp.ts';
import { normTag } from './test-runs.ts';
import { replaceBetween } from '../adapters/xml-text.ts';

/*
 * Results from automated runs, read into test cases: JUnit XML (pytest,
 * Playwright, Cypress, REST Assured, Jest, Schemathesis --junit-xml, Dredd,
 * most CI tools) and Newman JSON (`newman run -r json`). Read only.
 */

export interface ImportedResult {
  /** The test's name: becomes the case title. */
  name: string;
  /** The suite or class it belongs to: becomes a suite tag. */
  suite: string;
  result: 'passed' | 'failed' | 'skipped';
  /** Why it failed, or why it was skipped. */
  message: string;
  /** Newman (and JUnit names like "GET /api/x"): the request, to link the case to an endpoint. */
  method?: string;
  path?: string;
}

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = (s: string) => replaceBetween(s, '<![CDATA[', ']]>', (inside) => inside).replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1]?.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e.toLowerCase()] ?? ''));
const attr = (tag: string, name: string) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(tag);
  return m ? unxml(m[2] ?? m[3] ?? '') : '';
};
const REQ = /\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\/[^\s"'<>]*)/;

export function looksLikeJunit(text: string): boolean {
  return /<testsuites?[\s>]/.test(text.slice(0, 4000)) && /<testcase[\s>/]/.test(text);
}

export function parseJunit(text: string): ImportedResult[] {
  if (/<!(DOCTYPE|ENTITY)/i.test(text)) throw new UnsafeXmlError('The XML declares a DOCTYPE or entities, which are not read');
  const out: ImportedResult[] = [];
  // A suite's name applies to the cases inside it when they have no classname.
  const suites = [...text.matchAll(/<testsuite\b[^>]*>/g)].map((m) => ({ at: m.index ?? 0, name: attr(m[0], 'name') }));
  const suiteAt = (i: number) => [...suites].reverse().find((s) => s.at < i)?.name ?? '';
  for (const m of text.matchAll(/<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g)) {
    if (out.length >= 20000) break;
    const head = ` ${m[1] ?? ''}`;
    const body = m[3] ?? '';
    const name = attr(head, 'name').trim();
    if (!name) continue;
    const suite = attr(head, 'classname') || suiteAt(m.index ?? 0);
    const fail = /<(failure|error)\b([^>]*?)(\/>|>([\s\S]*?)<\/\1>)/.exec(body);
    const skip = /<skipped\b([^>]*?)(\/>|>([\s\S]*?)<\/skipped>)/.exec(body);
    const message = fail ? [attr(` ${fail[2] ?? ''}`, 'message'), unxml(fail[4] ?? '').trim()].filter(Boolean).join('\n') : skip ? attr(` ${skip[1] ?? ''}`, 'message') : '';
    const req = REQ.exec(name);
    out.push({ name: name.slice(0, 300), suite: suite.slice(0, 200), result: fail ? 'failed' : skip ? 'skipped' : 'passed', message: message.slice(0, 4000), ...(req && { method: req[1]!, path: req[2]!.split('?')[0]! }) });
  }
  return out;
}

type O = Record<string, unknown>;
const isO = (v: unknown): v is O => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

export function looksLikeNewman(text: string): boolean {
  const head = text.slice(0, 200000);
  return head.trimStart().startsWith('{') && /"run"\s*:/.test(head) && /"executions"\s*:/.test(head);
}

export function parseNewman(text: string): ImportedResult[] {
  const doc = JSON.parse(text) as O;
  const run = isO(doc['run']) ? doc['run'] : {};
  const coll = isO(doc['collection']) && isO(doc['collection']['info']) ? String(doc['collection']['info']['name'] ?? '') : '';
  const out: ImportedResult[] = [];
  for (const ex of (Array.isArray(run['executions']) ? run['executions'] : []).filter(isO).slice(0, 20000)) {
    const item = isO(ex['item']) ? ex['item'] : {};
    const name = String(item['name'] ?? '').trim();
    if (!name) continue;
    const req = isO(ex['request']) ? ex['request'] : {};
    const url = req['url'];
    let path = '';
    if (typeof url === 'string') path = /^(?:[a-z]+:\/\/[^/]+)?(\/[^?#]*)?/i.exec(url)?.[1] ?? '/';
    else if (isO(url) && Array.isArray(url['path'])) path = `/${(url['path'] as unknown[]).map(String).join('/')}`;
    const failed = (Array.isArray(ex['assertions']) ? ex['assertions'] : []).filter(isO).filter((a) => isO(a['error']));
    const reqErr = isO(ex['requestError']) ? String(ex['requestError']['message'] ?? 'request failed') : '';
    const message = [reqErr, ...failed.map((a) => `${String(a['assertion'] ?? 'assertion')}: ${String((a['error'] as O)['message'] ?? '')}`)].filter(Boolean).join('\n');
    out.push({ name: name.slice(0, 300), suite: coll.slice(0, 200), result: failed.length || reqErr ? 'failed' : 'passed', message: message.slice(0, 4000), ...(typeof req['method'] === 'string' && { method: req['method'].toUpperCase() }), ...(path && { path }) });
  }
  return out;
}

/** Reads either format; null when it is neither. */
export function parseTestResults(text: string): { format: 'junit' | 'newman'; results: ImportedResult[] } | null {
  if (looksLikeNewman(text)) return { format: 'newman', results: parseNewman(text) };
  if (looksLikeJunit(text)) return { format: 'junit', results: parseJunit(text) };
  return null;
}

/** The suite tag a result's suite or class becomes: its last part ("tests.api.test_orders" → "test-orders"). */
export function suiteTag(suite: string): string {
  return normTag(suite.split(/[./\\]/).filter(Boolean).at(-1) ?? suite);
}

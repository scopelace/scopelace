import type { HarEntry } from '../har/schema.ts';

/*
 * Change watch: how an endpoint answers now compared with before a point in
 * time (a deploy, a release, the last import), per test user. Only stored,
 * redacted traffic is read. What changed is said plainly and ranked by how
 * much it deserves a look: access that opened up first.
 */

export interface ResponseShape {
  status: number;
  type: string | null;
  /** Top-level JSON field names, sorted. */
  keys: string[];
  /** Security-relevant response headers, lower-cased names. */
  headers: Record<string, string>;
}

export type Attention = 'high' | 'medium' | 'low';
export interface ShapeChange {
  kind: 'access' | 'status' | 'fields' | 'header' | 'type' | 'params';
  attention: Attention;
  text: string;
}

const WATCHED = ['strict-transport-security', 'content-security-policy', 'x-frame-options', 'x-content-type-options', 'access-control-allow-origin', 'access-control-allow-credentials', 'set-cookie'];
const SENSITIVE_FIELD = /(admin|role|permission|scope|password|passwd|secret|token|apikey|api_key|private|ssn|card|iban|balance|salary|internal|debug|stack|trace|email|phone|address|birth)/i;
const DENIED = new Set([401, 403, 404]);

export function shapeOf(e: HarEntry): ResponseShape {
  let keys: string[] = [];
  try {
    const v = JSON.parse(e.response.content.text ?? '') as unknown;
    if (v && typeof v === 'object' && !Array.isArray(v)) keys = Object.keys(v).sort();
    else if (Array.isArray(v) && v[0] && typeof v[0] === 'object') keys = Object.keys(v[0] as object).sort();
  } catch {
    // not JSON: no fields
  }
  const headers: Record<string, string> = {};
  for (const h of e.response.headers) {
    const n = h.name.toLowerCase();
    if (!WATCHED.includes(n)) continue;
    // Cookies: only their flags matter here, not the (masked) values.
    const v = n === 'set-cookie' ? ['secure', 'httponly', 'samesite'].filter((f) => h.value.toLowerCase().includes(f)).join(',') : h.value.trim();
    headers[n] = headers[n] ? `${headers[n]}|${v}` : v;
  }
  const type = (e.response.content.mimeType ?? e.response.headers.find((h) => h.name.toLowerCase() === 'content-type')?.value ?? '').split(';')[0]!.trim().toLowerCase() || null;
  return { status: e.response.status, type, keys, headers };
}

const list = (xs: string[]) => xs.slice(0, 6).join(', ') + (xs.length > 6 ? ` (+${xs.length - 6})` : '');
const HEADER_NAME: Record<string, string> = {
  'strict-transport-security': 'Strict-Transport-Security',
  'content-security-policy': 'Content-Security-Policy',
  'x-frame-options': 'X-Frame-Options',
  'x-content-type-options': 'X-Content-Type-Options',
  'access-control-allow-origin': 'Access-Control-Allow-Origin',
  'access-control-allow-credentials': 'Access-Control-Allow-Credentials',
  'set-cookie': 'cookie flags',
};

export function compareShapes(before: ResponseShape, after: ResponseShape): ShapeChange[] {
  const out: ShapeChange[] = [];
  const b = before.status;
  const a = after.status;
  // Status 0: no answer was recorded (a scanner's result, a request that never completed). Nothing to compare.
  if (!a || !b) return out;
  if (DENIED.has(b) && a < 400) out.push({ kind: 'access', attention: 'high', text: `Was refused (${b}), now answers ${a}` });
  else if (b < 400 && DENIED.has(a)) out.push({ kind: 'access', attention: 'low', text: `Answered ${b}, now refused (${a})` });
  else if (Math.floor(a / 100) !== Math.floor(b / 100)) out.push({ kind: 'status', attention: a >= 500 ? 'medium' : 'low', text: `Status ${b} → ${a}` });
  if (before.type !== after.type && before.type && after.type) out.push({ kind: 'type', attention: 'low', text: `Content type ${before.type} → ${after.type}` });
  // Fields only compare like with like: both successful JSON answers.
  if (b < 400 && a < 400 && (before.keys.length || after.keys.length)) {
    const added = after.keys.filter((k) => !before.keys.includes(k));
    const removed = before.keys.filter((k) => !after.keys.includes(k));
    const loud = added.filter((k) => SENSITIVE_FIELD.test(k));
    if (loud.length) out.push({ kind: 'fields', attention: 'high', text: `New field${loud.length === 1 ? '' : 's'} that may expose data: ${list(loud)}` });
    const quiet = added.filter((k) => !loud.includes(k));
    if (quiet.length) out.push({ kind: 'fields', attention: 'low', text: `New field${quiet.length === 1 ? '' : 's'}: ${list(quiet)}` });
    if (removed.length) out.push({ kind: 'fields', attention: 'low', text: `Field${removed.length === 1 ? '' : 's'} gone: ${list(removed)}` });
  }
  for (const h of WATCHED) {
    const x = before.headers[h];
    const y = after.headers[h];
    if (x === y) continue;
    const name = HEADER_NAME[h]!;
    if (h === 'access-control-allow-origin') {
      if (y === '*' || (y && y !== x && h in after.headers && after.headers['access-control-allow-credentials'] === 'true')) out.push({ kind: 'header', attention: 'high', text: `CORS now allows ${y === '*' ? 'any origin (*)' : `${y} with credentials`}` });
      else if (y && !x) out.push({ kind: 'header', attention: 'medium', text: `CORS now allows ${y}` });
      else if (x && !y) out.push({ kind: 'header', attention: 'low', text: 'CORS header gone' });
      else out.push({ kind: 'header', attention: 'low', text: `CORS origin ${x} → ${y}` });
      continue;
    }
    if (h === 'set-cookie') {
      const lost = (x ?? '').split(/[,|]/).filter((f) => f && !(y ?? '').includes(f));
      if (x && y && lost.length) out.push({ kind: 'header', attention: 'medium', text: `Cookies lost the ${lost.join(', ')} flag${lost.length === 1 ? '' : 's'}` });
      continue;
    }
    if (x && !y) out.push({ kind: 'header', attention: 'medium', text: `Lost ${name}` });
    else if (!x && y) out.push({ kind: 'header', attention: 'low', text: `Added ${name}` });
    else if (h !== 'access-control-allow-credentials') out.push({ kind: 'header', attention: 'low', text: `${name} changed` });
  }
  return out;
}

/** Names the client sends: query parameters and top-level JSON or form body fields, sorted. */
export function requestParamsOf(e: HarEntry): string[] {
  const names = new Set<string>();
  try {
    for (const k of new URL(e.request.url).searchParams.keys()) names.add(k);
  } catch {
    // not a full URL: no query
  }
  const text = e.request.postData?.text ?? '';
  const mime = (e.request.postData?.mimeType ?? '').toLowerCase();
  if (text) {
    try {
      const v = JSON.parse(text) as unknown;
      if (v && typeof v === 'object' && !Array.isArray(v)) for (const k of Object.keys(v)) names.add(k);
    } catch {
      if (mime.includes('x-www-form-urlencoded')) for (const k of new URLSearchParams(text).keys()) names.add(k);
    }
  }
  return [...names].sort();
}

const SENSITIVE_PARAM = /(admin|role|permission|scope|owner|user_?id|account|tenant|org|price|amount|discount|debug|internal|redirect|callback|url)/i;

/** What the client now sends differently: new or dropped parameter names. Values are never compared. */
export function compareRequests(before: string[], after: string[]): ShapeChange[] {
  const out: ShapeChange[] = [];
  const added = after.filter((k) => !before.includes(k));
  const removed = before.filter((k) => !after.includes(k));
  const loud = added.filter((k) => SENSITIVE_PARAM.test(k));
  if (loud.length) out.push({ kind: 'params', attention: 'medium', text: `Now sends ${loud.length === 1 ? 'a parameter' : 'parameters'} worth a look: ${list(loud)}` });
  const quiet = added.filter((k) => !loud.includes(k));
  if (quiet.length) out.push({ kind: 'params', attention: 'low', text: `Now sends: ${list(quiet)}` });
  if (removed.length) out.push({ kind: 'params', attention: 'low', text: `No longer sends: ${list(removed)}` });
  return out;
}

export const ATTENTION_RANK: Record<Attention, number> = { high: 3, medium: 2, low: 1 };

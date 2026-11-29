import type { HarEntry } from '../har/schema.ts';
import { safeRegex } from '../rules/watch.ts';

/*
 * The traffic query language: search stored (redacted) traffic with
 * expressions such as
 *
 *   status:2xx and path:/api/ and resp.body:"email"
 *   method=POST not status>=400 user:alice
 *   host~"^api\." (resp.header.content-type:json or type:json)
 *   not resp.header.x-frame-options:*
 *
 * Terms: field op value. Spaces between terms mean "and"; "and", "or",
 * "not" and parentheses combine them. A bare word searches the URL.
 *
 * Ops: ":" contains (text) or equals (numbers; status also takes 2xx);
 * "=" equals, "!=" differs, "~" regular expression (checked for patterns
 * that could hang), ">", ">=", "<", "<=" compare numbers; ":*" means the
 * field is present. Text matching ignores case.
 */

export const QUERY_FIELDS = {
  method: 'HTTP method',
  host: 'Host name',
  path: 'Path (no query string)',
  url: 'Full URL',
  status: 'Response status (200, 2xx…)',
  type: 'Response content type',
  user: 'Test user who sent it (named on the Access Matrix)',
  size: 'Response body size in characters',
  time: 'Time taken in milliseconds',
  'req.body': 'Request body',
  'req.header': 'Any request header line ("Name: value"); req.header.<name> for one header',
  'resp.body': 'Response body (also: body)',
  'resp.header': 'Any response header line; resp.header.<name> for one header',
} as const;

type Op = ':' | '=' | '!=' | '~' | '>' | '>=' | '<' | '<=';
export type QueryNode =
  | { kind: 'and' | 'or'; items: QueryNode[] }
  | { kind: 'not'; item: QueryNode }
  | { kind: 'term'; field: string; op: Op; value: string; regex?: RegExp; exists?: boolean };

export class QueryError extends Error {
  constructor(
    message: string,
    /** Character position in the query where the problem is. */
    readonly at: number,
  ) {
    super(message);
  }
}

const MAX_LENGTH = 1000;
const MAX_TERMS = 50;
const NUMERIC = new Set(['status', 'size', 'time']);

type Tok = { t: 'word' | 'str' | 'op' | '(' | ')'; v: string; at: number };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) { i++; continue; }
    if (c === '(' || c === ')') { out.push({ t: c, v: c, at: i }); i++; continue; }
    if (c === '"') {
      let j = i + 1;
      let v = '';
      while (j < src.length && src[j] !== '"') {
        if (src[j] === '\\' && j + 1 < src.length) { v += src[j + 1] === '"' ? '"' : `\\${src[j + 1]}`; j += 2; continue; }
        v += src[j++];
      }
      if (j >= src.length) throw new QueryError('A quote is not closed', i);
      out.push({ t: 'str', v, at: i });
      i = j + 1;
      continue;
    }
    const op = /^(!=|>=|<=|[:=~><])/.exec(src.slice(i));
    if (op) { out.push({ t: 'op', v: op[1]!, at: i }); i += op[1]!.length; continue; }
    let j = i;
    while (j < src.length && !/[\s()":=~><!]/.test(src[j]!)) j++;
    if (j === i) throw new QueryError(`Unexpected "${c}"`, i);
    out.push({ t: 'word', v: src.slice(i, j), at: i });
    i = j;
  }
  return out;
}

const KNOWN = (f: string) => f in QUERY_FIELDS || f === 'body' || /^(req|resp)\.header\.[A-Za-z0-9_-]{1,100}$/.test(f);

/** Parses a query, or throws QueryError with the position of the problem. An empty query matches everything (null). */
export function parseQuery(src: string): QueryNode | null {
  if (src.length > MAX_LENGTH) throw new QueryError(`Queries are limited to ${MAX_LENGTH} characters`, MAX_LENGTH);
  const toks = tokenize(src);
  if (toks.length === 0) return null;
  let p = 0;
  let terms = 0;
  const peek = () => toks[p];
  const kw = (k: string) => peek()?.t === 'word' && peek()!.v.toLowerCase() === k;

  const term = (): QueryNode => {
    const t = peek();
    if (!t) throw new QueryError('The query ends too early', src.length);
    if (t.t === '(') {
      p++;
      const e = or();
      if (peek()?.t !== ')') throw new QueryError('A bracket is not closed', t.at);
      p++;
      return e;
    }
    if (kw('not')) { p++; return { kind: 'not', item: term() }; }
    if (t.t !== 'word' && t.t !== 'str') throw new QueryError(`Expected a field or a word, found "${t.v}"`, t.at);
    p++;
    if (++terms > MAX_TERMS) throw new QueryError(`At most ${MAX_TERMS} terms`, t.at);
    const next = peek();
    if (t.t === 'word' && next?.t === 'op') {
      const field = t.v.toLowerCase() === 'body' ? 'resp.body' : t.v.toLowerCase();
      if (!KNOWN(field)) throw new QueryError(`Unknown field "${t.v}"`, t.at);
      p++;
      const op = next.v as Op;
      const val = peek();
      if (!val || (val.t !== 'word' && val.t !== 'str')) throw new QueryError(`"${t.v}${op}" needs a value`, next.at);
      p++;
      const node: QueryNode = { kind: 'term', field, op, value: val.v };
      if (op === ':' && val.t === 'word' && val.v === '*') return { ...node, exists: true };
      if (op === '~') {
        try {
          return { ...node, regex: safeRegex(val.v, 'i') };
        } catch (e) {
          throw new QueryError(`Regular expression: ${(e as Error).message}`, val.at);
        }
      }
      if (['>', '>=', '<', '<='].includes(op) && !NUMERIC.has(field)) throw new QueryError(`"${op}" compares numbers: use it with status, size or time`, next.at);
      if (['>', '>=', '<', '<='].includes(op) && !Number.isFinite(Number(val.v))) throw new QueryError(`"${val.v}" is not a number`, val.at);
      return node;
    }
    // A bare word or quoted text: searched in the URL.
    return { kind: 'term', field: 'url', op: ':', value: t.v };
  };
  const and = (): QueryNode => {
    const items = [term()];
    while (peek() && peek()!.t !== ')' && !kw('or')) {
      if (kw('and')) p++;
      items.push(term());
    }
    return items.length === 1 ? items[0]! : { kind: 'and', items };
  };
  const or = (): QueryNode => {
    const items = [and()];
    while (kw('or')) { p++; items.push(and()); }
    return items.length === 1 ? items[0]! : { kind: 'or', items };
  };
  const ast = or();
  if (p < toks.length) throw new QueryError(`Unexpected "${toks[p]!.v}"`, toks[p]!.at);
  return ast;
}

/** What a query looks at in one exchange. */
export interface QuerySubject {
  entry: HarEntry;
  /** Test user label, when the credential is named. */
  user: string | null;
}

const headerLines = (hs: { name: string; value: string }[]) => hs.map((h) => `${h.name}: ${h.value}`).join('\n');

function fieldValue(f: string, s: QuerySubject): string | number | undefined {
  const e = s.entry;
  const head = /^(req|resp)\.header\.(.+)$/.exec(f);
  if (head) {
    const hs = head[1] === 'req' ? e.request.headers : e.response.headers;
    const found = hs.filter((h) => h.name.toLowerCase() === head[2]!.toLowerCase());
    return found.length ? found.map((h) => h.value).join(', ') : undefined;
  }
  let path = '';
  let host = '';
  try {
    const u = new URL(e.request.url);
    path = u.pathname;
    host = u.hostname;
  } catch {
    // keep empty
  }
  switch (f) {
    case 'method': return e.request.method;
    case 'host': return host;
    case 'path': return path;
    case 'url': return e.request.url;
    case 'status': return e.response.status;
    case 'type': return e.response.content.mimeType ?? e.response.headers.find((h) => h.name.toLowerCase() === 'content-type')?.value;
    case 'user': return s.user ?? undefined;
    case 'size': return e.response.content.text?.length ?? 0;
    case 'time': return e.time;
    case 'req.body': return e.request.postData?.text;
    case 'resp.body': return e.response.content.text;
    case 'req.header': return headerLines(e.request.headers);
    case 'resp.header': return headerLines(e.response.headers);
    default: return undefined;
  }
}

function termHolds(t: Extract<QueryNode, { kind: 'term' }>, s: QuerySubject): boolean {
  const v = fieldValue(t.field, s);
  if (t.exists) return v !== undefined && v !== '';
  if (v === undefined) return t.op === '!=';
  if (t.regex) return t.regex.test(String(v));
  if (typeof v === 'number' || NUMERIC.has(t.field)) {
    const n = Number(v);
    const cls = /^([1-5])xx$/i.exec(t.value);
    if (cls && (t.op === ':' || t.op === '=')) return Math.floor(n / 100) === Number(cls[1]);
    if (cls && t.op === '!=') return Math.floor(n / 100) !== Number(cls[1]);
    const x = Number(t.value);
    switch (t.op) {
      case ':': case '=': return n === x;
      case '!=': return n !== x;
      case '>': return n > x;
      case '>=': return n >= x;
      case '<': return n < x;
      case '<=': return n <= x;
      default: return false;
    }
  }
  const a = v.toLowerCase();
  const b = t.value.toLowerCase();
  switch (t.op) {
    case ':': return a.includes(b);
    case '=': return a === b;
    case '!=': return a !== b;
    default: return false;
  }
}

export function matchQuery(node: QueryNode | null, s: QuerySubject): boolean {
  if (!node) return true;
  switch (node.kind) {
    case 'and': return node.items.every((x) => matchQuery(x, s));
    case 'or': return node.items.some((x) => matchQuery(x, s));
    case 'not': return !matchQuery(node.item, s);
    case 'term': return termHolds(node, s);
  }
}

/** Whether the query names a test user, so the caller only resolves users when needed. */
export function queryUsesUser(node: QueryNode | null): boolean {
  if (!node) return false;
  if (node.kind === 'term') return node.field === 'user';
  if (node.kind === 'not') return queryUsesUser(node.item);
  return node.items.some(queryUsesUser);
}

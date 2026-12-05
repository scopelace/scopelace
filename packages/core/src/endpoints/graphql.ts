import type { HarEntry } from '../har/schema.ts';
import { endpointOf, type EndpointKey } from './inventory.ts';

/**
 * GraphQL awareness. A GraphQL API sends every operation to one URL
 * (usually POST /graphql), so grouping by path would collapse the whole API
 * into a single endpoint. Each operation becomes its own endpoint instead:
 * `/graphql#query.invoice`, `/graphql#mutation.setUserRole`. The fragment
 * part never occurs in a real request path, so it cannot collide.
 */

export interface GraphqlOperation {
  type: 'query' | 'mutation' | 'subscription';
  /** The first root field, without its alias (`introspection` for __schema/__type). */
  field: string;
  /** How many root fields the request selects (aliases/batching make this large). */
  rootFields: number;
  name: string | null;
  variables: Record<string, unknown>;
}

// Each optional part takes its own trailing space: side by side, several \s* make a long blank run take minutes.
const OP = /^\s*(?:#[^\n]*\n\s*)*(?:(query|mutation|subscription)\b\s*)?(?:([_A-Za-z][_0-9A-Za-z]*)\s*)?(?:(\([^)]*\))\s*)?(?:@[^{]*)?\{/;

function documentOf(entry: HarEntry): { query: string; variables: unknown; operationName: unknown } | null {
  const path = new URL(entry.request.url).pathname;
  const looksGraphql = /graphql|gql/i.test(path);
  if (entry.request.method === 'GET') {
    const q = new URL(entry.request.url).searchParams.get('query');
    if (!q || !looksGraphql) return null;
    let variables: unknown = {};
    try {
      variables = JSON.parse(new URL(entry.request.url).searchParams.get('variables') ?? '{}');
    } catch {
      /* keep empty */
    }
    return { query: q, variables, operationName: null };
  }
  const text = entry.request.postData?.text;
  if (!text || !/^\s*[[{]/.test(text)) return null;
  try {
    const body = JSON.parse(text) as unknown;
    const first = (Array.isArray(body) ? body[0] : body) as Record<string, unknown> | undefined;
    if (!first || typeof first['query'] !== 'string') return null;
    if (!looksGraphql && !OP.test(first['query'])) return null;
    return { query: first['query'], variables: first['variables'] ?? {}, operationName: first['operationName'] };
  } catch {
    return null;
  }
}

/** Counts the root selections by walking braces; strings and comments are skipped. */
function rootFields(query: string, from: number): string[] {
  const out: string[] = [];
  let depth = 0;
  let i = from;
  let expectField = true;
  while (i < query.length) {
    const c = query[i]!;
    if (c === '"') {
      i++;
      while (i < query.length && query[i] !== '"') i += query[i] === '\\' ? 2 : 1;
    } else if (c === '#') {
      while (i < query.length && query[i] !== '\n') i++;
    } else if (c === '{') {
      depth++;
      if (depth === 1) expectField = true;
    } else if (c === '}') {
      depth--;
      if (depth === 0) break;
    } else if (c === '(') {
      let d = 1;
      i++;
      while (i < query.length && d > 0) {
        if (query[i] === '(') d++;
        else if (query[i] === ')') d--;
        else if (query[i] === '"') {
          i++;
          while (i < query.length && query[i] !== '"') i += query[i] === '\\' ? 2 : 1;
        }
        i++;
      }
      continue;
    } else if (depth === 1 && /[_A-Za-z]/.test(c)) {
      const m = /^([_A-Za-z][_0-9A-Za-z]*)(\s*:\s*([_A-Za-z][_0-9A-Za-z]*))?/.exec(query.slice(i))!;
      if (expectField && m[1] !== 'on' && !query.slice(Math.max(0, i - 3), i).includes('...')) out.push(m[3] ?? m[1]!);
      i += m[0].length;
      expectField = true;
      continue;
    }
    i++;
  }
  return out;
}

export function graphqlOperation(entry: HarEntry): GraphqlOperation | null {
  const doc = documentOf(entry);
  if (!doc) return null;
  const m = OP.exec(doc.query);
  if (!m) return null;
  const fields = rootFields(doc.query, m.index + m[0].length - 1);
  if (fields.length === 0) return null;
  const first = fields[0]!;
  return {
    type: (m[1] as GraphqlOperation['type'] | undefined) ?? 'query',
    field: first.startsWith('__') ? 'introspection' : first,
    rootFields: fields.length,
    name: typeof doc.operationName === 'string' ? doc.operationName : (m[2] ?? null),
    variables: doc.variables && typeof doc.variables === 'object' ? (doc.variables as Record<string, unknown>) : {},
  };
}

/** The endpoint an exchange belongs to: its path template, plus the GraphQL operation when there is one. */
export function endpointOfEntry(entry: HarEntry): EndpointKey {
  const ep = endpointOf(entry.request.method, entry.request.url);
  const op = graphqlOperation(entry);
  return op ? { ...ep, pathTemplate: `${ep.pathTemplate}#${op.type}.${op.field}` } : ep;
}

const ID_KEY = /^(id|.*Id|.*_id|.*ID)$/;

/** Object IDs a GraphQL request names: in its variables, or written inline as `id: "inv_5001"`. */
export function graphqlIdentifiers(entry: HarEntry): string[] {
  const doc = documentOf(entry);
  if (!doc) return [];
  const out = new Set<string>();
  const walk = (v: unknown, key: string, depth: number) => {
    if (depth > 4) return;
    if ((typeof v === 'string' || typeof v === 'number') && ID_KEY.test(key)) {
      const s = String(v);
      if (s.length >= 3 && s.length <= 80 && !s.startsWith('[REDACTED')) out.add(s);
    } else if (Array.isArray(v)) v.slice(0, 20).forEach((x) => walk(x, key, depth + 1));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k, depth + 1);
  };
  walk(doc.variables, '', 0);
  for (const m of doc.query.matchAll(/\b(id|\w+Id|\w+_id)\s*:\s*(?:"([^"]{3,80})"|(\d{3,20}))/g)) out.add(m[2] ?? m[3]!);
  return [...out];
}

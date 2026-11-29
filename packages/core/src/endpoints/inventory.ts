import type { HarEntry } from '../har/schema.ts';

/**
 * Groups concrete requests into endpoints: /api/orders/1001 and
 * /api/orders/1002 both become GET api.shoplab.test /api/orders/{id}.
 * Runs on redacted traffic, so masked values become {redacted}.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function templateSegment(segment: string): string {
  let s = segment;
  try {
    s = decodeURIComponent(segment);
  } catch {
    // keep raw
  }
  if (s.startsWith('[REDACTED:')) return '{redacted}';
  const ext = /^(.*?)(\.[a-z0-9]{1,5})$/i.exec(s);
  const [base, suffix] = ext && /^\d+$/.test(ext[1]!) ? [ext[1]!, ext[2]!] : [s, ''];
  if (/^\d+$/.test(base)) return `{id}${suffix}`;
  // Prefixed IDs: u-201, ord_1002, cus_9s6XKzkNRiz8i3 (a short type prefix, then digits or a long key).
  const pre = /^[a-z]{1,5}[-_]([A-Za-z0-9]{3,})$/.exec(base);
  if (pre && /\d/.test(pre[1]!) && (/^\d+$/.test(pre[1]!) || pre[1]!.length >= 8)) return `{id}${suffix}`;
  if (UUID.test(base)) return '{uuid}';
  if (/^\d{4}-\d{2}-\d{2}$/.test(base)) return '{date}';
  if (/^[0-9a-f]{16,}$/i.test(base)) return '{hex}';
  if (base.length >= 20 && /^[A-Za-z0-9_-]+$/.test(base) && /\d/.test(base) && /[A-Za-z]/.test(base)) {
    return '{token}';
  }
  return segment;
}

export function templatePath(path: string): string {
  if (path === '' || path === '/') return '/';
  return path.split('/').map((seg, i) => (i === 0 || seg === '' ? seg : templateSegment(seg))).join('/');
}

export interface EndpointKey {
  method: string;
  host: string;
  pathTemplate: string;
}

export function endpointOf(method: string, url: string): EndpointKey {
  const u = new URL(url);
  return { method: method.toUpperCase(), host: u.host, pathTemplate: templatePath(u.pathname) };
}

export interface ParamNames {
  query: string[];
  body: string[];
}

const MAX_DEPTH = 4;
const MAX_NAMES = 200;

function jsonKeys(node: unknown, prefix: string, depth: number, out: Set<string>): void {
  if (out.size >= MAX_NAMES || depth > MAX_DEPTH) return;
  if (Array.isArray(node)) {
    for (const item of node.slice(0, 5)) jsonKeys(item, `${prefix}[]`, depth + 1, out);
    return;
  }
  if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      const name = prefix ? `${prefix}.${k}` : k;
      out.add(name);
      jsonKeys(v, name, depth + 1, out);
    }
  }
}

/** Parameter names a request carries: query string and body (JSON or form). */
export function paramNames(entry: HarEntry): ParamNames {
  const query = [...new Set(new URL(entry.request.url).searchParams.keys())].sort();
  const body = new Set<string>();
  const post = entry.request.postData;
  if (post?.text) {
    if (/json/i.test(post.mimeType) || /^\s*[[{]/.test(post.text)) {
      try {
        jsonKeys(JSON.parse(post.text) as unknown, '', 0, body);
      } catch {
        // not JSON
      }
    } else if (/x-www-form-urlencoded/i.test(post.mimeType)) {
      for (const k of new URLSearchParams(post.text).keys()) body.add(k);
    }
  }
  return { query, body: [...body].sort() };
}

/** Does an endpoint act on one object? An ID in the path, or (GraphQL, JSON APIs) an id-like parameter. */
export function isObjectRoute(pathTemplate: string, params: string[] = []): boolean {
  return /\{(id|uuid|hex|token)\}/.test(pathTemplate) || (pathTemplate.includes('#') && params.some((p) => /(^|\.)(id|\w+Id|\w+_id)$/.test(p)));
}

/** Does an endpoint change state? By method, except GraphQL, where it is the operation type. */
export function changesState(method: string, pathTemplate: string): boolean {
  if (pathTemplate.includes('#query.')) return false;
  if (pathTemplate.includes('#mutation.')) return true;
  return !['GET', 'HEAD', 'OPTIONS'].includes(method);
}

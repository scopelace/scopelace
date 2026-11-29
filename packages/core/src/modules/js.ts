/*
 * Reads JavaScript the app already sent to the browser (stored, redacted
 * responses) for what it says about the API: paths and full URLs in
 * strings, the HTTP method when a call names one, other hosts it talks to,
 * masked secrets, source maps, and words worth a look (admin, debug…).
 * Text work only: nothing is fetched or executed.
 */

export interface JsEndpoint {
  method: string;
  /** Path as written, with ${…} template parts turned into {param}. */
  path: string;
  /** Host when the string was a full URL. */
  host: string | null;
}

export interface JsReport {
  endpoints: JsEndpoint[];
  hosts: string[];
  secrets: string[];
  sourceMap: string | null;
  keywords: string[];
}

const MAX_TEXT = 3_000_000;
const MAX_ENDPOINTS = 400;
const METHOD_CALL = /\.(get|post|put|patch|delete)\(\s*[`'"]([^`'"\s]{2,200})[`'"]/gi;
const METHOD_OPT = /[`'"](\/[^`'"\s]{1,200})[`'"][^;]{0,120}?method\s*:\s*[`'"](GET|POST|PUT|PATCH|DELETE)[`'"]/gi;
const STRING = /[`'"]((?:https?:\/\/[a-z0-9.-]+(?::\d+)?)?\/[a-zA-Z0-9_\-./{}$:?=&%~]{1,200})[`'"]/g;
const URL_HOST = /https?:\/\/([a-z0-9][a-z0-9.-]{1,250}\.[a-z]{2,24})(?::\d+)?/gi;
const KEYWORDS = /\b(admin|internal|debug|staging|beta|feature[_-]?flag|isAdmin|role|impersonat\w*|backdoor|secret|private|token|graphql|webhook|upload)\b/gi;
// Asset files, page routes made of words only, and common noise that are not API calls.
const NOT_API = /\.(png|jpe?g|gif|svg|webp|ico|css|woff2?|ttf|eot|map|mp4|webm|html?)(\?|$)|^\/\/|^\/(static|assets|img|images|fonts|media|icons)\//i;
const LOOKS_API = /(\/api\/|\/v\d+\/|\/graphql|\/rest\/|\/auth\/|\/oauth|\/admin|\/internal|\.json$|\.php$|\.aspx?$|\/rpc\/|\{[a-z]+\})/i;

/** `${id}` and :id become {id}; query strings are dropped. */
function tidy(raw: string): string {
  return raw
    .replace(/\$\{\s*([A-Za-z_$][\w$.]*)?[^}]*\}/g, (_m, n: string | undefined) => `{${(n ?? 'param').split('.').pop()}}`)
    .replace(/\/:([A-Za-z_]\w*)/g, '/{$1}')
    .split('?')[0]!
    .replace(/\/{2,}/g, '/');
}

export function analyzeJs(source: string): JsReport {
  const text = source.slice(0, MAX_TEXT);
  const found = new Map<string, JsEndpoint>();
  const add = (method: string, raw: string) => {
    let host: string | null = null;
    let path = raw;
    const full = /^https?:\/\/([^/]+)(\/.*)?$/i.exec(raw);
    if (full) {
      host = full[1]!.toLowerCase();
      path = full[2] ?? '/';
    }
    if (!path.startsWith('/') || NOT_API.test(path)) return;
    path = tidy(path);
    if (path.length < 2) return;
    // Bare strings count only when they look like an API path; method calls and full URLs always count.
    const key = `${host ?? ''} ${path}`;
    const prev = found.get(key);
    if (!prev || (prev.method === 'GET' && method !== 'GET')) found.set(key, { method, path, host });
  };
  for (const m of text.matchAll(METHOD_CALL)) add(m[1]!.toUpperCase(), m[2]!);
  for (const m of text.matchAll(METHOD_OPT)) add(m[2]!.toUpperCase(), m[1]!);
  for (const m of text.matchAll(STRING)) {
    const raw = m[1]!;
    if (/^https?:/i.test(raw) || LOOKS_API.test(raw)) add('GET', raw);
    if (found.size >= MAX_ENDPOINTS) break;
  }
  const hosts = new Set<string>();
  for (const m of text.matchAll(URL_HOST)) {
    const h = m[1]!.toLowerCase();
    if (!/(w3\.org|reactjs\.org|mozilla\.org|github\.com\/[a-z]+\/[a-z]+\/issues|schema\.org)$/.test(h)) hosts.add(h);
    if (hosts.size > 200) break;
  }
  const secrets = [...new Set([...text.matchAll(/\[REDACTED:[a-z0-9-]+:[0-9a-f]{8}\]/g)].map((m) => m[0]))].slice(0, 50);
  const sourceMap = /\/[/*][#@]\s*sourceMappingURL=([^\s*]+)/.exec(text)?.[1] ?? null;
  const keywords = [...new Set([...text.matchAll(KEYWORDS)].map((m) => m[1]!.toLowerCase()))].sort();
  return { endpoints: [...found.values()].slice(0, MAX_ENDPOINTS), hosts: [...hosts].sort(), secrets, sourceMap: sourceMap && !sourceMap.startsWith('data:') ? sourceMap : sourceMap ? '(inline)' : null, keywords };
}

export const isJavaScript = (url: string, mime: string | undefined) => /javascript|ecmascript/i.test(mime ?? '') || /\.m?js(\?|$)/i.test(url);

/**
 * One name for every build of the same script: bundlers put a content hash in
 * the file name (main.3f9a1c2b.js, app-BkX9z1Qe.js, chunk.8d2e.js?v=12), so
 * versions of one bundle only match once the hash and the query are gone.
 */
export function bundleName(url: string): string {
  const path = (() => {
    try {
      const u = new URL(url);
      return `${u.host}${u.pathname}`;
    } catch {
      return url.split(/[?#]/)[0]!;
    }
  })();
  return path
    .replace(/([.\-_])[A-Za-z0-9_-]{6,}(?=\.(?:m?js|cjs)$)/, (m, sep: string) => (/\d/.test(m) || /[A-Z]/.test(m.slice(1)) ? `${sep}*` : m))
    .replace(/\/[0-9a-f]{8,}\//gi, '/*/');
}

/** Routes one version of a script names that the previous one did not, and the ones it dropped. */
export function routeChanges(previous: JsEndpoint[], current: JsEndpoint[]): { added: JsEndpoint[]; removed: JsEndpoint[] } {
  const key = (e: JsEndpoint) => `${e.host ?? ''} ${e.method} ${e.path}`;
  const before = new Set(previous.map(key));
  const now = new Set(current.map(key));
  return { added: current.filter((e) => !before.has(key(e))), removed: previous.filter((e) => !now.has(key(e))) };
}

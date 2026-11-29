// Which captured requests the extension may send: only hosts you list, minus
// exclusions, never ScopeLace itself. Pure functions, tested with node --test.

/** "shop.example.com", "*.example.com", "127.0.0.1:4200", "example.com/api/" (path prefix). */
export function parsePatterns(text) {
  return String(text ?? '')
    .split(/[\s,]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .map((p) => {
      const slash = p.indexOf('/');
      const hostPart = slash === -1 ? p : p.slice(0, slash);
      const path = slash === -1 ? '' : p.slice(slash);
      const wildcard = hostPart.startsWith('*.');
      return { host: wildcard ? hostPart.slice(2) : hostPart, wildcard, path };
    });
}

function hostMatches(p, host, hostPort) {
  const target = p.host.includes(':') ? hostPort : host;
  return p.wildcard ? target === p.host || target.endsWith(`.${p.host}`) : target === p.host;
}

export function inScope(url, include, exclude = [], scopelaceOrigin = '') {
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (!/^https?:$/.test(u.protocol)) return false;
  if (scopelaceOrigin && u.origin === scopelaceOrigin) return false;
  const host = u.hostname.toLowerCase();
  const hostPort = u.host.toLowerCase();
  const path = u.pathname.toLowerCase();
  const hit = (p) => hostMatches(p, host, hostPort) && (!p.path || path.startsWith(p.path));
  if (!include.some(hit)) return false;
  return !exclude.some(hit);
}

/** A HAR document for one batch. */
export function harOf(entries, version) {
  return { log: { version: '1.2', creator: { name: 'ScopeLace Recorder', version }, entries } };
}

// Noise kinds, the same rules as ScopeLace's capture filters (packages/core/src/scope/capture.ts;
// a core test checks the two agree). JavaScript and HTML are never noise.
const STATIC_EXT = /\.(png|jpe?g|gif|webp|avif|ico|bmp|svg|woff2?|ttf|otf|eot|css|mp4|webm|mp3|ogg|wav|m4a|mov)$/i;
const STATIC_MIME = /^(image|font|audio|video)\/|^text\/css\b|^application\/(font|x-font|vnd\.ms-fontobject)/i;
export const TELEMETRY_HOSTS = [
  'google-analytics.com', 'analytics.google.com', 'googletagmanager.com', 'doubleclick.net', 'googlesyndication.com',
  'stats.g.doubleclick.net', 'connect.facebook.net', 'segment.io', 'segment.com', 'mixpanel.com', 'amplitude.com',
  'hotjar.com', 'hotjar.io', 'clarity.ms', 'fullstory.com', 'heap.io', 'heapanalytics.com', 'nr-data.net',
  'browser-intake-datadoghq.com', 'browser-intake-datadoghq.eu', 'plausible.io', 'cloudflareinsights.com',
];
const TELEMETRY_PATH = /^\/(collect|g\/collect|j\/collect|beacon|_vercel\/insights|cdn-cgi\/rum)(\/|$)/i;
const headerOf = (hs, n) => (hs ?? []).find((h) => h.name.toLowerCase() === n)?.value;

/** "static", "telemetry", "preflight" or null for application traffic. */
export function noiseKind(entry) {
  let u;
  try {
    u = new URL(entry.request.url);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  if (TELEMETRY_HOSTS.some((t) => host === t || host.endsWith(`.${t}`)) || TELEMETRY_PATH.test(u.pathname)) return 'telemetry';
  const method = String(entry.request.method).toUpperCase();
  if (method === 'OPTIONS' && headerOf(entry.request.headers, 'access-control-request-method')) return 'preflight';
  if (method !== 'GET' && method !== 'HEAD') return null;
  const mime = entry.response?.content?.mimeType ?? headerOf(entry.response?.headers, 'content-type') ?? '';
  if (/javascript|html|json|xml/i.test(mime)) return null;
  if (STATIC_MIME.test(mime) || STATIC_EXT.test(u.pathname)) return 'static';
  return null;
}

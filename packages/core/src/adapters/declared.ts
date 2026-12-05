import { type Contract, operationContract } from './contract.ts';
import { parse as parseYaml } from 'yaml';

/**
 * Declared API surface: what documentation or collections say exists.
 * Compared with observed traffic, not mixed into it.
 */

export interface DeclaredEndpoint {
  method: string;
  /** Host with port when not default; null when the source does not say. */
  host: string | null;
  pathTemplate: string;
  source: 'openapi' | 'postman' | 'insomnia' | 'bruno' | 'curl' | 'archive' | 'js';
  summary?: string;
  /** OpenAPI only: the documented answer per status, to check stored answers against. */
  contract?: Contract;
}

const METHODS = ['get', 'put', 'post', 'delete', 'patch', 'head', 'options'];

/** "{orderId}", ":id", "{{id}}", "{id}" all compare equal. */
export function surfaceKey(method: string, pathTemplate: string): string {
  const path = pathTemplate
    .replace(/\{\{[^{}]+\}\}|\{[^{}]+\}|(?<=\/):[A-Za-z_][\w-]*/g, '{}')
    .replace(/(?<!\/)\/+$/, '') || '/';
  return `${method.toUpperCase()} ${path}`;
}

const hostOf = (url: string | undefined): string | null => {
  if (!url || /\{\{|\{/.test(url.split('/')[2] ?? '')) return null;
  try {
    return new URL(url).host || null;
  } catch {
    return null;
  }
};

export function looksLikeOpenApi(text: string): boolean {
  return /^\s*[{]?[\s\S]{0,400}["']?(openapi|swagger)["']?\s*:/m.test(text.slice(0, 2000));
}

export function parseOpenApi(text: string): DeclaredEndpoint[] {
  const doc = (text.trim().startsWith('{') ? JSON.parse(text) : parseYaml(text, { maxAliasCount: 50 })) as Record<string, unknown>;
  if (!doc || typeof doc !== 'object' || !doc.paths) throw new Error('Not an OpenAPI or Swagger document');
  let host: string | null;
  let base = '';
  if (doc.swagger) {
    host = typeof doc.host === 'string' ? doc.host : null;
    base = typeof doc.basePath === 'string' ? doc.basePath.replace(/\/$/, '') : '';
  } else {
    const server = (doc.servers as { url?: string }[] | undefined)?.[0]?.url;
    host = hostOf(server);
    if (server) {
      try {
        base = new URL(server, 'http://placeholder.invalid').pathname.replace(/\/$/, '');
      } catch {
        base = '';
      }
    }
  }
  const out: DeclaredEndpoint[] = [];
  for (const [path, ops] of Object.entries(doc.paths as Record<string, Record<string, { summary?: string }>>)) {
    for (const m of METHODS) {
      const op = ops?.[m];
      if (!op) continue;
      const contract = operationContract(doc, op as Record<string, unknown>);
      out.push({ method: m.toUpperCase(), host, pathTemplate: `${base}${path}`, source: 'openapi', ...(op.summary && { summary: String(op.summary).slice(0, 200) }), ...(contract && { contract }) });
    }
  }
  return out;
}

export function looksLikePostman(text: string): boolean {
  return /schema\.getpostman\.com|"_postman_id"/.test(text.slice(0, 4000));
}

interface PmItem {
  name?: string;
  item?: PmItem[];
  request?: { method?: string; url?: string | { raw?: string; host?: string[]; path?: string[] } };
}

export function parsePostman(text: string): DeclaredEndpoint[] {
  const doc = JSON.parse(text) as { item?: PmItem[] };
  const out: DeclaredEndpoint[] = [];
  const walk = (items: PmItem[] = [], depth = 0) => {
    if (depth > 20) return;
    for (const it of items) {
      if (it.item) walk(it.item, depth + 1);
      const r = it.request;
      if (!r) continue;
      const raw = typeof r.url === 'string' ? r.url : (r.url?.raw ?? '');
      const pathFromParts = typeof r.url === 'object' && r.url?.path ? `/${r.url.path.join('/')}` : undefined;
      let path = pathFromParts;
      if (!path) {
        const m = /^(?:\{\{[^}]+\}\}|[a-z]+:\/\/[^/]+)?(\/[^?#]*)?/i.exec(raw);
        path = m?.[1] ?? '/';
      }
      out.push({ method: (r.method ?? 'GET').toUpperCase(), host: hostOf(raw), pathTemplate: path.split('?')[0]!, source: 'postman', ...(it.name && { summary: it.name.slice(0, 200) }) });
    }
  };
  walk(doc.item);
  return out;
}

/** Insomnia export (v4 JSON): resources of type "request". */
export function looksLikeInsomnia(text: string): boolean {
  const head = text.slice(0, 4000);
  return /"__export_format"\s*:\s*4/.test(head) && /"_type"\s*:\s*"export"/.test(head);
}

export function parseInsomnia(text: string): DeclaredEndpoint[] {
  const doc = JSON.parse(text) as { resources?: { _type?: string; method?: string; url?: string; name?: string }[] };
  const out: DeclaredEndpoint[] = [];
  for (const r of (doc.resources ?? []).slice(0, 20000)) {
    if (r?._type !== 'request' || typeof r.url !== 'string') continue;
    // {{ _.base_url }}/api/x, https://host/api/x or /api/x
    const m = /^(?:\{\{[^}]+\}\}|[a-z]+:\/\/[^/]+)?(\/[^?#]*)?/i.exec(r.url.trim());
    out.push({ method: (r.method ?? 'GET').toUpperCase(), host: hostOf(r.url), pathTemplate: (m?.[1] ?? '/').split('?')[0]!, source: 'insomnia', ...(r.name && { summary: String(r.name).slice(0, 200) }) });
  }
  return out;
}

/** Bruno collection export (JSON): nested items of type "http-request" or "graphql-request". */
export function looksLikeBruno(text: string): boolean {
  const head = text.slice(0, 20000);
  return head.trimStart().startsWith('{') && /"items"\s*:/.test(head) && /"type"\s*:\s*"(http|graphql)-request"/.test(head) && !/"_postman_id"|"__export_format"/.test(head);
}

interface BruItem { type?: string; name?: string; items?: BruItem[]; request?: { method?: string; url?: string } }

export function parseBruno(text: string): DeclaredEndpoint[] {
  const doc = JSON.parse(text) as { items?: BruItem[] };
  const out: DeclaredEndpoint[] = [];
  const walk = (items: BruItem[] = [], depth = 0) => {
    if (depth > 20) return;
    for (const it of items.slice(0, 20000)) {
      if (out.length >= 20000) return;
      if (Array.isArray(it?.items)) walk(it.items, depth + 1);
      if ((it?.type !== 'http-request' && it?.type !== 'graphql-request') || typeof it.request?.url !== 'string') continue;
      const url = it.request.url.trim();
      // {{baseUrl}}/api/x, https://host/api/x or /api/x
      const m = /^(?:\{\{[^}]+\}\}|[a-z]+:\/\/[^/]+)?(\/[^?#]*)?/i.exec(url);
      out.push({ method: (it.request.method ?? (it.type === 'graphql-request' ? 'POST' : 'GET')).toUpperCase(), host: hostOf(url), pathTemplate: (m?.[1] ?? '/').split('?')[0]!, source: 'bruno', ...(it.name && { summary: String(it.name).slice(0, 200) }) });
    }
  };
  walk(doc.items);
  return out;
}

/** Shell-style tokens; enough for the curl commands browsers copy. */
function tokenize(cmd: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: string | null = null;
  let has = false;
  const s = cmd.replace(/\\\r?\n/g, ' ');
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (quote) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"' && i + 1 < s.length) cur += s[++i];
      else cur += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      has = true;
    } else if (/\s/.test(c)) {
      if (cur || has) out.push(cur);
      cur = '';
      has = false;
    } else if (c === '\\' && i + 1 < s.length) {
      cur += s[++i];
    } else {
      cur += c;
    }
  }
  if (cur || has) out.push(cur);
  return out;
}

export function looksLikeCurl(text: string): boolean {
  return /^\s*curl\s/m.test(text.slice(0, 2000));
}

export function parseCurl(text: string): DeclaredEndpoint[] {
  const commands = text.split(/\n(?=\s*curl\s)/).filter((c) => /^\s*curl\s/.test(c));
  return commands.map((c) => {
    const t = tokenize(c).slice(1);
    let method: string | undefined;
    let url = '';
    let hasData = false;
    for (let i = 0; i < t.length; i++) {
      const a = t[i]!;
      if (a === '-X' || a === '--request') method = t[++i];
      else if (/^-(d|-data(-raw|-binary|-urlencode)?|F|-form)$/.test(a)) {
        hasData = true;
        i++;
      } else if (/^-(H|-header|A|-user-agent|b|-cookie|u|-user|e|-referer|o|-output)$/.test(a)) i++;
      else if (!a.startsWith('-') && !url) url = a;
      else if (a === '--url') url = t[++i] ?? '';
    }
    const u = new URL(url);
    return { method: (method ?? (hasData ? 'POST' : 'GET')).toUpperCase(), host: u.host, pathTemplate: u.pathname, source: 'curl' as const };
  });
}

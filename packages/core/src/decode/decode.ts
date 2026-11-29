/*
 * Unwraps the layers a value was encoded with (URL, base64, base64url, hex,
 * JWT, HTML entities, \u escapes), one step at a time, and says what the
 * result looks like. Object IDs are often hidden this way (an "opaque" ID
 * that is base64 of "user:1002"); seeing the plain value is the first step
 * of an access-control (IDOR) check. Pure functions: nothing is sent.
 */

export type Encoding = 'url' | 'base64' | 'base64url' | 'hex' | 'jwt' | 'html' | 'unicode';

export interface DecodeStep {
  encoding: Encoding;
  output: string;
}

export interface IdHint {
  /** What the plain value looks like. */
  kind: 'number' | 'prefixed-number' | 'uuid' | 'json-id' | 'email';
  /** The ID part found inside it, e.g. "1002" in "user:1002". */
  value: string;
  /** Plain neighbours to try as another user (only numbers get them). */
  neighbours: string[];
}

export interface DecodeResult {
  input: string;
  steps: DecodeStep[];
  /** The innermost value reached. */
  plain: string;
  hint: IdHint | null;
  /** The same encoding chain applied to each neighbour, ready to paste into a request. */
  reencoded: { plain: string; encoded: string }[];
}

const MAX_INPUT = 20_000;
const MAX_STEPS = 6;

const printable = (s: string) => s.length > 0 && /^[\t\n\r\x20-\x7e\u00a0-\uffff]*$/.test(s) && !/\ufffd/.test(s);

function b64ToText(s: string, url: boolean): string | null {
  let t = s.trim();
  if (url) t = t.replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(t) || t.length < 4) return null;
  t = t.padEnd(t.length + ((4 - (t.length % 4)) % 4), '=');
  try {
    const bytes = Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
    const out = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return printable(out) ? out : null;
  } catch {
    return null;
  }
}

function textToB64(s: string, url: boolean): string {
  const bin = Array.from(new TextEncoder().encode(s), (b) => String.fromCharCode(b)).join('');
  const b = btoa(bin);
  return url ? b.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : b;
}

/** One layer off, or null when none applies. Order matters: the most specific first. */
function peel(s: string): DecodeStep | null {
  const t = s.trim();
  // JWT: header.payload[.signature], header and payload base64url JSON.
  const jwt = /^(eyJ[A-Za-z0-9_-]+)\.(eyJ[A-Za-z0-9_-]+)\.?([A-Za-z0-9_-]*)$/.exec(t);
  if (jwt) {
    const h = b64ToText(jwt[1]!, true);
    const p = b64ToText(jwt[2]!, true);
    if (h && p) return { encoding: 'jwt', output: `${pretty(h)}\n.\n${pretty(p)}` };
  }
  if (/%[0-9a-f]{2}/i.test(t)) {
    try {
      const out = decodeURIComponent(t.replace(/\+/g, ' '));
      if (out !== t) return { encoding: 'url', output: out };
    } catch {
      // not valid percent-encoding
    }
  }
  if (/&(#\d+|#x[0-9a-f]+|amp|lt|gt|quot|apos);/i.test(t)) {
    const out = t
      .replace(/&#x([0-9a-f]+);/gi, (_m, h: string) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_m, d: string) => String.fromCodePoint(Number(d)))
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
    if (out !== t) return { encoding: 'html', output: out };
  }
  if (/\\u[0-9a-f]{4}/i.test(t)) {
    const out = t.replace(/\\u([0-9a-f]{4})/gi, (_m, h: string) => String.fromCharCode(parseInt(h, 16)));
    if (out !== t) return { encoding: 'unicode', output: out };
  }
  // Hex: even length, only hex digits, and not a plain decimal number.
  if (/^(?:[0-9a-f]{2}){2,}$/i.test(t) && !/^\d+$/.test(t)) {
    const bytes = new Uint8Array(t.length / 2);
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(t.slice(i * 2, i * 2 + 2), 16);
    try {
      const out = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      if (printable(out) && /[a-z0-9]/i.test(out)) return { encoding: 'hex', output: out };
    } catch {
      // not text
    }
  }
  // base64 / base64url. Plain words and numbers also match the alphabet, so ask for a believable result.
  if (t.length >= 4 && !/^\d+$/.test(t)) {
    const url = /[-_]/.test(t);
    const out = b64ToText(t, url);
    if (out && /[\w]/.test(out) && out.replace(/[^\x20-\x7e]/g, '').length >= out.length * 0.9) return { encoding: url ? 'base64url' : 'base64', output: out };
  }
  return null;
}

function pretty(json: string): string {
  try {
    return JSON.stringify(JSON.parse(json), null, 2);
  } catch {
    return json;
  }
}

/** What the plain value looks like, and the ID inside it. */
export function idHint(plain: string): IdHint | null {
  const t = plain.trim();
  const around = (n: string) => {
    const v = BigInt(n);
    return [v - 1n, v + 1n, v + 2n].filter((x) => x >= 0n).map(String);
  };
  if (/^\d{1,18}$/.test(t)) return { kind: 'number', value: t, neighbours: around(t) };
  const pre = /^([A-Za-z][\w.-]{0,40})([:/_#|=-])(\d{1,18})$/.exec(t);
  if (pre) return { kind: 'prefixed-number', value: pre[3]!, neighbours: around(pre[3]!).map((n) => `${pre[1]}${pre[2]}${n}`) };
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(t)) return { kind: 'uuid', value: t, neighbours: [] };
  if (/^[^\s@]{1,64}@[^\s@]{1,255}$/.test(t)) return { kind: 'email', value: t, neighbours: [] };
  if (t.startsWith('{')) {
    try {
      const o = JSON.parse(t) as Record<string, unknown>;
      const key = Object.keys(o).find((k) => /^(id|.*_id|.*Id|uid|user|account|owner|sub)$/.test(k) && (typeof o[k] === 'number' || typeof o[k] === 'string'));
      if (key) {
        const v = String(o[key]);
        const neighbours = /^\d{1,18}$/.test(v)
          ? around(v).map((n) => JSON.stringify({ ...o, [key]: typeof o[key] === 'number' ? Number(n) : n }))
          : [];
        return { kind: 'json-id', value: `${key}=${v}`, neighbours };
      }
    } catch {
      // not JSON
    }
  }
  return null;
}

/** Applies an encoding chain (outermost first, as decoded) back onto a plain value. */
export function encodeChain(plain: string, steps: Encoding[]): string | null {
  let s = plain;
  for (const e of [...steps].reverse()) {
    if (e === 'url') s = encodeURIComponent(s);
    else if (e === 'base64') s = textToB64(s, false);
    else if (e === 'base64url') s = textToB64(s, true);
    else if (e === 'hex') s = Array.from(new TextEncoder().encode(s), (b) => b.toString(16).padStart(2, '0')).join('');
    else return null; // JWTs are signed and entities/escapes are not used for IDs: no re-encoding.
  }
  return s;
}

/** Peels every layer it can and reports what is underneath. */
export function smartDecode(input: string): DecodeResult {
  const text = input.slice(0, MAX_INPUT);
  const steps: DecodeStep[] = [];
  let cur = text;
  for (let i = 0; i < MAX_STEPS; i++) {
    const step = peel(cur);
    if (!step || step.output === cur) break;
    steps.push(step);
    cur = step.output;
    if (step.encoding === 'jwt') break;
  }
  const hint = steps.length > 0 && steps.at(-1)!.encoding !== 'jwt' ? idHint(cur) : null;
  const chain = steps.map((s) => s.encoding);
  const reencoded = (hint?.neighbours ?? [])
    .map((n) => ({ plain: n, encoded: encodeChain(n, chain) }))
    .filter((x): x is { plain: string; encoded: string } => x.encoded !== null);
  return { input: text, steps, plain: cur, hint, reencoded };
}

export interface EncodedIdSighting {
  /** Where it was seen: "path", "query <name>" or "json <key>". */
  where: string;
  raw: string;
  decoded: string;
  chain: Encoding[];
  hint: IdHint;
}

const CANDIDATE = /^[A-Za-z0-9+/_%=-]{4,200}$/;

/**
 * Encoded IDs in a URL and a JSON body: path segments, query values and
 * string values whose decoded form looks like an ID. Masked values
 * ([REDACTED:…]) never match.
 */
export function findEncodedIds(url: string, body?: string): EncodedIdSighting[] {
  const out: EncodedIdSighting[] = [];
  const check = (where: string, raw: string) => {
    if (!CANDIDATE.test(raw) || raw.includes('REDACTED')) return;
    const r = smartDecode(raw);
    if (!r.hint || r.steps.length === 0) return;
    out.push({ where, raw, decoded: r.plain, chain: r.steps.map((s) => s.encoding), hint: r.hint });
  };
  try {
    const u = new URL(url);
    for (const seg of u.pathname.split('/')) if (seg) check('path', seg);
    for (const [k, v] of u.searchParams) check(`query ${k}`, v);
  } catch {
    // not a URL
  }
  if (body && body.length < 200_000 && /^\s*[[{]/.test(body)) {
    try {
      const walk = (v: unknown, key: string, depth: number) => {
        if (depth > 6 || out.length > 50) return;
        if (typeof v === 'string') check(`json ${key}`, v);
        else if (Array.isArray(v)) v.slice(0, 50).forEach((x) => walk(x, key, depth + 1));
        else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v).slice(0, 100)) walk(x, k, depth + 1);
      };
      walk(JSON.parse(body), '', 0);
    } catch {
      // not JSON
    }
  }
  return out;
}

import { createHmac } from 'node:crypto';
import type { HarEntry } from '../har/schema.ts';

/**
 * Masks secrets and personal data in captured traffic before it is stored,
 * shown to a model, or sent anywhere.
 *
 * Each masked value becomes `[REDACTED:<kind>:<fingerprint>]`. The fingerprint
 * is an HMAC under a per-installation key, so:
 * - the same token on two requests gets the same fingerprint, which lets the
 *   graphs show "these endpoints share a session";
 * - without the key, a fingerprint cannot be brute-forced back into a weak
 *   secret such as a password.
 *
 * Structure that teaches something is kept: header and cookie names, the
 * Authorization scheme, Set-Cookie attributes (HttpOnly, Secure, SameSite),
 * query parameter names and JSON keys.
 */

export interface Redactor {
  value(kind: string, secret: string): string;
  headers<T extends { name: string; value: string }>(headers: T[]): T[];
  url(url: string): string;
  text(text: string, mimeType?: string): string;
  entry(entry: HarEntry): HarEntry;
}

/** Header names whose whole value is secret (lower-case). */
const SECRET_HEADERS = new Set([
  'authorization',
  'proxy-authorization',
  'x-api-key',
  'api-key',
  'x-auth-token',
  'x-access-token',
  'x-refresh-token',
  'x-csrf-token',
  'x-xsrf-token',
  'csrf-token',
  'x-amz-security-token',
  'x-goog-api-key',
  'x-session-id',
  'x-session-token',
]);

/** Field and parameter names whose value is secret. */
const SECRET_KEY_SOURCE =
  '(?:pass(?:word|wd|phrase)?|pwd|new_?password|old_?password|secret|client_?secret|(?:access|refresh|id|auth|bearer|session|csrf|xsrf)_?token|token|api_?key|apikey|auth|authorization|auth_?code|authorization_?code|session_?(?:id)?|sid|csrf|xsrf|otp|totp|mfa_?code|pin|ssn|credit_?card|card_?number|cc_?number|cvv|cvc|private_?key|signature|sig|x-amz-signature|account_?key|shared_?access_?key|(?:aws_?)?secret_?access_?key|client_?key|phone|phone_?number|mobile|date_?of_?birth|dob|iban)';
const SECRET_KEY = new RegExp(`^${SECRET_KEY_SOURCE}$`, 'i');
/**
 * `secret_key=value` or `"secret_key": "value"` inside free text. Only known
 * secret names are matched, so an ordinary key can never swallow the text
 * that follows it ("debug: client_secret=...").
 */
const SECRET_ASSIGNMENT = new RegExp(
  `(["']?)(?<![A-Za-z0-9_-])(${SECRET_KEY_SOURCE})\\1(\\s*[:=]\\s*)(["']?)([^"'\\s&,;}]+)\\4`,
  'gi',
);

/** Patterns found anywhere in free text. Order matters: specific first. */
const TEXT_PATTERNS: [kind: string, re: RegExp][] = [
  ['private-key', /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g],
  ['jwt', /\beyJ[A-Za-z0-9_-]{5,}\.eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g],
  ['aws-key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g],
  // An Azure storage account key (88 base64 characters), as in AccountKey=… connection strings.
  ['azure-storage-key', /(?<=AccountKey=)[A-Za-z0-9+/]{86}==/g],
  ['github-token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/g],
  ['slack-token', /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g],
  ['api-key', /\b(?:sk-ant-[A-Za-z0-9_-]{20,}|sk-(?:proj-)?[A-Za-z0-9_-]{32,}|AIza[0-9A-Za-z_-]{35}|[rs]k_(?:live|test)_[0-9a-zA-Z]{20,})/g],
  ['twilio-key', /\bSK[0-9a-fA-F]{32}\b/g],
  ['huggingface-token', /\bhf_[A-Za-z0-9]{30,}\b/g],
  ['mailgun-key', /\bkey-[0-9a-f]{32}\b/g],
  ['google-refresh-token', /\b1\/\/0[0-9A-Za-z_-]{30,}/g],
  // A US social security number only where it is labelled as one: bare 3-2-4 digits are too common to mask.
  ['ssn', /(?<=\b(?:SSN|social security(?: number)?)\W{0,3})\d{3}-\d{2}-\d{4}\b/gi],
  ['gitlab-token', /\bglpat-[A-Za-z0-9_-]{20,}\b/g],
  ['npm-token', /\bnpm_[A-Za-z0-9]{36}\b/g],
  ['pypi-token', /\bpypi-AgEIcHlwaS5vcmc[A-Za-z0-9_-]{50,}/g],
  ['sendgrid-key', /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/g],
  ['shopify-token', /\bshp(?:at|ca|pa|ss)_[a-fA-F0-9]{32}\b/g],
  ['digitalocean-token', /\bdo[opr]_v1_[a-f0-9]{64}\b/g],
  ['square-token', /\bsq0(?:atp|csp)-[0-9A-Za-z_-]{22,43}\b/g],
  ['google-oauth', /\bya29\.[0-9A-Za-z_-]{30,}/g],
  ['scopelace-key', /\bsli_[A-Za-z0-9_-]{32,}/g],
  ['webhook-url', /https:\/\/(?:hooks\.slack\.com\/services\/[A-Za-z0-9/]{20,}|(?:discord|discordapp)\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]{30,})/g],
  ['bearer', /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/g],
  ['email', /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g],
];

/**
 * GraphQL documents name secrets without holding them: `password: $password`
 * passes a variable (its value sits in "variables", masked there), and
 * `$password: String!` declares a type. Neither is a secret, and masking them
 * broke the query (and with it the per-operation endpoint). Literal values,
 * quoted or not, are still masked.
 */
function graphqlNotSecret(all: string, offset: number, quote: string, valueQuote: string, v: string): boolean {
  if (quote || valueQuote) return false;
  if (/^\$[_A-Za-z][_0-9A-Za-z]*\)?$/.test(v)) return true;
  return all[offset - 1] === '$' && /^\[?(String|ID|Int|Float|Boolean|[A-Z][A-Za-z0-9]*Input)!?\]?!?\)?$/.test(v);
}

/** IBAN-shaped text; masked only when the ISO 13616 check digits are right. */
const IBAN = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g;
function ibanValid(raw: string): boolean {
  const s = raw.replace(/ /g, '');
  if (s.length < 15 || s.length > 34) return false;
  const moved = (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let r = 0;
  for (const d of moved) r = (r * 10 + Number(d)) % 97;
  return r === 1;
}

const CARD = /\b(?:\d[ -]?){13,19}\b/g;

function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

/** A secret's kind by its shape, so a JWT in a JSON field is still labelled jwt. */
const kindOfValue = (v: string, fallback: string) => (/^eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\./.test(v) ? 'jwt' : fallback);

const isMarker = (s: string) => s.startsWith('[REDACTED:') || /^%5BREDACTED%3A/i.test(s);
const ENCODED_MARKER = /%5BREDACTED%3A([a-z-]+)(?:%3A([0-9a-f]{8}))?%5D/gi;
const unencodeMarkers = (s: string) =>
  s.replace(ENCODED_MARKER, (_m, kind: string, fp?: string) => `[REDACTED:${kind}${fp ? `:${fp}` : ''}]`);

export function createRedactor(options: {
  fingerprintKey: Uint8Array | string;
  /** Told each marker and the value it replaced (only used in memory, to put a value back for a replay). */
  onMask?: (marker: string, secret: string) => void;
}): Redactor {
  if (options.fingerprintKey.length < 16) {
    throw new Error('fingerprintKey must be at least 16 bytes');
  }
  const key = options.fingerprintKey;

  const value = (kind: string, secret: string): string => {
    if (isMarker(secret)) return secret;
    const fp = createHmac('sha256', key).update(secret).digest('hex').slice(0, 8);
    const marker = `[REDACTED:${kind}:${fp}]`;
    options.onMask?.(marker, secret);
    return marker;
  };

  const text = (input: string, mimeType = ''): string => {
    let out = input;
    if (/json/i.test(mimeType) || /^\s*[[{]/.test(out)) {
      try {
        const parsed = JSON.parse(out) as unknown;
        const red = redactJson(parsed);
        // Keep the original bytes (formatting is evidence) unless something changed.
        if (JSON.stringify(red) !== JSON.stringify(parsed)) out = JSON.stringify(red);
      } catch {
        // Not JSON after all: fall through to text rules.
      }
    }
    if (/x-www-form-urlencoded/i.test(mimeType)) out = redactForm(out);
    for (const [kind, re] of TEXT_PATTERNS) {
      out = out.replace(re, (match: string, scheme?: string) =>
        kind === 'bearer' && scheme
          ? `${scheme} ${value(scheme === 'Basic' ? 'basic' : 'token', match.slice(scheme.length + 1))}`
          : value(kind, match),
      );
    }
    out = out.replace(CARD, (match) => {
      const digits = match.replace(/\D/g, '');
      return digits.length >= 13 && luhn(digits) ? value('card', digits) : match;
    });
    out = out.replace(IBAN, (match) => (ibanValid(match) ? value('iban', match.replace(/ /g, '')) : match));
    // Secret keys written as key=value or "key": "value" in plain text.
    out = out.replace(
      SECRET_ASSIGNMENT,
      (whole, q: string, k: string, sep: string, vq: string, v: string, offset: number, all: string) =>
        // Already masked, or the "kind:fingerprint" inside an existing marker: leave it, so redaction is idempotent.
        isMarker(v) ||
        /\[REDACTED:[a-z0-9-]*$/i.test(all.slice(Math.max(0, offset - 60), offset)) ||
        // "Authorization: Bearer [REDACTED:…]": the scheme is not the secret, the masked token after it was.
        (/^(bearer|basic|token|digest|negotiate|apikey)$/i.test(v) && /^\s+\[REDACTED:/.test(all.slice(offset + whole.length))) ||
        graphqlNotSecret(all, offset, q, vq, v)
          ? whole
          : `${q}${k}${q}${sep}${vq}${value('field', v)}${vq}`,
    );
    return out;
  };

  const redactJson = (node: unknown, parentKey = ''): unknown => {
    if (Array.isArray(node)) return node.map((n) => redactJson(n, parentKey));
    if (node && typeof node === 'object') {
      return Object.fromEntries(
        Object.entries(node as Record<string, unknown>).map(([k, v]) => [
          k,
          SECRET_KEY.test(k) && (typeof v === 'string' || typeof v === 'number')
            ? value(kindOfValue(String(v), 'field'), String(v))
            : redactJson(v, k),
        ]),
      );
    }
    if (typeof node === 'string') return text(node);
    return node;
  };

  const formDecode = (s: string): string => {
    try {
      return decodeURIComponent(s.replace(/\+/g, ' '));
    } catch {
      return s;
    }
  };

  /**
   * Masks form fields by name, and decodes the others to catch encoded
   * personal data (alice%40example.com). Markers are written unencoded so a
   * second pass recognises them; the result is for analysis, not replay.
   */
  const redactForm = (body: string): string =>
    body
      .split('&')
      .map((pair) => {
        const eq = pair.indexOf('=');
        if (eq === -1) return pair;
        const k = pair.slice(0, eq);
        const v = pair.slice(eq + 1);
        if (isMarker(v)) return pair;
        if (SECRET_KEY.test(formDecode(k))) return `${k}=${value('field', formDecode(v))}`;
        const decoded = formDecode(v);
        const masked = text(decoded);
        return masked === decoded ? pair : `${k}=${masked}`;
      })
      .join('&');

  const cookieHeader = (raw: string): string =>
    raw
      .split(';')
      .map((part) => {
        const eq = part.indexOf('=');
        if (eq === -1) return part;
        return `${part.slice(0, eq)}=${value('cookie', part.slice(eq + 1).trim())}`;
      })
      .join(';');

  const setCookieHeader = (raw: string): string => {
    const [first = '', ...attrs] = raw.split(';');
    const eq = first.indexOf('=');
    const masked = eq === -1 ? first : `${first.slice(0, eq)}=${value('cookie', first.slice(eq + 1).trim())}`;
    return [masked, ...attrs].join(';');
  };

  const authorization = (raw: string): string => {
    const m = /^(\S+)\s+(\S.*)$/.exec(raw.trim());
    if (!m) return value('auth', raw);
    const scheme = m[1]!;
    const kind = /^basic$/i.test(scheme) ? 'basic' : /^eyJ/.test(m[2]!) ? 'jwt' : 'token';
    return `${scheme} ${value(kind, m[2]!)}`;
  };

  const headers = <T extends { name: string; value: string }>(list: T[]): T[] =>
    list.map((h) => {
      const name = h.name.toLowerCase();
      let v: string;
      if (name === 'cookie') v = cookieHeader(h.value);
      else if (name === 'set-cookie') v = setCookieHeader(h.value);
      else if (name === 'authorization' || name === 'proxy-authorization') v = authorization(h.value);
      else if (SECRET_HEADERS.has(name)) v = value('header', h.value);
      else if (name === 'referer' || name === 'location') v = url(h.value);
      else v = text(h.value);
      return { ...h, value: v };
    });

  const url = (raw: string): string => {
    // A webhook URL is itself the secret.
    if (/^https:\/\/(?:hooks\.slack\.com\/services\/|(?:discord|discordapp)\.com\/api\/webhooks\/)/.test(raw)) return text(raw);
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      return text(raw);
    }
    if (u.username) u.username = value('userinfo', decodeURIComponent(u.username));
    if (u.password) u.password = value('userinfo', decodeURIComponent(u.password));
    const params = [...u.searchParams];
    if (params.some(([k, v]) => SECRET_KEY.test(k) || text(v) !== v)) {
      const next = new URLSearchParams();
      for (const [k, v] of params) next.append(k, SECRET_KEY.test(k) ? value('param', v) : text(v));
      u.search = next.toString();
    }
    // OAuth implicit flow and some apps put tokens in the fragment (#access_token=…).
    if (u.hash.length > 1) {
      const frag = new URLSearchParams(u.hash.slice(1));
      if ([...frag].some(([k, v]) => SECRET_KEY.test(k) || text(v) !== v)) {
        const next = new URLSearchParams();
        for (const [k, v] of frag) next.append(k, SECRET_KEY.test(k) ? value('param', v) : text(v));
        u.hash = next.toString();
      }
    }
    // Paths can carry emails or tokens too (e.g. /reset/<jwt>).
    let decodedPath = u.pathname;
    try {
      decodedPath = decodeURIComponent(u.pathname);
    } catch {
      // malformed escapes: judge the raw path
    }
    const path = text(decodedPath);
    if (path !== decodedPath) u.pathname = path;
    return unencodeMarkers(u.toString());
  };

  const entry = (e: HarEntry): HarEntry => {
    const req = e.request;
    const res = e.response;
    const nameValues = <T extends { name: string; value: string }>(list: T[] | undefined, kind: string) =>
      list?.map((c) => ({ ...c, value: SECRET_KEY.test(c.name) || kind === 'cookie' ? value(kind, c.value) : text(c.value) }));

    const content = { ...res.content };
    if (typeof content.text === 'string') {
      const textual = /^(text\/|application\/(json|xml|javascript|x-www-form-urlencoded|.*\+json|.*\+xml))/i.test(
        content.mimeType ?? '',
      );
      if (content.encoding === 'base64') {
        if (textual) {
          content.text = text(Buffer.from(content.text, 'base64').toString('utf8'), content.mimeType);
          delete content.encoding;
        } else {
          content.text = '[REDACTED:binary-body]';
        }
      } else {
        content.text = text(content.text, content.mimeType);
      }
    }

    const redacted: HarEntry = {
      ...e,
      request: {
        ...req,
        url: url(req.url),
        headers: headers(req.headers),
        ...(req.queryString && {
          queryString: req.queryString.map((q) => ({
            ...q,
            value: SECRET_KEY.test(q.name) ? value('param', q.value) : text(q.value),
          })),
        }),
        ...(req.cookies && { cookies: nameValues(req.cookies, 'cookie') }),
        ...(req.postData && {
          postData: {
            ...req.postData,
            ...(typeof req.postData.text === 'string' && {
              text: text(req.postData.text, req.postData.mimeType),
            }),
          },
        }),
      },
      response: {
        ...res,
        headers: headers(res.headers),
        ...(res.cookies && { cookies: nameValues(res.cookies, 'cookie') }),
        content,
      },
    };
    // Final pass over EVERY string, including fields this code does not know
    // (postData.params, tool-specific "_" fields, comments). Already-masked
    // values are left alone, so the pass is idempotent.
    return deep(redacted) as HarEntry;
  };

  const deep = (node: unknown): unknown => {
    if (typeof node === 'string') return text(node);
    if (Array.isArray(node)) return node.map(deep);
    if (node && typeof node === 'object') {
      const obj = node as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(obj)) {
        out[k] =
          SECRET_KEY.test(k) && (typeof v === 'string' || typeof v === 'number')
            ? value('field', String(v))
            : deep(v);
      }
      // {name, value} pairs (headers, params, cookies) keyed by their name.
      if (
        typeof obj.name === 'string' &&
        typeof obj.value === 'string' &&
        SECRET_KEY.test(obj.name) &&
        !obj.value.includes('[REDACTED:')
      ) {
        out.value = value('field', obj.value);
      }
      return out;
    }
    return node;
  };

  return { value, headers, url, text, entry };
}

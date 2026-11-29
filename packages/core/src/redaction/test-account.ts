/*
 * Test accounts: the sessions of your own test users (Cookie, Authorization,
 * API key headers), pasted once per program. When a request goes to the
 * proxy, an account either fills the values that are still masked or, used
 * "as" that account, replaces the request's session with its own, so one
 * request can be tried as each of your users without pasting anything.
 * Pure text functions; storage and the proxy are elsewhere.
 */

export interface AccountHeader {
  name: string;
  value: string;
}

/** Headers that carry a session or a credential. */
export const SESSION_HEADER = /^(cookie|authorization|x-api-key|api-key|apikey)$|token|session|auth|csrf|xsrf|api[-_]?key/i;

const REQUEST_LINE = /^[A-Z]{3,10} \S+ HTTP\/\d/;
const MARKER = /\[REDACTED:[a-z0-9-]+(?::[0-9a-f]{8})?\]/;

/**
 * The session headers in what was pasted: a whole request copied from the
 * proxy, a few header lines, or a bare cookie string ("a=1; b=2") or token
 * ("Bearer …", "eyJ…").
 */
export function parseAccount(text: string): AccountHeader[] {
  const lines = text.replace(/\r/g, '').split('\n');
  const start = REQUEST_LINE.test(lines[0]?.trim() ?? '') ? 1 : 0;
  const out = new Map<string, AccountHeader>();
  let sawHeaders = false;
  for (const line of lines.slice(start)) {
    if (!line.trim()) {
      if (start === 1) break; // The body of a pasted request: not headers.
      continue;
    }
    const m = /^([A-Za-z0-9!#$%&'*+.^_`|~-]+):\s?(.*)$/.exec(line);
    if (!m) continue;
    sawHeaders = true;
    const name = m[1]!;
    const value = m[2]!.trim();
    if (!SESSION_HEADER.test(name) || !value || MARKER.test(value)) continue;
    out.set(name.toLowerCase(), { name, value });
  }
  if (!sawHeaders) {
    const bare = text.trim();
    if (/^(bearer|basic|token)\s+\S+$/i.test(bare) || /^eyJ[\w-]+\.[\w-]+\.[\w-]*$/.test(bare)) return [{ name: 'Authorization', value: /^eyJ/.test(bare) ? `Bearer ${bare}` : bare }];
    if (/^[^=\s;:]+=[^;]*(;\s*[^=\s;:]+=[^;]*)*;?$/.test(bare)) return [{ name: 'Cookie', value: bare }];
  }
  return [...out.values()];
}

/**
 * Puts an account's session into a raw request.
 * - fill: only headers whose value is still masked get the account's value.
 * - as: every session header the account has replaces the request's one, and
 *   the ones the request lacks are added (the request runs as that user).
 */
export function applyAccount(raw: string, headers: AccountHeader[], mode: 'fill' | 'as'): { raw: string; applied: number } {
  if (!headers.length) return { raw, applied: 0 };
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const split = raw.indexOf(`${eol}${eol}`);
  const head = split === -1 ? raw.replace(new RegExp(`(${eol})+$`), '') : raw.slice(0, split);
  const rest = split === -1 ? `${eol}${eol}` : raw.slice(split);
  const want = new Map(headers.map((h) => [h.name.toLowerCase(), h]));
  const used = new Set<string>();
  let applied = 0;
  const lines = head.split(eol).map((line, i) => {
    if (i === 0) return line;
    const c = line.indexOf(':');
    if (c <= 0) return line;
    const key = line.slice(0, c).trim().toLowerCase();
    const acc = want.get(key);
    if (!acc) return line;
    used.add(key);
    const value = line.slice(c + 1).trim();
    if (mode === 'fill' && !MARKER.test(value)) return line;
    if (value === acc.value) return line;
    applied++;
    return `${line.slice(0, c)}: ${acc.value}`;
  });
  if (mode === 'as') {
    for (const [key, h] of want) {
      if (used.has(key)) continue;
      lines.push(`${h.name}: ${h.value}`);
      applied++;
    }
  }
  return { raw: lines.join(eol) + rest, applied };
}

/** How an account's value shows in ScopeLace: its shape, never the value. */
export function describeValue(value: string): string {
  const scheme = /^(bearer|basic|token)\s+/i.exec(value)?.[1];
  const v = scheme ? value.slice(scheme.length).trim() : value;
  const kind = /^eyJ[\w-]+\.[\w-]+\./.test(v) ? 'JWT' : value.includes('=') && !scheme ? `${value.split(';').filter((p) => p.includes('=')).length} cookie${value.split(';').filter((p) => p.includes('=')).length === 1 ? '' : 's'}` : 'token';
  return `${scheme ? `${scheme} ` : ''}${kind}, ${v.length} chars`;
}

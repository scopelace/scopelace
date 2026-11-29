import type { HarEntry } from '../har/schema.ts';
import { isObjectRoute } from '../endpoints/inventory.ts';
import { compareShapes, shapeOf } from '../changes/changes.ts';

/*
 * Checks: what the captured traffic itself says is worth a look, for a
 * security researcher or for QA. Every check quotes what was seen, links the
 * requests it rests on, names what is not known, and says what the next
 * check would show either way. Nothing is sent and nothing is decided: a
 * check is a pointer to look, built only from stored, redacted traffic.
 *
 * A check is "new" when what triggered it happened after `since` (the start
 * of the latest import): a new endpoint, a new response field, a new kind of
 * error, a jump in server errors, a change in how login answers. Those are
 * also the moments the local model is asked to take a look.
 */

export type CheckRole = 'research' | 'qa';
export type CheckTrigger = 'new-endpoint' | 'new-field' | 'one-user' | 'new-error' | 'error-jump' | 'login-changed' | 'standing';
export type CheckKind =
  | 'one-user' | 'sensitive-field' | 'missing-headers' | 'cookie-flags' | 'verbose-error' | 'login-changed'
  | 'field-change' | 'error-spike' | 'slow' | 'inconsistent' | 'double-submit' | 'burst' | 'untested';

export interface CheckEndpoint { id: string; method: string; host: string; pathTemplate: string; firstSeenAt: Date | string; queryParams?: string[]; bodyParams?: string[] }
export interface CheckExchange { id: string; endpointId: string; startedAt: Date | string; entry: HarEntry; /** Fingerprint of the credential sent, or "anonymous". */ who: string }

export interface Check {
  key: string;
  role: CheckRole;
  kind: CheckKind;
  trigger: CheckTrigger;
  isNew: boolean;
  title: string;
  /** Quoted from the traffic. */
  seen: string[];
  why: string;
  unknown: string;
  next: string;
  ifSafe: string;
  ifNot: string;
  strength: 'strong' | 'some' | 'limited';
  endpoints: { id: string; method: string; host: string; pathTemplate: string }[];
  exampleIds: string[];
}

export interface CheckInput {
  endpoints: CheckEndpoint[];
  exchanges: CheckExchange[];
  /** Credential fingerprint → test user label. */
  users: Record<string, string>;
  since: Date | null;
  /** Endpoint ids marked tested or skipped. */
  reviewed?: Set<string>;
}

const STATIC = /\.(svg|png|jpe?g|gif|webp|avif|ico|bmp|css|js|mjs|map|woff2?|ttf|otf|eot|mp4|webm|mp3|wav)$/i;
const SECRET_KEY = /^(password|passwd|pwd|secret|client_?secret|token|access_?token|refresh_?token|api_?key|apikey|private_?key|ssn|card_?number|cvv|iban|otp|mfa_?secret|reset_?token|session_?id)$/i;
const AUTH_PATH = /(login|signin|sign-in|logon|auth|token|oauth|session|sso|mfa|otp|2fa)/i;
const LEAK = /(Traceback \(most recent call last\)|\bat [\w$.]+\([\w./-]+:\d+(:\d+)?\)|Exception in thread|java\.lang\.\w+|SQLSTATE\[|ORA-\d{5}|syntax error at or near|You have an error in your SQL syntax|Microsoft OLE DB|stack trace|DEBUG\s*=\s*True|<b>Warning<\/b>:|Fatal error:|\/home\/\w+\/|\/var\/www\/|node_modules\/)/i;
const SLOW_MS = 2000;
/** The same write twice within this time is a double submit. */
const DOUBLE_MS = 1000;
/** This many calls to one endpoint by one user within BURST_MS is a burst (N+1, a loop). */
const BURST_N = 10;
const BURST_MS = 2000;
const WRITE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const ref = (e: CheckEndpoint) => ({ id: e.id, method: e.method, host: e.host, pathTemplate: e.pathTemplate });
const time = (d: Date | string) => (d instanceof Date ? d : new Date(d)).getTime();
const header = (h: { name: string; value: string }[], n: string) => h.find((x) => x.name.toLowerCase() === n)?.value;
const mime = (e: HarEntry) => (e.response.content.mimeType ?? header(e.response.headers, 'content-type') ?? '').split(';')[0]!.trim().toLowerCase();
const isStatic = (e: CheckEndpoint) => e.method === 'GET' && STATIC.test(e.pathTemplate.split('?')[0]!);
const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);

/** JSON keys down to a few levels, with their dotted path. */
function keysOf(text: string | undefined): string[] {
  if (!text) return [];
  let v: unknown;
  try { v = JSON.parse(text); } catch { return []; }
  const out: string[] = [];
  const walk = (x: unknown, path: string, depth: number) => {
    if (depth > 3 || out.length > 200) return;
    if (Array.isArray(x)) { if (x[0] !== undefined) walk(x[0], `${path}[0]`, depth + 1); return; }
    if (x && typeof x === 'object') for (const [k, val] of Object.entries(x)) { out.push(`${path}.${k}`); walk(val, `${path}.${k}`, depth + 1); }
  };
  walk(v, '$', 0);
  return out;
}

export function findChecks(input: CheckInput): Check[] {
  const since = input.since ? input.since.getTime() : null;
  const isAfter = (d: Date | string) => since !== null && time(d) >= since;
  const byEp = new Map<string, CheckExchange[]>();
  for (const x of input.exchanges) byEp.set(x.endpointId, [...(byEp.get(x.endpointId) ?? []), x]);
  for (const l of byEp.values()) l.sort((a, b) => time(b.startedAt) - time(a.startedAt));
  const eps = input.endpoints.filter((e) => !isStatic(e) && byEp.has(e.id));
  const userOf = (fp: string) => (fp === 'anonymous' ? 'no credentials' : input.users[fp] ?? `credential ${fp}`);
  const knownUsers = new Set(Object.keys(input.users));
  const out: Check[] = [];
  const strength = (n: number): Check['strength'] => (n >= 2 ? 'strong' : n === 1 ? 'some' : 'limited');

  /* ---------- Security research ---------- */

  // An object route only one of your test users has called: the access check has not been done.
  if (knownUsers.size >= 2) {
    for (const e of eps) {
      if (!isObjectRoute(e.pathTemplate, [...(e.queryParams ?? []), ...(e.bodyParams ?? [])])) continue;
      const xs = byEp.get(e.id)!;
      const who = new Set(xs.map((x) => x.who).filter((w) => knownUsers.has(w)));
      if (who.size !== 1) continue;
      const only = [...who][0]!;
      const mine = xs.filter((x) => x.who === only);
      const ok = mine.filter((x) => x.entry.response.status < 400);
      if (!ok.length) continue;
      out.push({
        key: `one-user:${e.id}`, role: 'research', kind: 'one-user', trigger: 'one-user', isNew: isAfter(mine[mine.length - 1]!.startedAt) || isAfter(e.firstSeenAt),
        title: `Only ${userOf(only)} has called ${e.method} ${e.pathTemplate}`,
        seen: [`${ok.length} answer${ok.length === 1 ? '' : 's'} ${[...new Set(ok.map((x) => x.entry.response.status))].join('/')} for ${userOf(only)}`, `${e.method} ${new URL(ok[0]!.entry.request.url).pathname}`],
        why: 'The path selects an object by ID, and no other test user has asked for the same object yet.',
        unknown: 'Whether another account is allowed to read or change this object.',
        next: `Repeat one of these requests in your proxy as your other test user, then compare the two in the Access Matrix.`,
        ifSafe: 'The other user gets 403 or 404, or only its own data.',
        ifNot: `The other user gets the same object ${userOf(only)} got.`,
        strength: strength(ok.length), endpoints: [ref(e)], exampleIds: ok.slice(0, 3).map((x) => x.id),
      });
    }
  }

  // Secrets and credentials returned in responses (only the field names; values are masked).
  const leaks = new Map<string, { eps: Map<string, CheckEndpoint>; ids: string[]; first: number }>();
  for (const e of eps) {
    for (const x of byEp.get(e.id)!) {
      if (x.entry.response.status >= 400) continue;
      if (AUTH_PATH.test(e.pathTemplate)) continue; // a login returning a token is expected
      for (const k of keysOf(x.entry.response.content.text)) {
        const name = k.slice(k.lastIndexOf('.') + 1);
        if (!SECRET_KEY.test(name)) continue;
        const key = k.replace(/\[0\]/g, '[]');
        const l = leaks.get(key) ?? { eps: new Map(), ids: [] as string[], first: Infinity };
        l.eps.set(e.id, e);
        if (l.ids.length < 3) l.ids.push(x.id);
        l.first = Math.min(l.first, time(x.startedAt));
        leaks.set(key, l);
      }
    }
  }
  for (const [path, l] of leaks) {
    const list = [...l.eps.values()];
    out.push({
      key: `sensitive-field:${path}`, role: 'research', kind: 'sensitive-field', trigger: 'new-field', isNew: since !== null && l.first >= since,
      title: `Responses include ${path}${list.length > 1 ? `, seen on ${list.length} endpoints` : ''}`,
      seen: [`field ${path} in the JSON response`, ...list.slice(0, 3).map((e) => `${e.method} ${e.pathTemplate}`)],
      why: 'A field with this name usually holds a secret or credential that the page does not need.',
      unknown: 'Whose value it is, and whether the screen that calls this endpoint uses it.',
      next: 'Open a response and check whose value it is; then call the endpoint as another test user and see if theirs or yours comes back.',
      ifSafe: 'The value belongs to the caller and the app needs it, or it is a placeholder.',
      ifNot: "Another user's key, token or secret is returned, or one the client never needs.",
      strength: strength(l.ids.length), endpoints: list.map(ref), exampleIds: l.ids,
    });
  }

  // Security headers missing on signed-in HTML pages, grouped per host.
  const headerGaps = new Map<string, { missing: Set<string>; eps: Map<string, CheckEndpoint>; ids: string[] }>();
  for (const e of eps) {
    const x = byEp.get(e.id)!.find((y) => y.who !== 'anonymous' && y.entry.response.status < 400 && mime(y.entry) === 'text/html');
    if (!x) continue;
    const h = x.entry.response.headers;
    const csp = header(h, 'content-security-policy') ?? '';
    const missing = [
      ...(csp ? [] : ['Content-Security-Policy']),
      ...(header(h, 'x-frame-options') || /frame-ancestors/i.test(csp) ? [] : ['X-Frame-Options (or CSP frame-ancestors)']),
      ...(x.entry.request.url.startsWith('https:') && !header(h, 'strict-transport-security') ? ['Strict-Transport-Security'] : []),
      ...(header(h, 'x-content-type-options') ? [] : ['X-Content-Type-Options']),
    ];
    if (!missing.length) continue;
    const g = headerGaps.get(e.host) ?? { missing: new Set(), eps: new Map(), ids: [] as string[] };
    missing.forEach((m) => g.missing.add(m));
    g.eps.set(e.id, e);
    if (g.ids.length < 3) g.ids.push(x.id);
    headerGaps.set(e.host, g);
  }
  for (const [host, g] of headerGaps) {
    const list = [...g.eps.values()];
    out.push({
      key: `missing-headers:${host}`, role: 'research', kind: 'missing-headers', trigger: 'standing', isNew: false,
      title: `Signed-in pages on ${host} lack ${[...g.missing].length} security header${g.missing.size === 1 ? '' : 's'}${list.length > 1 ? `, seen on ${list.length} pages` : ''}`,
      seen: [...g.missing].map((m) => `no ${m} on a signed-in text/html answer`),
      why: 'These headers limit what injected script or framing by another site can do on pages that carry a session.',
      unknown: 'Whether a proxy or CDN in front adds them, and whether the program counts missing headers at all.',
      next: "Check the program's rules for header findings, then look at one page's response headers as served to a browser.",
      ifSafe: 'The headers are present in what the browser receives, or the pages hold nothing sensitive.',
      ifNot: 'Pages with session data can be framed or have no script policy.',
      strength: strength(list.length), endpoints: list.map(ref), exampleIds: g.ids,
    });
  }

  // Cookie flags, one check per cookie name and host.
  const cookies = new Map<string, { host: string; name: string; lacks: Set<string>; ids: string[]; eps: Map<string, CheckEndpoint>; first: number }>();
  for (const e of eps) {
    for (const x of byEp.get(e.id)!) {
      for (const h of x.entry.response.headers) {
        if (h.name.toLowerCase() !== 'set-cookie') continue;
        const name = h.value.split('=')[0]!.trim();
        if (!name || /=\s*(;|$)|expires=thu, 01 jan 1970|max-age=0/i.test(h.value)) continue; // a cookie being cleared
        const v = h.value.toLowerCase();
        const lacks = [...(v.includes('secure') || !x.entry.request.url.startsWith('https:') ? [] : ['Secure']), ...(v.includes('httponly') ? [] : ['HttpOnly']), ...(v.includes('samesite') ? [] : ['SameSite'])];
        if (!lacks.length) continue;
        const k = `${e.host}|${name}`;
        const c = cookies.get(k) ?? { host: e.host, name, lacks: new Set<string>(), ids: [] as string[], eps: new Map(), first: Infinity };
        lacks.forEach((l) => c.lacks.add(l));
        c.eps.set(e.id, e);
        if (c.ids.length < 3) c.ids.push(x.id);
        c.first = Math.min(c.first, time(x.startedAt));
        cookies.set(k, c);
      }
    }
  }
  for (const c of cookies.values()) {
    const sessionish = /(sess|sid|auth|token|jwt|login|remember)/i.test(c.name);
    out.push({
      key: `cookie-flags:${c.host}|${c.name}`, role: 'research', kind: 'cookie-flags', trigger: 'standing', isNew: since !== null && c.first >= since,
      title: `Cookie ${c.name} on ${c.host} is set without ${[...c.lacks].join(', ')}`,
      seen: [`Set-Cookie: ${c.name}=… without ${[...c.lacks].join(', ')}`, ...[...c.eps.values()].slice(0, 2).map((e) => `from ${e.method} ${e.pathTemplate}`)],
      why: sessionish ? 'It looks like a session cookie, so the missing flags decide whether script or other sites can use it.' : 'Missing flags matter only if the cookie carries a session or something private.',
      unknown: 'What the cookie holds; its value is masked here.',
      next: 'Check in the browser what the cookie is used for and whether signing in depends on it.',
      ifSafe: 'It holds a preference or tracking value with no session meaning.',
      ifNot: 'It carries the session and is readable by script (no HttpOnly) or sent cross-site (no SameSite).',
      strength: sessionish ? 'strong' : 'some', endpoints: [...c.eps.values()].map(ref), exampleIds: c.ids,
    });
  }

  // Error messages that reveal too much.
  const verbose = new Map<string, { eps: Map<string, CheckEndpoint>; ids: string[]; quote: string; first: number }>();
  for (const e of eps) {
    for (const x of byEp.get(e.id)!) {
      if (x.entry.response.status < 400) continue;
      const m = LEAK.exec(x.entry.response.content.text ?? '');
      if (!m) continue;
      const text = x.entry.response.content.text!;
      const line = text.slice(Math.max(0, text.lastIndexOf('\n', m.index) + 1), m.index + m[0].length + 60).split('\n')[0]!.trim().slice(0, 140);
      const v = verbose.get(e.id) ?? { eps: new Map([[e.id, e]]), ids: [], quote: line, first: Infinity };
      if (v.ids.length < 3) v.ids.push(x.id);
      v.first = Math.min(v.first, time(x.startedAt));
      verbose.set(e.id, v);
    }
  }
  for (const [id, v] of verbose) {
    const e = v.eps.get(id)!;
    out.push({
      key: `verbose-error:${id}`, role: 'research', kind: 'verbose-error', trigger: 'new-error', isNew: since !== null && v.first >= since,
      title: `${e.method} ${e.pathTemplate} answers errors with internal details`,
      seen: [v.quote],
      why: 'Stack traces, queries and file paths tell anyone how the server is built.',
      unknown: 'Whether this shows in production or only in this environment.',
      next: 'Open the error response and note what it reveals: framework, query text, file paths, hosts.',
      ifSafe: 'A generic message with an error ID.',
      ifNot: 'Internal code, queries or paths in the answer.',
      strength: strength(v.ids.length), endpoints: [ref(e)], exampleIds: v.ids,
    });
  }

  /* ---------- Changes since the last import (both roles) ---------- */

  if (since !== null) {
    for (const e of eps) {
      const xs = byEp.get(e.id)!;
      const after = xs.filter((x) => time(x.startedAt) >= since);
      const before = xs.filter((x) => time(x.startedAt) < since);
      if (!after.length || !before.length) continue;
      const a = after[0]!;
      const b = before.find((x) => x.who === a.who) ?? before[0]!;
      const changes = compareShapes(shapeOf(b.entry), shapeOf(a.entry));
      if (!changes.length) continue;
      const auth = AUTH_PATH.test(e.pathTemplate);
      const fields = changes.filter((c) => c.kind === 'fields');
      if (auth) {
        out.push({
          key: `login-changed:${e.id}`, role: 'research', kind: 'login-changed', trigger: 'login-changed', isNew: true,
          title: `How ${e.method} ${e.pathTemplate} answers has changed`,
          seen: changes.map((c) => c.text),
          why: 'Changes to login, tokens or sessions are where access mistakes appear.',
          unknown: 'Whether the change was a planned release.',
          next: 'Compare the two answers side by side, then sign in again and check the session you get.',
          ifSafe: 'The same checks apply as before; only the format changed.',
          ifNot: 'A step, a flag or a check that was there before is gone.',
          strength: 'strong', endpoints: [ref(e)], exampleIds: [b.id, a.id],
        });
      }
      if (fields.length || changes.some((c) => c.kind === 'status' || c.kind === 'type')) {
        out.push({
          key: `field-change:${e.id}`, role: 'qa', kind: 'field-change', trigger: fields.length ? 'new-field' : 'new-error', isNew: true,
          title: `${e.method} ${e.pathTemplate} answers differently than before the last import`,
          seen: changes.map((c) => c.text),
          why: 'A changed response breaks clients and tests that rely on the old one.',
          unknown: 'Whether the API document was updated too.',
          next: 'Compare the two answers, then check the endpoint in Contract.',
          ifSafe: 'The change is documented and expected.',
          ifNot: 'Clients get fields or statuses nobody agreed on.',
          strength: 'strong', endpoints: [ref(e)], exampleIds: [b.id, a.id],
        });
      }
    }
  }

  /* ---------- QA ---------- */

  for (const e of eps) {
    const xs = byEp.get(e.id)!;
    // Server errors: new, or a jump compared with before the last import.
    const err = (l: CheckExchange[]) => l.filter((x) => x.entry.response.status >= 500);
    if (since !== null) {
      const after = xs.filter((x) => time(x.startedAt) >= since);
      const before = xs.filter((x) => time(x.startedAt) < since);
      const ea = err(after).length;
      const eb = err(before).length;
      if (ea && after.length >= 2 && pct(ea, after.length) >= pct(eb, before.length) + 20) {
        const codes = [...new Set(err(after).map((x) => x.entry.response.status))].join(', ');
        out.push({
          key: `error-spike:${e.id}`, role: 'qa', kind: 'error-spike', trigger: eb ? 'error-jump' : 'new-error', isNew: true,
          title: `${e.method} ${e.pathTemplate}: server errors ${eb ? 'jumped' : 'started'} (${pct(ea, after.length)}% of answers)`,
          seen: [`${ea} of ${after.length} answers since the last import were ${codes}`, `${eb} of ${before.length} before`],
          why: 'A rise in server errors usually means a regression or an input the server does not handle.',
          unknown: 'Which inputs cause it; compare a failing and a working request.',
          next: 'Open a failing and a working request side by side and note what differs.',
          ifSafe: 'The errors came from one bad test run and stop.',
          ifNot: 'Ordinary input makes the server fail.',
          strength: strength(ea), endpoints: [ref(e)], exampleIds: err(after).slice(0, 3).map((x) => x.id),
        });
      }
    }
    // Slow answers.
    const times = xs.map((x) => x.entry.time).filter((t) => t > 0).sort((a, b) => a - b);
    if (times.length >= 3) {
      const p90 = times[Math.min(times.length - 1, Math.floor(times.length * 0.9))]!;
      if (p90 >= SLOW_MS) {
        const slow = [...xs].sort((a, b) => b.entry.time - a.entry.time);
        out.push({
          key: `slow:${e.id}`, role: 'qa', kind: 'slow', trigger: 'standing', isNew: false,
          title: `${e.method} ${e.pathTemplate} is slow (90% answer within ${(p90 / 1000).toFixed(1)} s)`,
          seen: [`slowest ${Math.round(slow[0]!.entry.time)} ms, median ${Math.round(times[Math.floor(times.length / 2)]!)} ms over ${times.length} answers`],
          why: 'Slow endpoints hurt users and time out in clients and tests.',
          unknown: 'Whether the time is the server or the network where it was captured.',
          next: 'Open the slowest request and see what it asked for: size of the answer, filters, page size.',
          ifSafe: 'Only the first call is slow (a cold cache).',
          ifNot: 'Every call is slow, or slowness grows with the input.',
          strength: strength(times.filter((t) => t >= SLOW_MS).length), endpoints: [ref(e)], exampleIds: slow.slice(0, 3).map((x) => x.id),
        });
      }
    }
    // The same request giving different results.
    const groups = new Map<string, CheckExchange[]>();
    for (const x of xs) {
      if (!['GET', 'HEAD'].includes(x.entry.request.method)) continue;
      const k = `${x.entry.request.url} ${x.who}`;
      groups.set(k, [...(groups.get(k) ?? []), x]);
    }
    for (const [k, g] of groups) {
      if (g.length < 2) continue;
      const kinds = new Set(g.map((x) => `${Math.floor(x.entry.response.status / 100)}xx`));
      const shapes = new Set(g.filter((x) => x.entry.response.status < 400).map((x) => keysOf(x.entry.response.content.text).filter((p) => p.split('.').length <= 2).sort().join(',')));
      if (kinds.size < 2 && shapes.size < 2) continue;
      out.push({
        key: `inconsistent:${e.id}`, role: 'qa', kind: 'inconsistent', trigger: 'standing', isNew: false,
        title: `The same ${e.method} ${e.pathTemplate} request got different answers`,
        seen: [kinds.size > 1 ? `statuses ${[...new Set(g.map((x) => x.entry.response.status))].join(', ')} for the same URL and user` : 'different JSON fields for the same URL and user', k.split(' ')[0]!.replace(/^https?:\/\/[^/]+/, '')],
        why: 'A read that answers differently for the same input makes tests flaky and hides real bugs.',
        unknown: 'Whether data changed between the calls.',
        next: 'Compare two of these answers side by side and see what differs.',
        ifSafe: 'The data really changed in between (a new order, a counter).',
        ifNot: 'Caching, a race or a replica answers differently.',
        strength: strength(g.length - 1), endpoints: [ref(e)], exampleIds: g.slice(0, 3).map((x) => x.id),
      });
      break;
    }
  }

  /* ---------- QA, over many requests together ---------- */

  for (const e of eps) {
    const xs = [...byEp.get(e.id)!].sort((a, b) => time(a.startedAt) - time(b.startedAt));
    // The same write, same body, same user, within a second, accepted both times.
    if (WRITE.has(e.method)) {
      const pairs: [CheckExchange, CheckExchange][] = [];
      for (let i = 1; i < xs.length; i++) {
        const a = xs[i - 1]!, b = xs[i]!;
        const same = a.who === b.who && a.entry.request.url === b.entry.request.url && (a.entry.request.postData?.text ?? '') === (b.entry.request.postData?.text ?? '');
        if (same && time(b.startedAt) - time(a.startedAt) <= DOUBLE_MS && a.entry.response.status < 300 && b.entry.response.status < 300) pairs.push([a, b]);
      }
      if (pairs.length) {
        const [a, b] = pairs[0]!;
        out.push({
          key: `double-submit:${e.id}`, role: 'qa', kind: 'double-submit', trigger: 'standing', isNew: pairs.some(([, y]) => isAfter(y.startedAt)),
          title: `${e.method} ${e.pathTemplate} was sent twice within a second and accepted both times`,
          seen: [`${pairs.length} pair${pairs.length === 1 ? '' : 's'}, ${Math.round(time(b.startedAt) - time(a.startedAt))} ms apart, by ${userOf(a.who)}`, `answers ${a.entry.response.status} and ${b.entry.response.status} for the same body`],
          why: 'A double click or a retry that creates two orders, two payments or two comments is a common, costly bug.',
          unknown: 'Whether the second call created a second record or the server recognised the repeat.',
          next: 'Open the two requests and compare the answers: two different IDs mean two records. Then check the list the user sees.',
          ifSafe: 'The second answer returns the same record, or the button is disabled after the first click.',
          ifNot: 'Two records exist where the user meant one.',
          strength: strength(pairs.length), endpoints: [ref(e)], exampleIds: pairs.slice(0, 2).flat().map((x) => x.id),
        });
      }
    }
    // Many calls to one endpoint by one user within two seconds: a page loading items one by one (N+1), or a loop.
    if (e.method === 'GET') {
      const byWho = new Map<string, CheckExchange[]>();
      for (const x of xs) byWho.set(x.who, [...(byWho.get(x.who) ?? []), x]);
      let best: CheckExchange[] = [];
      for (const l of byWho.values()) {
        for (let i = 0, j = 0; j < l.length; j++) {
          while (time(l[j]!.startedAt) - time(l[i]!.startedAt) > BURST_MS) i++;
          if (j - i + 1 > best.length) best = l.slice(i, j + 1);
        }
      }
      if (best.length >= BURST_N) {
        const urls = new Set(best.map((x) => x.entry.request.url)).size;
        out.push({
          key: `burst:${e.id}`, role: 'qa', kind: 'burst', trigger: 'standing', isNew: isAfter(best[best.length - 1]!.startedAt),
          title: `${e.method} ${e.pathTemplate} was called ${best.length} times within ${BURST_MS / 1000} seconds`,
          seen: [`${best.length} calls by ${userOf(best[0]!.who)} in ${Math.round(time(best[best.length - 1]!.startedAt) - time(best[0]!.startedAt))} ms`, urls > 1 ? `${urls} different URLs: one per item` : 'the same URL each time'],
          why: urls > 1 ? 'A page that fetches each item on its own (N+1) is slow and puts load on the server as lists grow.' : 'The same call repeated in a burst is usually a loop or a missing cache.',
          unknown: 'Whether the calls came from the app or from a tool run (a list of values sent from your proxy).',
          next: 'Find the page that made these calls and see whether one list call could return the items.',
          ifSafe: 'They came from a tool run, or the page really needs each item on its own.',
          ifNot: 'The page makes one call per item, and gets slower the longer the list.',
          strength: best.length >= BURST_N * 2 ? 'strong' : 'some', endpoints: [ref(e)], exampleIds: best.slice(0, 3).map((x) => x.id),
        });
      }
    }
  }

  // Endpoints nobody has marked tested, as one item.
  if (input.reviewed) {
    const open = eps.filter((e) => !input.reviewed!.has(e.id));
    if (open.length) {
      const fresh = open.filter((e) => isAfter(e.firstSeenAt));
      out.push({
        key: 'untested', role: 'qa', kind: 'untested', trigger: fresh.length ? 'new-endpoint' : 'standing', isNew: fresh.length > 0,
        title: `${open.length} endpoint${open.length === 1 ? ' has' : 's have'} not been marked tested${fresh.length ? `, ${fresh.length} new since the last import` : ''}`,
        seen: (fresh.length ? fresh : open).slice(0, 4).map((e) => `${e.method} ${e.pathTemplate}`),
        why: 'Untested endpoints are where regressions go unnoticed.',
        unknown: 'Which of them matter most; Test next ranks them.',
        next: 'Open Test next and work down the list, marking each tested or skipped.',
        ifSafe: 'Each is tested or deliberately skipped.',
        ifNot: 'Endpoints ship with nobody having looked at them.',
        strength: 'strong', endpoints: open.slice(0, 30).map(ref), exampleIds: [],
      });
    }
  }

  const ORDER: Record<CheckKind, number> = { 'sensitive-field': 0, 'one-user': 1, 'login-changed': 2, 'verbose-error': 3, 'cookie-flags': 4, 'missing-headers': 5, 'field-change': 0, 'error-spike': 1, inconsistent: 2, 'double-submit': 2, burst: 3, slow: 3, untested: 4 };
  return out.sort((a, b) => Number(b.isNew) - Number(a.isNew) || ORDER[a.kind] - ORDER[b.kind] || a.title.localeCompare(b.title));
}

/**
 * Draft test assertions from what the traffic shows, for QA to review and
 * export: the status and content type a successful call returns, its
 * top-level fields, and which test users were refused.
 */
export function draftAssertions(input: CheckInput) {
  const byEp = new Map<string, CheckExchange[]>();
  for (const x of input.exchanges) byEp.set(x.endpointId, [...(byEp.get(x.endpointId) ?? []), x]);
  const userOf = (fp: string) => (fp === 'anonymous' ? 'no credentials' : input.users[fp] ?? `credential ${fp}`);
  return input.endpoints
    .filter((e) => !isStatic(e) && byEp.has(e.id))
    .map((e) => {
      const xs = byEp.get(e.id)!.sort((a, b) => time(b.startedAt) - time(a.startedAt));
      const ok = xs.find((x) => x.entry.response.status < 400);
      const refused = [...new Set(xs.filter((x) => [401, 403].includes(x.entry.response.status)).map((x) => userOf(x.who)))];
      const allowed = [...new Set(xs.filter((x) => x.entry.response.status < 400).map((x) => userOf(x.who)))];
      return {
        endpoint: `${e.method} ${e.host}${e.pathTemplate}`,
        ...(ok && {
          expect: {
            status: ok.entry.response.status,
            contentType: mime(ok.entry) || null,
            fields: keysOf(ok.entry.response.content.text).filter((p) => p.split('.').length === 2).map((p) => p.slice(2)),
          },
          example: ok.id,
        }),
        allowedFor: allowed,
        refusedFor: refused,
        note: 'Drafted from captured traffic. Review before use: it records what the app did, not what it should do.',
      };
    });
}

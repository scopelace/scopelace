import type { HarEntry } from '../har/schema.ts';
import { templatePath } from '../endpoints/inventory.ts';
import { credentialsOf } from '../graph/relations.ts';
import { checkTestingHeaders, type TestingRules } from '../scope/testing.ts';

/**
 * Passive modules: they only READ stored, redacted traffic. They produce
 * observations (leads for a person), never actions.
 */

export interface ModuleExchange {
  id: string;
  endpointId: string;
  importRunId: string;
  method: string;
  host: string;
  path: string;
  status: number;
  entry: HarEntry;
}

export type ObservationSeverity = 'info' | 'low' | 'medium';

export interface Observation {
  severity: ObservationSeverity;
  title: string;
  detail: string;
  host?: string;
  endpointId?: string;
  evidence: string[];
}

export interface ModuleResult {
  observations: Observation[];
  table?: { columns: string[]; rows: (string | number)[][] };
  summary: string;
}

export interface ModuleManifest {
  id: string;
  name: string;
  kind: 'passive' | 'active';
  description: string;
  lesson: string;
  params?: { name: string; label: string; type: 'import-run' }[];
}

const header = (hs: { name: string; value: string }[], n: string) => hs.find((h) => h.name.toLowerCase() === n)?.value;
const headers = (hs: { name: string; value: string }[], n: string) => hs.filter((h) => h.name.toLowerCase() === n).map((h) => h.value);
const isHtml = (x: ModuleExchange) => /html/i.test(x.entry.response.content.mimeType ?? header(x.entry.response.headers, 'content-type') ?? '');
const isScript = (x: ModuleExchange) => /javascript|html/i.test(x.entry.response.content.mimeType ?? header(x.entry.response.headers, 'content-type') ?? '');

/** Groups observations by title + host so one missing header is reported once per host. */
function collect() {
  const map = new Map<string, Observation>();
  return {
    add(o: Omit<Observation, 'evidence'>, evidence: string) {
      const k = `${o.title}|${o.host ?? ''}|${o.endpointId ?? ''}`;
      const cur = map.get(k) ?? { ...o, evidence: [] };
      if (cur.evidence.length < 10 && !cur.evidence.includes(evidence)) cur.evidence.push(evidence);
      map.set(k, cur);
    },
    list: () => [...map.values()],
  };
}

export function headerAudit(xs: ModuleExchange[]): ModuleResult {
  const c = collect();
  for (const x of xs) {
    const hs = x.entry.response.headers;
    const https = x.entry.request.url.startsWith('https:');
    const base = { host: x.host };
    if (https && !header(hs, 'strict-transport-security')) c.add({ ...base, severity: 'low', title: 'No Strict-Transport-Security', detail: 'Browsers may connect over plain HTTP first; HSTS tells them to always use HTTPS.' }, x.id);
    if (!header(hs, 'x-content-type-options')) c.add({ ...base, severity: 'info', title: 'No X-Content-Type-Options: nosniff', detail: 'Without it, browsers may guess (sniff) content types, which can turn uploads into scripts.' }, x.id);
    if (isHtml(x)) {
      const csp = header(hs, 'content-security-policy');
      if (!csp) c.add({ ...base, severity: 'low', title: 'HTML page without Content-Security-Policy', detail: 'A CSP limits where scripts may load from and reduces the impact of XSS.' }, x.id);
      if (!header(hs, 'x-frame-options') && !/frame-ancestors/i.test(csp ?? '')) c.add({ ...base, severity: 'low', title: 'Page can be framed (no X-Frame-Options or frame-ancestors)', detail: 'Other sites could embed this page in a frame, which enables clickjacking.' }, x.id);
    }
    for (const n of ['server', 'x-powered-by', 'x-aspnet-version']) {
      const v = header(hs, n);
      if (v && /\d/.test(v)) c.add({ ...base, severity: 'info', title: `Version disclosed in ${n}`, detail: `"${v}" tells attackers which software and version to look up.` }, x.id);
    }
  }
  const obs = c.list();
  return { observations: obs, summary: `${obs.length} header observations across ${new Set(xs.map((x) => x.host)).size} hosts` };
}

export function cookieAudit(xs: ModuleExchange[]): ModuleResult {
  const c = collect();
  for (const x of xs) {
    const https = x.entry.request.url.startsWith('https:');
    for (const sc of headers(x.entry.response.headers, 'set-cookie')) {
      const name = sc.split('=')[0]!.trim();
      const flags = sc.toLowerCase();
      const base = { host: x.host, endpointId: x.endpointId };
      if (!/;\s*httponly/.test(flags)) c.add({ ...base, severity: 'medium', title: `Cookie "${name}" readable by JavaScript (no HttpOnly)`, detail: 'Scripts on the page, including injected ones, can read this cookie.' }, x.id);
      if (https && !/;\s*secure/.test(flags)) c.add({ ...base, severity: 'medium', title: `Cookie "${name}" may be sent over HTTP (no Secure)`, detail: 'Without Secure, the cookie can travel unencrypted.' }, x.id);
      if (!/;\s*samesite=/.test(flags)) c.add({ ...base, severity: 'low', title: `Cookie "${name}" has no SameSite`, detail: 'SameSite limits cross-site sending and helps against CSRF.' }, x.id);
      else if (/samesite=none/.test(flags) && !/;\s*secure/.test(flags)) c.add({ ...base, severity: 'medium', title: `Cookie "${name}" SameSite=None without Secure`, detail: 'Browsers reject this combination or send the cookie cross-site unprotected.' }, x.id);
    }
  }
  const obs = c.list();
  return { observations: obs, summary: obs.length ? `${obs.length} cookie observations` : 'All cookies seen carry HttpOnly, Secure (on HTTPS) and SameSite' };
}

export function corsAudit(xs: ModuleExchange[]): ModuleResult {
  const c = collect();
  for (const x of xs) {
    const hs = x.entry.response.headers;
    const acao = header(hs, 'access-control-allow-origin');
    if (!acao) continue;
    const creds = (header(hs, 'access-control-allow-credentials') ?? '').toLowerCase() === 'true';
    const origin = header(x.entry.request.headers, 'origin');
    const base = { host: x.host, endpointId: x.endpointId };
    if (acao === '*' && creds) c.add({ ...base, severity: 'medium', title: 'CORS allows any origin with credentials', detail: 'Browsers refuse this pairing, but it shows a misunderstanding worth checking on other endpoints.' }, x.id);
    else if (acao === 'null') c.add({ ...base, severity: 'medium', title: 'CORS trusts the "null" origin', detail: 'Sandboxed iframes and local files send Origin: null; trusting it can let any site read responses.' }, x.id);
    else if (origin && acao === origin && creds) c.add({ ...base, severity: 'medium', title: 'CORS reflects the request Origin with credentials', detail: 'If any origin is reflected, any website can read authenticated responses. Verify with an unrelated origin.' }, x.id);
    else if (acao === '*') c.add({ ...base, severity: 'info', title: 'CORS open to any origin (no credentials)', detail: 'Fine for public data; make sure nothing private is served this way.' }, x.id);
  }
  const obs = c.list();
  return { observations: obs, summary: obs.length ? `${obs.length} CORS observations` : 'No permissive CORS headers seen' };
}

export function credentialsInUrl(xs: ModuleExchange[]): ModuleResult {
  const c = collect();
  for (const x of xs) {
    const m = /\[REDACTED:(param|token|jwt|api-key|userinfo):[0-9a-f]{8}\]/.exec(x.entry.request.url);
    if (m) c.add({ severity: 'medium', host: x.host, endpointId: x.endpointId, title: 'Credential carried in the URL', detail: 'URLs end up in logs, browser history and Referer headers. Credentials belong in headers or the body.' }, x.id);
  }
  const obs = c.list();
  return { observations: obs, summary: obs.length ? `${obs.length} endpoints put credentials in URLs` : 'No credentials in URLs' };
}

export function secretsInClientCode(xs: ModuleExchange[]): ModuleResult {
  const c = collect();
  const kinds = /\[REDACTED:(aws-key|github-token|slack-token|api-key|private-key):[0-9a-f]{8}\]/g;
  for (const x of xs) {
    if (!isScript(x)) continue;
    for (const m of (x.entry.response.content.text ?? '').matchAll(kinds)) {
      c.add({ severity: 'medium', host: x.host, endpointId: x.endpointId, title: `${m[1]} shipped to the browser`, detail: `A ${m[1]} appears in client-side code at ${x.path}. Anyone can read it; check whether it grants access and get it rotated.` }, x.id);
    }
  }
  const obs = c.list();
  return { observations: obs, summary: obs.length ? `${obs.length} secrets in client code` : 'No known secret formats in JavaScript or HTML' };
}

export function jsEndpointMining(xs: ModuleExchange[], knownTemplates: Set<string>): ModuleResult {
  const c = collect();
  const re = /["'`](\/(?:api|v\d+|graphql|rest|internal|admin)[A-Za-z0-9_\-./{}:]*)["'`]/g;
  for (const x of xs) {
    if (!isScript(x)) continue;
    for (const m of (x.entry.response.content.text ?? '').matchAll(re)) {
      const path = m[1]!.split('?')[0]!;
      const t = templatePath(path);
      if (knownTemplates.has(t)) continue;
      c.add({ severity: 'info', host: x.host, title: `Path in client code: ${t}`, detail: `Referenced in ${x.path} but never seen in traffic. Add it to scope review before exploring it.` }, x.id);
    }
  }
  const obs = c.list();
  return { observations: obs, summary: `${obs.length} unseen paths referenced in client code` };
}

/**
 * Endpoints x identities. An identity is a credential fingerprint seen in
 * requests (or "anonymous"). Endpoints with identifiers that several
 * identities reached successfully are leads for access-control testing.
 */
export function authMatrix(xs: ModuleExchange[], endpointLabel: (id: string) => string): ModuleResult {
  const ids = new Map<string, string>();
  const cells = new Map<string, Map<string, Set<number>>>();
  for (const x of xs) {
    const sent = credentialsOf(x.entry).filter((c) => c.use === 'sent');
    const who = sent.length ? sent.map((c) => `${c.kind}:${c.fingerprint}`).sort()[0]! : 'anonymous';
    if (!ids.has(who)) ids.set(who, who === 'anonymous' ? 'anonymous' : `identity ${ids.size + (ids.has('anonymous') ? 0 : 1)} (${who})`);
    if (!cells.has(x.endpointId)) cells.set(x.endpointId, new Map());
    const row = cells.get(x.endpointId)!;
    if (!row.has(who)) row.set(who, new Set());
    row.get(who)!.add(x.status);
  }
  const identities = [...ids.keys()];
  const obs: Observation[] = [];
  const rows = [...cells].map(([endpointId, row]) => {
    const ok = identities.filter((i) => i !== 'anonymous' && [...(row.get(i) ?? [])].some((s) => s >= 200 && s < 300));
    const label = endpointLabel(endpointId);
    if (ok.length >= 2 && /\{(id|uuid|hex|token)\}/.test(label)) {
      obs.push({ severity: 'medium', endpointId, title: `Several identities read ${label}`, detail: 'Each identity succeeded on this ID-based endpoint. Check whether one identity can read the other\'s objects (IDOR).', evidence: [] });
    }
    if ([...(row.get('anonymous') ?? [])].some((s) => s >= 200 && s < 300) && ok.length > 0) {
      obs.push({ severity: 'low', endpointId, title: `${label} answered both anonymous and authenticated requests`, detail: 'Check that the anonymous response contains no private data.', evidence: [] });
    }
    return [label, ...identities.map((i) => [...(row.get(i) ?? [])].sort().join(',') || '·')];
  });
  return {
    observations: obs,
    table: { columns: ['Endpoint', ...identities.map((i) => ids.get(i)!)], rows: rows.sort((a, b) => String(a[0]).localeCompare(String(b[0]))) },
    summary: `${identities.length} identities across ${rows.length} endpoints`,
  };
}

export function surfaceDiffBetween(xs: ModuleExchange[], a: string, b: string, endpointLabel: (id: string) => string): ModuleResult {
  const inA = new Set(xs.filter((x) => x.importRunId === a).map((x) => x.endpointId));
  const inB = new Set(xs.filter((x) => x.importRunId === b).map((x) => x.endpointId));
  const added = [...inB].filter((e) => !inA.has(e));
  const removed = [...inA].filter((e) => !inB.has(e));
  return {
    observations: added.map((e) => ({ severity: 'info' as const, endpointId: e, title: `New in the later capture: ${endpointLabel(e)}`, detail: 'Fresh surface is often less tested.', evidence: [] })),
    table: { columns: ['Change', 'Endpoint'], rows: [...added.map((e) => ['added', endpointLabel(e)]), ...removed.map((e) => ['not seen again', endpointLabel(e)])] },
    summary: `${added.length} endpoints added, ${removed.length} not seen again`,
  };
}

/**
 * Requests that went out without the program's required headers or
 * User-Agent: traffic the program cannot tell apart from an attacker's.
 */
export function programRulesAudit(xs: ModuleExchange[], rules: TestingRules | undefined): ModuleResult {
  const wanted = (rules?.requiredHeaders.length ?? 0) + (rules?.userAgent ? 1 : 0);
  if (!rules || wanted === 0) return { observations: [], summary: 'This program sets no required headers or User-Agent (Scope → Testing rules).' };
  const c = collect();
  let bad = 0;
  for (const x of xs) {
    const problems = checkTestingHeaders(rules, x.entry.request.headers);
    if (problems.length) bad++;
    for (const p of problems) {
      c.add(
        p.got === undefined
          ? { host: x.host, severity: 'medium', title: `Requests without ${p.name}`, detail: `The program asks for "${p.name}: ${p.expected}" on every request. Requests without it may be treated as an attack, and can break the program's rules. Set it in your browser or proxy (in Caido: Match & Replace).` }
          : { host: x.host, severity: 'medium', title: `${p.name} has another value`, detail: `The program asks for "${p.name}: ${p.expected}"; these requests sent "${p.got}".` },
        x.id,
      );
    }
  }
  return {
    observations: c.list(),
    table: { columns: ['Header', 'Expected value'], rows: [...rules.requiredHeaders.map((h) => [h.name, h.value]), ...(rules.userAgent ? [['User-Agent', rules.userAgent]] : [])] },
    summary: bad ? `${bad} of ${xs.length} requests break the program's header rules` : `All ${xs.length} requests carry the required headers`,
  };
}

/** Field names that rarely belong in a response, by how serious it usually is. */
const EXPOSURE_FIELDS: [RegExp, 'medium' | 'low' | 'info', string][] = [
  [/^(password|passwd|pwd|password_?hash|hashed_?password|pass_?hash|salt|otp_?secret|totp_?secret|mfa_?secret|recovery_?codes?)$/i, 'medium', 'password or second-factor material'],
  [/^(ssn|social_?security|national_?id|tax_?id|passport(_?number)?|iban|card_?number|pan|cvv|cvc)$/i, 'medium', 'identity or payment number'],
  [/^(api_?key|secret|client_?secret|private_?key|access_?key|signing_?key)$/i, 'medium', 'secret or key'],
  [/^(date_?of_?birth|dob|birth_?date|birthday)$/i, 'low', 'date of birth'],
  [/^(phone|phone_?number|mobile|telephone)$/i, 'low', 'phone number'],
  [/^(address|street|street_?address|postcode|zip(_?code)?|home_?address)$/i, 'low', 'postal address'],
  [/^(is_?admin|is_?staff|is_?superuser|role|roles|permissions|scopes|internal_?notes?|debug)$/i, 'info', 'internal role or flag'],
];

function walkKeys(v: unknown, out: Set<string>, depth = 0): void {
  if (depth > 6 || !v || typeof v !== 'object') return;
  if (Array.isArray(v)) {
    for (const x of v.slice(0, 50)) walkKeys(x, out, depth + 1);
    return;
  }
  for (const [k, x] of Object.entries(v)) {
    out.add(k);
    walkKeys(x, out, depth + 1);
  }
}

/**
 * Responses that carry more than a page needs: sensitive field names, and
 * personal data of several people in one response (counted by the masked
 * email fingerprints, so no value is ever read). Field names only.
 */
export function dataExposure(xs: ModuleExchange[], endpointLabel: (id: string) => string): ModuleResult {
  const per = new Map<string, { fields: Map<string, { sev: 'medium' | 'low' | 'info'; why: string }>; people: number; example: string }>();
  for (const x of xs) {
    if (x.status < 200 || x.status >= 300) continue;
    const text = x.entry.response.content.text;
    if (!text || !/json/i.test(x.entry.response.content.mimeType ?? header(x.entry.response.headers, 'content-type') ?? '')) continue;
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      continue;
    }
    const keys = new Set<string>();
    walkKeys(body, keys);
    const cur = per.get(x.endpointId) ?? { fields: new Map(), people: 0, example: x.id };
    for (const k of keys) {
      const hit = EXPOSURE_FIELDS.find(([re]) => re.test(k));
      if (hit) cur.fields.set(k, { sev: hit[1], why: hit[2] });
    }
    const people = new Set([...text.matchAll(/\[REDACTED:email:([0-9a-f]{8})\]/g)].map((m) => m[1])).size;
    if (people > cur.people) {
      cur.people = people;
      cur.example = x.id;
    }
    per.set(x.endpointId, cur);
  }
  const observations: Observation[] = [];
  const rows: (string | number)[][] = [];
  const rank = { medium: 0, low: 1, info: 2 } as const;
  for (const [endpointId, v] of per) {
    const label = endpointLabel(endpointId);
    const fields = [...v.fields.entries()].sort((a, b) => rank[a[1].sev] - rank[b[1].sev]);
    if (fields.length) {
      const worst = fields[0]![1].sev;
      observations.push({
        severity: worst,
        endpointId,
        title: `${label} returns ${[...new Set(fields.map(([, f]) => f.why))].join(', ')}`,
        detail: `Fields: ${fields.map(([k]) => k).join(', ')}. Check whether the page that calls this needs them, and whether every user who can call it may see them.`,
        evidence: [v.example],
      });
    }
    if (v.people >= 3) {
      observations.push({
        severity: 'medium',
        endpointId,
        title: `${label} returns the email addresses of ${v.people} people in one response`,
        detail: 'Check that the caller is allowed to see all of them (for example only their own team), and that the list is not wider than the page shows.',
        evidence: [v.example],
      });
    }
    if (fields.length || v.people >= 3) rows.push([label, fields.map(([k]) => k).join(', ') || '·', v.people]);
  }
  return {
    observations: observations.sort((a, b) => rank[a.severity as 'medium'] - rank[b.severity as 'medium']),
    table: { columns: ['Endpoint', 'Sensitive fields', 'People (emails) in one response'], rows },
    summary: `${rows.length} endpoints return data worth a second look`,
  };
}

export const PASSIVE_MODULES: ModuleManifest[] = [
  { id: 'data-exposure', name: 'Data exposure', kind: 'passive', description: 'Responses with sensitive field names, or the emails of several people at once.', lesson: 'Excessive data exposure: APIs often send more than the page shows.' },
  { id: 'program-rules', name: 'Program header rules', kind: 'passive', description: 'Requests missing the headers or User-Agent the program requires.', lesson: 'Why programs ask you to label research traffic, and how to set it in your proxy.' },
  { id: 'header-audit', name: 'Security headers', kind: 'passive', description: 'HSTS, CSP, framing, nosniff and version disclosure per host.', lesson: 'What each security header protects against.' },
  { id: 'cookie-audit', name: 'Cookie flags', kind: 'passive', description: 'HttpOnly, Secure and SameSite on every Set-Cookie.', lesson: 'How cookie flags limit theft and cross-site use.' },
  { id: 'cors-audit', name: 'CORS', kind: 'passive', description: 'Wildcard, null and reflected origins, with and without credentials.', lesson: 'When cross-origin reads become a vulnerability.' },
  { id: 'credentials-in-url', name: 'Credentials in URLs', kind: 'passive', description: 'Tokens, keys and passwords in query strings.', lesson: 'Why URLs leak through logs and Referer.' },
  { id: 'secrets-in-client-code', name: 'Secrets in client code', kind: 'passive', description: 'Known secret formats inside JavaScript and HTML responses.', lesson: 'Everything sent to the browser is public.' },
  { id: 'js-endpoint-mining', name: 'Endpoints in JavaScript', kind: 'passive', description: 'API paths referenced in client code but never seen in traffic.', lesson: 'Client code maps the server-side surface.' },
  { id: 'auth-matrix', name: 'Authorization matrix', kind: 'passive', description: 'Endpoints × identities with response statuses, from two or more sessions.', lesson: 'Spotting broken access control (IDOR) by comparing identities.' },
  { id: 'surface-diff', name: 'API surface diff', kind: 'passive', description: 'Endpoints added or gone between two imports.', lesson: 'New surface is less tested.', params: [{ name: 'importA', label: 'Earlier import', type: 'import-run' }, { name: 'importB', label: 'Later import', type: 'import-run' }] },
];

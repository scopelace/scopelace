import type { HarEntry } from '../har/schema.ts';

/**
 * Proof of concept for a report, built from stored (redacted) exchanges: the
 * request as raw HTTP, the response trimmed to what matters, a curl command
 * to reproduce it, and, when there is a baseline and a proof, what differs.
 * Masked values stay masked; the reader replaces them with a session of
 * their own test account.
 */

export type EvidenceRole = 'baseline' | 'proof';
export const EVIDENCE_ROLES: EvidenceRole[] = ['baseline', 'proof'];

export interface PocInput {
  role: EvidenceRole;
  caption: string | null;
  /** The test user who sent it, when known. */
  identity: string | null;
  entry: HarEntry;
}

export interface PocBlock {
  role: EvidenceRole;
  caption: string | null;
  identity: string | null;
  status: number;
  request: string;
  response: string;
  curl: string;
  /** The note written on this request in the proxy (Burp item comment, HAR comment). */
  note?: string;
}

const MAX_BODY = 3000;
const SKIP_HEADERS = /^(:|host$|content-length$|connection$|accept-encoding$|accept-language$|sec-|upgrade-insecure-requests$|priority$|cache-control$|pragma$)/i;
/** Response headers worth showing in a report; the rest is noise. */
const KEEP_RESPONSE = /^(content-type|location|set-cookie|www-authenticate|access-control-allow-origin|access-control-allow-credentials|content-disposition)$/i;

const trim = (s: string, max = MAX_BODY) => (s.length > max ? `${s.slice(0, max)}\n… (${s.length - max} more characters)` : s);
const pretty = (t: string | undefined) => {
  if (!t) return '';
  try {
    return JSON.stringify(JSON.parse(t), null, 2);
  } catch {
    return t;
  }
};
const sh = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

export function rawRequestOf(entry: HarEntry): string {
  const r = entry.request;
  let target = r.url;
  let host = '';
  try {
    const u = new URL(r.url);
    target = `${u.pathname}${u.search}`;
    host = u.host;
  } catch {
    // keep the URL as it is
  }
  const lines = [`${r.method} ${target} HTTP/1.1`, ...(host ? [`Host: ${host}`] : []), ...r.headers.filter((h) => !SKIP_HEADERS.test(h.name)).map((h) => `${h.name}: ${h.value}`)];
  const body = r.postData?.text;
  return body ? `${lines.join('\n')}\n\n${trim(pretty(body))}` : lines.join('\n');
}

export function rawResponseOf(entry: HarEntry): string {
  const res = entry.response;
  const lines = [`HTTP/1.1 ${res.status} ${res.statusText ?? ''}`.trimEnd(), ...res.headers.filter((h) => KEEP_RESPONSE.test(h.name)).map((h) => `${h.name}: ${h.value}`)];
  const body = res.content.text;
  return body ? `${lines.join('\n')}\n\n${trim(pretty(body))}` : lines.join('\n');
}

export function curlOf(entry: HarEntry): string {
  const r = entry.request;
  const parts = [`curl -i -X ${r.method} ${sh(r.url)}`, ...r.headers.filter((h) => !SKIP_HEADERS.test(h.name)).map((h) => `-H ${sh(`${h.name}: ${h.value}`)}`)];
  if (r.postData?.text) parts.push(`--data-raw ${sh(r.postData.text)}`);
  return parts.join(' \\\n  ');
}

export function pocBlock(input: PocInput): PocBlock {
  return {
    role: input.role,
    caption: input.caption,
    identity: input.identity,
    status: input.entry.response.status,
    request: rawRequestOf(input.entry),
    response: rawResponseOf(input.entry),
    curl: curlOf(input.entry),
    ...(typeof input.entry['comment'] === 'string' && input.entry['comment'].trim() && { note: input.entry['comment'].trim().slice(0, 1000) }),
  };
}

const json = (t: string | undefined): unknown => {
  try {
    return t ? JSON.parse(t) : undefined;
  } catch {
    return undefined;
  }
};

/** Top-level fields (or array length) of a JSON body, for a short comparison. */
function shape(v: unknown): Map<string, string> {
  const m = new Map<string, string>();
  if (Array.isArray(v)) m.set('(items)', String(v.length));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) m.set(k, typeof x === 'object' ? JSON.stringify(x).slice(0, 80) : String(x));
  return m;
}

/**
 * What differs between the baseline response and the proof: status, size and
 * the top-level JSON fields. Plain facts for the report; the person writing
 * it says what they mean.
 */
export function compareEvidence(baseline: HarEntry, proof: HarEntry): string[] {
  const out: string[] = [];
  const a = baseline.response;
  const b = proof.response;
  out.push(a.status === b.status ? `Both answered ${a.status}.` : `Status: ${a.status} for the baseline, ${b.status} for the proof.`);
  const la = a.content.text?.length ?? 0;
  const lb = b.content.text?.length ?? 0;
  out.push(la === lb ? `Same body size (${la} characters).` : `Body size: ${la} → ${lb} characters.`);
  const sa = shape(json(a.content.text));
  const sb = shape(json(b.content.text));
  if (sa.size || sb.size) {
    const same = [...sa.keys()].filter((k) => sb.has(k) && sa.get(k) === sb.get(k));
    const changed = [...sa.keys()].filter((k) => sb.has(k) && sa.get(k) !== sb.get(k));
    const onlyA = [...sa.keys()].filter((k) => !sb.has(k));
    const onlyB = [...sb.keys()].filter((k) => !sa.has(k));
    if (same.length) out.push(`Same value in both: ${same.slice(0, 8).join(', ')}${same.length > 8 ? ' …' : ''}.`);
    if (changed.length) out.push(`Different value: ${changed.slice(0, 8).join(', ')}${changed.length > 8 ? ' …' : ''}.`);
    if (onlyA.length) out.push(`Only in the baseline: ${onlyA.slice(0, 8).join(', ')}.`);
    if (onlyB.length) out.push(`Only in the proof: ${onlyB.slice(0, 8).join(', ')}.`);
  }
  return out;
}

/** Headers that change by themselves between two sends of the same request. */
const NOISY_REQUEST_HEADER = /^(:|content-length$|date$|x-request-id$|x-amzn-trace-id$|traceparent$|tracestate$|sec-|accept-encoding$|connection$|if-none-match$|if-modified-since$|priority$|cache-control$|pragma$)/i;

/** A change made to a request before it was sent again, sorted by what it means for testing. */
export interface RequestChange {
  kind: 'method' | 'path' | 'query' | 'header' | 'auth' | 'body';
  text: string;
}

const AUTH_HEADER = /^(authorization|cookie|x-api-key|x-auth-token|x-csrf-token|x-xsrf-token)$/i;

/**
 * What was changed in a request between its first send and a later one:
 * method, path segments, query values, headers (credentials apart) and
 * top-level JSON body fields. Values stay as stored, so secrets remain
 * masked fingerprints.
 */
export function requestChanges(first: HarEntry, later: HarEntry): RequestChange[] {
  const out: RequestChange[] = [];
  const a = first.request;
  const b = later.request;
  if (a.method !== b.method) out.push({ kind: 'method', text: `Method ${a.method} → ${b.method}` });
  let ua: URL | null = null;
  let ub: URL | null = null;
  try {
    ua = new URL(a.url);
    ub = new URL(b.url);
  } catch {
    // compare what we can
  }
  if (ua && ub) {
    const pa = ua.pathname.split('/');
    const pb = ub.pathname.split('/');
    if (pa.length !== pb.length) out.push({ kind: 'path', text: `Path ${ua.pathname} → ${ub.pathname}` });
    else pa.forEach((seg, i) => seg !== pb[i] && out.push({ kind: 'path', text: `Path segment ${seg || '(empty)'} → ${pb[i] || '(empty)'}` }));
    const keys = new Set([...ua.searchParams.keys(), ...ub.searchParams.keys()]);
    for (const k of keys) {
      const va = ua.searchParams.getAll(k).join(',');
      const vb = ub.searchParams.getAll(k).join(',');
      if (!ua.searchParams.has(k)) out.push({ kind: 'query', text: `Added ?${k}=${vb.slice(0, 80)}` });
      else if (!ub.searchParams.has(k)) out.push({ kind: 'query', text: `Removed ?${k}` });
      else if (va !== vb) out.push({ kind: 'query', text: `?${k}: ${va.slice(0, 60)} → ${vb.slice(0, 60)}` });
    }
  }
  const ha = new Map(a.headers.filter((h) => !NOISY_REQUEST_HEADER.test(h.name)).map((h) => [h.name.toLowerCase(), h.value]));
  const hb = new Map(b.headers.filter((h) => !NOISY_REQUEST_HEADER.test(h.name)).map((h) => [h.name.toLowerCase(), h.value]));
  for (const k of new Set([...ha.keys(), ...hb.keys()])) {
    const kind = AUTH_HEADER.test(k) ? 'auth' : 'header';
    if (!ha.has(k)) out.push({ kind, text: `Added header ${k}: ${hb.get(k)!.slice(0, 80)}` });
    else if (!hb.has(k)) out.push({ kind, text: `Removed header ${k}` });
    else if (ha.get(k) !== hb.get(k)) out.push({ kind, text: `${k}: ${ha.get(k)!.slice(0, 50)} → ${hb.get(k)!.slice(0, 50)}` });
  }
  const ba = a.postData?.text;
  const bb = b.postData?.text;
  if (ba !== bb) {
    const sa = shape(json(ba));
    const sb = shape(json(bb));
    if (sa.size || sb.size) {
      for (const k of new Set([...sa.keys(), ...sb.keys()])) {
        if (!sa.has(k)) out.push({ kind: 'body', text: `Added field ${k}: ${sb.get(k)}` });
        else if (!sb.has(k)) out.push({ kind: 'body', text: `Removed field ${k}` });
        else if (sa.get(k) !== sb.get(k)) out.push({ kind: 'body', text: `${k}: ${sa.get(k)} → ${sb.get(k)}` });
      }
    } else {
      out.push({ kind: 'body', text: `Body changed (${ba?.length ?? 0} → ${bb?.length ?? 0} characters)` });
    }
  }
  return out.slice(0, 20);
}

/** The proof-of-concept section of one finding, as Markdown. */
export function pocMarkdown(blocks: PocBlock[], comparison: string[]): string[] {
  if (blocks.length === 0) return [];
  const lines = ['**Proof of concept**', ''];
  for (const [i, b] of blocks.entries()) {
    const who = b.identity ? ` as ${b.identity}` : '';
    lines.push(`*${i + 1}. ${b.role === 'baseline' ? 'Baseline' : 'Proof'}${who}*${b.caption ? `: ${b.caption}` : ''}`, '', ...(b.note ? [`Proxy note: ${b.note.replace(/\s+/g, ' ')}`, ''] : []), '```http', b.request, '```', '', '```http', b.response, '```', '');
  }
  if (comparison.length) lines.push('*What differs*', '', ...comparison.map((c) => `- ${c}`), '');
  const proof = blocks.find((b) => b.role === 'proof') ?? blocks[blocks.length - 1]!;
  lines.push(
    '*Reproduce* (values shown as `[REDACTED:…]` were masked before storage: use a session of your own test account)',
    '',
    '```sh',
    proof.curl,
    '```',
    '',
  );
  return lines;
}

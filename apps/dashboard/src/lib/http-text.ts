import type { Exchange } from './api';

/** Headers that change on every response and only add noise to a comparison. */
export const VOLATILE = /^(date|age|expires|last-modified|etag|x-request-id|x-correlation-id|cf-ray|x-amzn-trace-id|server-timing|content-length)$/i;

const prettyJson = (t?: string) => {
  if (!t) return '';
  try {
    return JSON.stringify(JSON.parse(t), null, 2);
  } catch {
    return t;
  }
};

/** One side of a stored (redacted) exchange as readable HTTP text. */
export function exchangeText(x: Exchange, part: 'request' | 'response', hideVolatile = false, prettyBody = true): string {
  const e = x.entry;
  const pretty = prettyBody ? prettyJson : (t?: string) => t ?? '';
  const keep = (h: { name: string }) => !hideVolatile || !VOLATILE.test(h.name);
  if (part === 'request') {
    return [`${e.request.method} ${e.request.url}`, ...e.request.headers.filter(keep).map((h) => `${h.name}: ${h.value}`), '', pretty(e.request.postData?.text)].join('\n');
  }
  return [`HTTP ${e.response.status} ${e.response.statusText ?? ''}`.trim(), ...e.response.headers.filter(keep).map((h) => `${h.name}: ${h.value}`), '', pretty(e.response.content.text)].join('\n');
}

/** HTTP/2 pseudo-headers and hop-by-hop headers a client sets itself. */
const SKIP_IN_COPY = /^(:|host$|content-length$|connection$|accept-encoding$)/i;

/** The request as raw HTTP/1.1, to paste into Caido Replay or another proxy's editor. */
export function rawRequest(x: Exchange): string {
  const r = x.entry.request;
  const u = new URL(r.url);
  return [`${r.method} ${u.pathname}${u.search} HTTP/1.1`, `Host: ${u.host}`, ...r.headers.filter((h) => !SKIP_IN_COPY.test(h.name)).map((h) => `${h.name}: ${h.value}`), '', r.postData?.text ?? ''].join('\r\n');
}

const sh = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** The request as a curl command (masked values stay masked: put your own session back in). */
export function curlCommand(x: Exchange): string {
  const r = x.entry.request;
  const parts = [`curl -i -X ${r.method} ${sh(r.url)}`, ...r.headers.filter((h) => !SKIP_IN_COPY.test(h.name)).map((h) => `-H ${sh(`${h.name}: ${h.value}`)}`)];
  if (r.postData?.text) parts.push(`--data-raw ${sh(r.postData.text)}`);
  return parts.join(' \\\n  ');
}

/** True when the text still holds values the redactor masked. */
export const hasMasked = (s: string) => s.includes('[REDACTED:');

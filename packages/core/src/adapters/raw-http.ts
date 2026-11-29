import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import type { HarEntry } from '../har/schema.ts';

/**
 * Turns raw HTTP/1.x bytes, as proxies such as Caido store them, into a HAR
 * entry the import pipeline understands. Untrusted input: sizes are capped
 * and decompression is bounded.
 */

const MAX_DECOMPRESSED = 20 * 1024 * 1024;

interface Parsed {
  startLine: string;
  headers: { name: string; value: string }[];
  body: Buffer;
}

function split(raw: Buffer): Parsed {
  let end = raw.indexOf('\r\n\r\n');
  let sep = 4;
  if (end === -1) {
    end = raw.indexOf('\n\n');
    sep = 2;
  }
  const head = (end === -1 ? raw : raw.subarray(0, end)).toString('latin1');
  const body = end === -1 ? Buffer.alloc(0) : raw.subarray(end + sep);
  const [startLine = '', ...lines] = head.split(/\r?\n/);
  const headers = lines
    .map((l) => {
      const i = l.indexOf(':');
      return i === -1 ? null : { name: l.slice(0, i).trim(), value: l.slice(i + 1).trim() };
    })
    .filter((h): h is { name: string; value: string } => h !== null && h.name.length > 0);
  return { startLine, headers, body };
}

const header = (hs: { name: string; value: string }[], name: string) =>
  hs.find((h) => h.name.toLowerCase() === name)?.value;

function dechunk(body: Buffer): Buffer {
  const parts: Buffer[] = [];
  let pos = 0;
  while (pos < body.length) {
    const lineEnd = body.indexOf('\r\n', pos);
    if (lineEnd === -1) break;
    const size = parseInt(body.subarray(pos, lineEnd).toString('latin1').split(';')[0]!, 16);
    if (!Number.isFinite(size) || size <= 0) break;
    parts.push(body.subarray(lineEnd + 2, lineEnd + 2 + size));
    pos = lineEnd + 2 + size + 2;
  }
  return Buffer.concat(parts);
}

function decode(body: Buffer, hs: { name: string; value: string }[]): Buffer {
  let out = /chunked/i.test(header(hs, 'transfer-encoding') ?? '') ? dechunk(body) : body;
  const enc = (header(hs, 'content-encoding') ?? '').toLowerCase().trim();
  try {
    const opts = { maxOutputLength: MAX_DECOMPRESSED };
    if (enc === 'gzip' || enc === 'x-gzip') out = gunzipSync(out, opts);
    else if (enc === 'br') out = brotliDecompressSync(out, opts);
    else if (enc === 'deflate') out = inflateSync(out, opts);
  } catch {
    // keep the encoded bytes; they will be treated as binary
  }
  return out;
}

const TEXTUAL = /^(text\/|application\/(json|xml|javascript|x-www-form-urlencoded|graphql|.*\+json|.*\+xml))/i;

function bodyText(body: Buffer, mime: string): { text?: string; encoding?: string } {
  if (body.length === 0) return {};
  if (TEXTUAL.test(mime) || mime === '') return { text: body.toString('utf8') };
  return { text: body.toString('base64'), encoding: 'base64' };
}

export interface RawExchange {
  request: Buffer | string;
  response?: Buffer | string | null;
  isTls: boolean;
  host: string;
  port: number;
  startedAt: Date;
  durationMs?: number;
}

export function rawToHarEntry(x: RawExchange): HarEntry {
  const req = split(Buffer.isBuffer(x.request) ? x.request : Buffer.from(x.request, 'latin1'));
  const [method = 'GET', target = '/', httpVersion = 'HTTP/1.1'] = req.startLine.split(' ');
  const scheme = x.isTls ? 'https' : 'http';
  const defaultPort = x.isTls ? 443 : 80;
  const hostPart = x.port === defaultPort ? x.host : `${x.host}:${x.port}`;
  const url = /^https?:\/\//i.test(target) ? target : `${scheme}://${hostPart}${target.startsWith('/') ? target : `/${target}`}`;
  const reqMime = header(req.headers, 'content-type') ?? '';
  const reqBody = decode(req.body, req.headers);

  let response: HarEntry['response'] = { status: 0, statusText: 'No response', headers: [], content: { mimeType: '', size: 0 } };
  if (x.response) {
    const res = split(Buffer.isBuffer(x.response) ? x.response : Buffer.from(x.response, 'latin1'));
    const [, status = '0', ...reason] = res.startLine.split(' ');
    const mime = header(res.headers, 'content-type') ?? '';
    const body = decode(res.body, res.headers);
    response = {
      status: Number(status) || 0,
      statusText: reason.join(' '),
      headers: res.headers,
      content: { mimeType: mime, size: body.length, ...bodyText(body, mime) },
    };
  }

  const u = new URL(url);
  return {
    startedDateTime: x.startedAt.toISOString(),
    time: x.durationMs ?? 0,
    request: {
      method: method.toUpperCase(),
      url,
      httpVersion,
      headers: req.headers,
      queryString: [...u.searchParams].map(([name, value]) => ({ name, value })),
      ...(reqBody.length > 0 && { postData: { mimeType: reqMime, text: reqBody.toString('utf8') } }),
    },
    response,
  };
}

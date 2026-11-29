import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Har, rawToHarEntry } from '../src/index.ts';

describe('rawToHarEntry', () => {
  it('converts a raw request and a gzip, chunked response', () => {
    const json = Buffer.from('{"id":1001,"owner":"user-1001"}');
    const gz = gzipSync(json);
    const chunked = Buffer.concat([Buffer.from(`${gz.length.toString(16)}\r\n`), gz, Buffer.from('\r\n0\r\n\r\n')]);
    const response = Buffer.concat([
      Buffer.from('HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Encoding: gzip\r\nTransfer-Encoding: chunked\r\n\r\n'),
      chunked,
    ]);
    const e = rawToHarEntry({
      request: 'GET /api/orders/1001?x=1 HTTP/1.1\r\nHost: api.shoplab.test\r\nAuthorization: Bearer FAKE-TOKEN\r\n\r\n',
      response,
      isTls: true,
      host: 'api.shoplab.test',
      port: 443,
      startedAt: new Date('2026-11-20T10:00:00Z'),
      durationMs: 12,
    });
    expect(e.request.url).toBe('https://api.shoplab.test/api/orders/1001?x=1');
    expect(e.request.queryString).toEqual([{ name: 'x', value: '1' }]);
    expect(e.response.status).toBe(200);
    expect(e.response.content.text).toBe('{"id":1001,"owner":"user-1001"}');
    expect(Har.shape.log.shape.entries.element.safeParse(e).success).toBe(true);
  });

  it('keeps a non-default port and a request body, and handles a missing response', () => {
    const e = rawToHarEntry({
      request: 'POST /api/login HTTP/1.1\r\nHost: 127.0.0.1:4100\r\nContent-Type: application/json\r\n\r\n{"email":"alice@shoplab.test"}',
      response: null,
      isTls: false,
      host: '127.0.0.1',
      port: 4100,
      startedAt: new Date('2026-11-20T10:00:00Z'),
    });
    expect(e.request.url).toBe('http://127.0.0.1:4100/api/login');
    expect(e.request.postData?.text).toBe('{"email":"alice@shoplab.test"}');
    expect(e.response.status).toBe(0);
  });

  it('stores binary bodies as base64', () => {
    const e = rawToHarEntry({
      request: 'GET /logo.png HTTP/1.1\r\nHost: a.test\r\n\r\n',
      response: Buffer.concat([Buffer.from('HTTP/1.1 200 OK\r\nContent-Type: image/png\r\n\r\n'), Buffer.from([0x89, 0x50, 0x4e, 0x47])]),
      isTls: true,
      host: 'a.test',
      port: 443,
      startedAt: new Date(),
    });
    expect(e.response.content.encoding).toBe('base64');
  });
});

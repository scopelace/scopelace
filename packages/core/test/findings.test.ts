import { describe, expect, it } from 'vitest';
import { classifyFinding, cvssRating, requestChanges, scoreCvss } from '../src/index.ts';

describe('CVSS 3.1', () => {
  it.each([
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', 9.8, 'critical'],
    ['CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N', 6.5, 'medium'],
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N', 6.1, 'medium'],
    ['CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:C/C:H/I:H/A:H', 9.9, 'critical'],
    ['CVSS:3.1/AV:P/AC:H/PR:H/UI:R/S:U/C:L/I:N/A:N', 1.6, 'low'],
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N', 0, 'none'],
  ])('%s = %d', (vector, score, rating) => {
    expect(scoreCvss(vector)).toEqual({ vector, score, rating });
  });

  it('rejects incomplete or invalid vectors', () => {
    expect(scoreCvss('CVSS:3.1/AV:N/AC:L')).toBeNull();
    expect(scoreCvss('CVSS:3.1/AV:X/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H')).toBeNull();
    expect(scoreCvss('AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H')).toBeNull();
    expect(cvssRating(4)).toBe('medium');
  });

  it('normalises 3.0 vectors and metric order', () => {
    expect(scoreCvss('CVSS:3.0/A:H/I:H/C:H/S:U/UI:N/PR:N/AC:L/AV:N')?.vector).toBe('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H');
  });
});

describe('finding classes', () => {
  it('uses the CWE first, then words', () => {
    expect(classifyFinding({ title: 'Something', cwe: 'CWE-639' })).toBe('access-control');
    expect(classifyFinding({ title: 'IDOR on order details' })).toBe('access-control');
    expect(classifyFinding({ title: 'Reflected XSS in search' })).toBe('xss');
    expect(classifyFinding({ title: 'CORS allows any origin' })).toBe('config');
    expect(classifyFinding({ title: 'JWT accepted after logout' })).toBe('auth');
    expect(classifyFinding({ title: 'Stack trace on error' })).toBe('exposure');
    expect(classifyFinding({ title: 'Weird thing' })).toBe('other');
  });
});

describe('requestChanges', () => {
  const entry = (url: string, headers: { name: string; value: string }[], body?: string, method = 'GET') =>
    ({
      startedDateTime: '2026-01-01T00:00:00Z',
      time: 1,
      request: { method, url, httpVersion: 'HTTP/1.1', headers, queryString: [], cookies: [], headersSize: -1, bodySize: -1, ...(body && { postData: { mimeType: 'application/json', text: body } }) },
      response: { status: 200, statusText: 'OK', httpVersion: 'HTTP/1.1', headers: [], cookies: [], content: { size: 0, mimeType: 'application/json' }, redirectURL: '', headersSize: -1, bodySize: -1 },
      cache: {},
      timings: { send: 0, wait: 0, receive: 0 },
    }) as unknown as Parameters<typeof requestChanges>[0];

  it('lists what was changed before a resend, credentials apart, noise ignored', () => {
    const a = entry('https://api.example.test/orders/1001?view=full', [{ name: 'Authorization', value: 'Bearer [REDACTED:jwt:aaaa1111]' }, { name: 'Date', value: 'x' }], '{"qty":1,"role":"user"}', 'POST');
    const b = entry('https://api.example.test/orders/1002?view=full&debug=1', [{ name: 'Date', value: 'y' }], '{"qty":1,"role":"admin"}', 'POST');
    const c = requestChanges(a, b);
    expect(c).toEqual([
      { kind: 'path', text: 'Path segment 1001 → 1002' },
      { kind: 'query', text: 'Added ?debug=1' },
      { kind: 'auth', text: 'Removed header authorization' },
      { kind: 'body', text: 'role: user → admin' },
    ]);
    expect(requestChanges(a, a)).toEqual([]);
  });
});

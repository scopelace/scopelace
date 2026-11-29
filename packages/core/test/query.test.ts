import { describe, expect, it } from 'vitest';
import { matchQuery, parseQuery, QueryError, queryUsesUser, type HarEntry } from '../src/index.ts';

const ex = (o: { method?: string; url?: string; status?: number; body?: string; reqBody?: string; resHeaders?: [string, string][]; mime?: string; time?: number }): HarEntry => ({
  startedDateTime: '2026-11-20T10:00:00.000Z',
  time: o.time ?? 40,
  request: { method: o.method ?? 'GET', url: o.url ?? 'https://api.shop.test/api/orders/7?x=1', httpVersion: 'HTTP/1.1', headers: [{ name: 'Authorization', value: 'Bearer [REDACTED:jwt:aa11bb22]' }], queryString: [], ...(o.reqBody && { postData: { mimeType: 'application/json', text: o.reqBody } }) },
  response: { status: o.status ?? 200, statusText: 'OK', httpVersion: 'HTTP/1.1', headers: (o.resHeaders ?? [['Content-Type', 'application/json']]).map(([name, value]) => ({ name, value })), content: { size: 0, mimeType: o.mime ?? 'application/json', text: o.body ?? '{"id":7,"email":"[REDACTED:email:cc33dd44]"}' } },
} as HarEntry);

const q = (src: string, e: HarEntry, user: string | null = 'alice') => matchQuery(parseQuery(src), { entry: e, user });

describe('traffic query: matching', () => {
  const e = ex({});
  it.each([
    ['status:2xx', true],
    ['status:4xx', false],
    ['status=200 method=GET', true],
    ['status>=400', false],
    ['not status>=400', true],
    ['path:/api/orders', true],
    ['path:/api/users or path:/orders/', true],
    ['host~"^api\\."', true],
    ['host~"^www"', false],
    ['resp.body:email', true],
    ['body:"REDACTED:email"', true],
    ['type:json', true],
    ['resp.header.content-type:json', true],
    ['resp.header.x-frame-options:*', false],
    ['not resp.header.x-frame-options:*', true],
    ['req.header.authorization:bearer', true],
    ['req.header:"Authorization: Bearer"', true],
    ['user:alice', true],
    ['user=bob', false],
    ['size>10 time<100', true],
    ['orders', true],
    ['"x=1"', true],
    ['method=POST or (status:2xx and path:/api/)', true],
    ['method=POST or status:2xx and path:/nope', false],
    ['req.body:*', false],
    ['user!=bob', true],
  ])('%s → %s', (src, expected) => {
    expect(q(src, e)).toBe(expected);
  });

  it('an empty query matches everything', () => {
    expect(parseQuery('   ')).toBeNull();
    expect(matchQuery(null, { entry: e, user: null })).toBe(true);
  });

  it('a missing user is "not that user", never a match', () => {
    expect(q('user:alice', e, null)).toBe(false);
    expect(q('user!=alice', e, null)).toBe(true);
  });

  it('knows when users must be resolved', () => {
    expect(queryUsesUser(parseQuery('status:2xx'))).toBe(false);
    expect(queryUsesUser(parseQuery('status:2xx and not (user:bob or path:/x)'))).toBe(true);
  });
});

describe('traffic query: errors say where', () => {
  it.each([
    ['status:2xx and', 'The query ends too early', 14],
    ['(status:2xx', 'A bracket is not closed', 0],
    ['colour:red', 'Unknown field "colour"', 0],
    ['path>3', '">" compares numbers: use it with status, size or time', 4],
    ['size>big', '"big" is not a number', 5],
    ['path:"open', 'A quote is not closed', 5],
    ['status:', '"status:" needs a value', 6],
    ['host~"(a+)+$"', 'Regular expression: Nested repetition like (a+)+ is not allowed: it can make matching hang', 5],
    ['status:2xx )', 'Unexpected ")"', 11],
  ])('%s', (src, message, at) => {
    try {
      parseQuery(src);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(QueryError);
      expect((err as QueryError).message).toBe(message);
      expect((err as QueryError).at).toBe(at);
    }
  });

  it('refuses very long or very large queries', () => {
    expect(() => parseQuery('a'.repeat(1001))).toThrow(/limited to 1000/);
    expect(() => parseQuery(Array.from({ length: 51 }, (_, i) => `w${i}`).join(' '))).toThrow(/At most 50 terms/);
  });
});

import { describe, expect, it } from 'vitest';
import { draftAssertions, findChecks, type CheckExchange, type HarEntry } from '../src/index.ts';

const T0 = new Date('2026-11-20T10:00:00Z');
const T1 = new Date('2026-11-21T10:00:00Z');
let n = 0;
function x(endpointId: string, url: string, o: { status?: number; body?: string; who?: string; at?: Date; time?: number; mime?: string; headers?: { name: string; value: string }[]; method?: string } = {}): CheckExchange {
  const entry: HarEntry = {
    startedDateTime: (o.at ?? T0).toISOString(),
    time: o.time ?? 50,
    request: { method: o.method ?? 'GET', url, headers: [] },
    response: { status: o.status ?? 200, headers: [{ name: 'Content-Type', value: o.mime ?? 'application/json' }, ...(o.headers ?? [])], content: { mimeType: o.mime ?? 'application/json', text: o.body ?? '{}' } },
  };
  return { id: `x${++n}`, endpointId, startedAt: o.at ?? T0, entry, who: o.who ?? 'aaaa1111' };
}
const ep = (id: string, method: string, path: string, firstSeenAt = T0) => ({ id, method, host: 'app.test', pathTemplate: path, firstSeenAt });
const users = { aaaa1111: 'Alice', bbbb2222: 'Bob' };
const kinds = (cs: { kind: string }[]) => cs.map((c) => c.kind);

describe('checks from captured traffic', () => {
  it('flags an object route only one test user has called, with the requests', () => {
    const cs = findChecks({ endpoints: [ep('o', 'GET', '/api/orders/{id}')], exchanges: [x('o', 'https://app.test/api/orders/7')], users, since: null });
    const c = cs.find((k) => k.kind === 'one-user')!;
    expect(c.title).toContain('Only Alice');
    expect(c.exampleIds).toHaveLength(1);
    expect(c.role).toBe('research');
  });

  it('finds secret-looking fields by name, once per field across endpoints, but not on login', () => {
    const body = JSON.stringify({ id: 1, apiKey: '[REDACTED:field:ab12cd34]' });
    const cs = findChecks({
      endpoints: [ep('me', 'GET', '/api/me'), ep('u', 'GET', '/api/users/{id}'), ep('l', 'POST', '/api/login')],
      exchanges: [x('me', 'https://app.test/api/me', { body }), x('u', 'https://app.test/api/users/2', { body, who: 'bbbb2222' }), x('u', 'https://app.test/api/users/2', { body }), x('l', 'https://app.test/api/login', { method: 'POST', body: JSON.stringify({ token: 'x' }) })],
      users, since: null,
    });
    const leaks = cs.filter((c) => c.kind === 'sensitive-field');
    expect(leaks).toHaveLength(1);
    expect(leaks[0]!.title).toContain('$.apiKey, seen on 2 endpoints');
  });

  it('ignores static files entirely', () => {
    const cs = findChecks({ endpoints: [ep('s', 'GET', '/resources/images/check-circle.svg')], exchanges: [x('s', 'https://app.test/resources/images/check-circle.svg', { mime: 'image/svg+xml', time: 5000 }), x('s', 'https://app.test/resources/images/check-circle.svg', { time: 5000 }), x('s', 'https://app.test/resources/images/check-circle.svg', { time: 5000 })], users, since: null });
    expect(cs).toEqual([]);
  });

  it('cookie flags, verbose errors and missing headers on signed-in pages', () => {
    const cs = findChecks({
      endpoints: [ep('h', 'GET', '/account'), ep('e', 'POST', '/api/search')],
      exchanges: [
        x('h', 'https://app.test/account', { mime: 'text/html', body: '<html>', headers: [{ name: 'Set-Cookie', value: 'session=[REDACTED:cookie:11112222]; Path=/' }] }),
        x('e', 'https://app.test/api/search', { method: 'POST', status: 500, mime: 'text/plain', body: 'Error\nSQLSTATE[42000]: Syntax error near "x"' }),
      ],
      users, since: null,
    });
    expect(kinds(cs)).toEqual(expect.arrayContaining(['cookie-flags', 'verbose-error', 'missing-headers']));
    expect(cs.find((c) => c.kind === 'cookie-flags')!.title).toContain('Secure, HttpOnly, SameSite');
    expect(cs.find((c) => c.kind === 'verbose-error')!.seen[0]).toContain('SQLSTATE[42000]');
  });

  it('marks what changed since the last import as new: fields, errors, login', () => {
    const cs = findChecks({
      endpoints: [ep('p', 'GET', '/api/profile'), ep('l', 'POST', '/api/login')],
      exchanges: [
        x('p', 'https://app.test/api/profile', { body: '{"name":"a"}' }),
        x('p', 'https://app.test/api/profile', { at: T1, body: '{"name":"a","role":"user"}' }),
        x('p', 'https://app.test/api/profile', { at: T1, status: 502 }),
        x('p', 'https://app.test/api/profile', { at: T1, status: 502 }),
        x('l', 'https://app.test/api/login', { method: 'POST', headers: [{ name: 'Set-Cookie', value: 'sid=[REDACTED:cookie:1]; Secure; HttpOnly; SameSite=Lax' }] }),
        x('l', 'https://app.test/api/login', { method: 'POST', at: T1, headers: [{ name: 'Set-Cookie', value: 'sid=[REDACTED:cookie:1]; Secure' }] }),
      ],
      users, since: T1,
    });
    const fresh = cs.filter((c) => c.isNew);
    expect(kinds(fresh)).toEqual(expect.arrayContaining(['field-change', 'error-spike', 'login-changed']));
    expect(cs[0]!.isNew).toBe(true);
  });

  it('slow endpoints and the same request answering differently', () => {
    const cs = findChecks({
      endpoints: [ep('r', 'GET', '/api/report')],
      exchanges: [x('r', 'https://app.test/api/report', { time: 3000 }), x('r', 'https://app.test/api/report', { time: 3500 }), x('r', 'https://app.test/api/report', { time: 2500, status: 503 })],
      users, since: null,
    });
    expect(kinds(cs)).toEqual(expect.arrayContaining(['slow', 'inconsistent']));
  });

  it('drafts assertions per endpoint from the traffic', () => {
    const a = draftAssertions({ endpoints: [ep('me', 'GET', '/api/me')], exchanges: [x('me', 'https://app.test/api/me', { body: '{"id":1,"email":"x"}' }), x('me', 'https://app.test/api/me', { status: 401, who: 'anonymous' })], users, since: null });
    expect(a[0]).toMatchObject({ endpoint: 'GET app.test/api/me', expect: { status: 200, contentType: 'application/json', fields: ['id', 'email'] }, allowedFor: ['Alice'], refusedFor: ['no credentials'] });
  });

  it('finds the same write accepted twice within a second, not two different bodies or a slow repeat', () => {
    const at = (ms: number) => new Date(T0.getTime() + ms);
    const post = (ms: number, body: string, status = 201) => {
      const e = x('p', 'https://app.test/api/orders', { method: 'POST', at: at(ms), status });
      e.entry.request.postData = { mimeType: 'application/json', text: body };
      return e;
    };
    const cs = findChecks({ endpoints: [ep('p', 'POST', '/api/orders')], exchanges: [post(0, '{"item":1}'), post(300, '{"item":1}'), post(5000, '{"item":1}'), post(5200, '{"item":2}')], users, since: null });
    const c = cs.find((k) => k.kind === 'double-submit')!;
    expect(c.role).toBe('qa');
    expect(c.seen[0]).toBe('1 pair, 300 ms apart, by Alice');
    expect(c.exampleIds).toHaveLength(2);
    const refused = findChecks({ endpoints: [ep('p', 'POST', '/api/orders')], exchanges: [post(0, '{"item":1}'), post(300, '{"item":1}', 409)], users, since: null });
    expect(kinds(refused)).not.toContain('double-submit');
  });

  it('finds a burst of calls to one endpoint by one user (N+1), not the same number spread out', () => {
    const at = (ms: number) => new Date(T0.getTime() + ms);
    const burst = Array.from({ length: 12 }, (_, i) => x('i', `https://app.test/api/items/${i}`, { at: at(i * 100) }));
    const c = findChecks({ endpoints: [ep('i', 'GET', '/api/items/{id}')], exchanges: burst, users, since: null }).find((k) => k.kind === 'burst')!;
    expect(c.title).toBe('GET /api/items/{id} was called 12 times within 2 seconds');
    expect(c.seen[1]).toBe('12 different URLs: one per item');
    const spread = Array.from({ length: 12 }, (_, i) => x('i', `https://app.test/api/items/${i}`, { at: at(i * 1000) }));
    expect(kinds(findChecks({ endpoints: [ep('i', 'GET', '/api/items/{id}')], exchanges: spread, users, since: null }))).not.toContain('burst');
  });
});

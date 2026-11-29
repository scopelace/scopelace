import { describe, expect, it } from 'vitest';
import { authMatrix, cookieAudit, dataExposure, corsAudit, credentialsInUrl, headerAudit, jsEndpointMining, secretsInClientCode, surfaceDiffBetween, type HarEntry, type ModuleExchange } from '../src/index.ts';

let n = 0;
const x = (o: { url?: string; status?: number; reqHeaders?: [string, string][]; resHeaders?: [string, string][]; mime?: string; body?: string; endpointId?: string; importRunId?: string }): ModuleExchange => {
  const url = o.url ?? 'https://api.lab.test/api/orders/1001';
  const u = new URL(url);
  return {
    id: `x${++n}`,
    endpointId: o.endpointId ?? 'ep-orders',
    importRunId: o.importRunId ?? 'run-1',
    method: 'GET',
    host: u.host,
    path: u.pathname,
    status: o.status ?? 200,
    entry: {
      startedDateTime: '2026-11-20T10:00:00Z',
      time: 1,
      request: { method: 'GET', url, headers: (o.reqHeaders ?? []).map(([name, value]) => ({ name, value })) },
      response: { status: o.status ?? 200, headers: (o.resHeaders ?? []).map(([name, value]) => ({ name, value })), content: { mimeType: o.mime ?? 'application/json', text: o.body ?? '' } },
    } as HarEntry,
  };
};

describe('passive modules', () => {
  it('header audit finds missing protections once per host', () => {
    const r = headerAudit([x({ mime: 'text/html', resHeaders: [['Server', 'nginx/1.18.0']] }), x({ mime: 'text/html' })]);
    const titles = r.observations.map((o) => o.title);
    expect(titles).toEqual(expect.arrayContaining(['No Strict-Transport-Security', 'HTML page without Content-Security-Policy', 'Version disclosed in server']));
    expect(r.observations.find((o) => o.title === 'No Strict-Transport-Security')!.evidence).toHaveLength(2);
  });

  it('cookie audit checks each flag', () => {
    const r = cookieAudit([x({ resHeaders: [['Set-Cookie', 'session=[REDACTED:cookie:ab12cd34]; Path=/']] })]);
    expect(r.observations.map((o) => o.title)).toEqual(['Cookie "session" readable by JavaScript (no HttpOnly)', 'Cookie "session" may be sent over HTTP (no Secure)', 'Cookie "session" has no SameSite']);
    expect(cookieAudit([x({ resHeaders: [['Set-Cookie', 's=1; HttpOnly; Secure; SameSite=Lax']] })]).observations).toHaveLength(0);
  });

  it('CORS audit flags reflected origins with credentials', () => {
    const r = corsAudit([x({ reqHeaders: [['Origin', 'https://evil.test']], resHeaders: [['Access-Control-Allow-Origin', 'https://evil.test'], ['Access-Control-Allow-Credentials', 'true']] })]);
    expect(r.observations[0]!.title).toBe('CORS reflects the request Origin with credentials');
  });

  it('flags credentials in URLs and secrets in client code', () => {
    expect(credentialsInUrl([x({ url: 'https://api.lab.test/cb?token=[REDACTED:param:ab12cd34]' })]).observations).toHaveLength(1);
    const js = x({ url: 'https://lab.test/app.js', mime: 'application/javascript', body: 'const k="[REDACTED:aws-key:0011aabb]";' });
    expect(secretsInClientCode([js]).observations[0]!.title).toBe('aws-key shipped to the browser');
  });

  it('mines unseen API paths from JavaScript', () => {
    const js = x({ url: 'https://lab.test/app.js', mime: 'application/javascript', body: 'fetch("/api/orders/" + id); fetch(`/api/admin/export`); fetch("/api/products")' });
    const r = jsEndpointMining([js], new Set(['/api/products']));
    expect(r.observations.map((o) => o.title)).toEqual(['Path in client code: /api/orders/', 'Path in client code: /api/admin/export']);
  });

  it('auth matrix compares identities on ID-based endpoints', () => {
    const alice = ['Authorization', 'Bearer [REDACTED:jwt:aaaaaaaa]'] as [string, string];
    const bob = ['Authorization', 'Bearer [REDACTED:jwt:bbbbbbbb]'] as [string, string];
    const r = authMatrix(
      [x({ reqHeaders: [alice] }), x({ url: 'https://api.lab.test/api/orders/1002', reqHeaders: [bob] }), x({ endpointId: 'ep-products', url: 'https://api.lab.test/api/products' })],
      (id) => (id === 'ep-orders' ? 'GET /api/orders/{id}' : 'GET /api/products'),
    );
    expect(r.table!.columns).toHaveLength(4);
    expect(r.observations[0]!.title).toBe('Several identities read GET /api/orders/{id}');
  });

  it('diffs the surface between two imports', () => {
    const r = surfaceDiffBetween([x({ importRunId: 'a' }), x({ importRunId: 'b' }), x({ importRunId: 'b', endpointId: 'ep-new' })], 'a', 'b', (e) => e);
    expect(r.summary).toBe('1 endpoints added, 0 not seen again');
  });
});

describe('data exposure', () => {
  it('flags sensitive field names and several people\'s emails, by field name and fingerprint only', () => {
    const users = JSON.stringify([1, 2, 3].map((i) => ({ id: i, email: `[REDACTED:email:0000000${i}]`, role: 'user' })));
    const me = JSON.stringify({ id: 1, profile: { phone: '[REDACTED:phone:aa]', password_hash: 'x' } });
    const r = dataExposure(
      [x({ endpointId: 'ep-users', body: users }), x({ endpointId: 'ep-me', body: me }), x({ endpointId: 'ep-ok', body: '{"id":1,"name":"x"}' }), x({ endpointId: 'ep-err', status: 500, body: '{"password":"x"}' })],
      (id) => id,
    );
    expect(r.observations.map((o) => [o.severity, o.title])).toEqual([
      ['medium', 'ep-users returns the email addresses of 3 people in one response'],
      ['medium', 'ep-me returns password or second-factor material, phone number'],
      ['info', 'ep-users returns internal role or flag'],
    ]);
    expect(r.table?.rows).toHaveLength(2);
  });
});

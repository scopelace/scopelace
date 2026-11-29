import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.factory';
import { migrate, signIn } from './helpers';
import { loadConfig, type AppConfig } from '../src/config';

const root = resolve(__dirname, '..', '..', '..');
const scope = JSON.parse(readFileSync(join(root, 'examples/scopes/shoplab.scope.json'), 'utf8')) as Record<string, unknown>;
const har = readFileSync(join(root, 'examples/synthetic-traffic/shoplab-basic.har'));

let dir: string;
let config: AppConfig;
let app: INestApplication;
let cookie = '';

const host = () => `127.0.0.1:${config.port}`;
const get = (path: string) => request(app.getHttpServer()).get(path).set('Host', host()).set('Cookie', cookie);
const post = (path: string) =>
  request(app.getHttpServer()).post(path).set('Host', host()).set('Cookie', cookie).set('X-ScopeLace-Client', '1');
const upload = (path: string, file: Buffer = har, name = 'shoplab-basic.har') =>
  post(path).attach('file', file, name);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scopelace-api-test-'));
  const env = {
    ...process.env,
    SCOPELACE_DATA_DIR: dir,
    DATABASE_URL: `file:${join(dir, 'test.db')}`,
    SCOPELACE_MAX_UPLOAD_BYTES: String(1_000_000),
  };
  migrate(env);
  config = loadConfig(env);
  app = await createApp(config, false);
  await app.init();
  cookie = await signIn(app, host());
});

afterAll(async () => {
  await app?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('config', () => {
  it('refuses to listen on a non-loopback address', () => {
    expect(() => loadConfig({ SCOPELACE_HOST: '0.0.0.0' })).toThrow(/loopback/);
  });
});

describe('programs list', () => {
  it('marks the demo labs, and only them', async () => {
    await post('/api/programs').send({ ...scope, id: 'shoplab-live', name: 'ShopLab live' }).expect(201);
    await post('/api/programs').send({ ...scope, id: 'my-own-app', name: 'My own app' }).expect(201);
    const list = (await get('/api/programs').expect(200)).body as { id: string; lab: boolean }[];
    expect(list.find((p) => p.id === 'shoplab-live')?.lab).toBe(true);
    expect(list.find((p) => p.id === 'my-own-app')?.lab).toBe(false);
  });
});

describe('local-only guard', () => {
  it('serves health on a loopback host', async () => {
    const res = await get('/api/health').expect(200);
    expect(res.body).toMatchObject({ status: 'ok', database: 'ok' });
  });

  it('refuses a foreign Host header (DNS rebinding)', async () => {
    await request(app.getHttpServer()).get('/api/health').set('Host', `evil.test:${config.port}`).expect(403);
  });

  it('refuses a request from another website', async () => {
    await get('/api/programs').set('Origin', 'https://evil.test').expect(403);
  });

  it('refuses writes without the client header', async () => {
    await request(app.getHttpServer()).post('/api/programs').set('Host', host()).set('Cookie', cookie).send(scope).expect(403);
  });

  it('refuses cross-site writes even with the header', async () => {
    await post('/api/programs').set('Sec-Fetch-Site', 'cross-site').send(scope).expect(403);
  });

  it('allows the dashboard origin', async () => {
    await get('/api/programs').set('Origin', 'http://localhost:5173').expect(200);
  });
});

describe('programs', () => {
  it('rejects an invalid scope and lists every problem', async () => {
    const res = await post('/api/programs')
      .send({ ...scope, rules: [{ kind: 'include', host: '*.com' }] })
      .expect(400);
    expect(res.body.issues[0].path).toBe('rules.0.host');
  });

  it('creates the ShopLab program', async () => {
    await post('/api/programs').send(scope).expect(201);
    await post('/api/programs').send(scope).expect(409);
    const res = await get('/api/programs/shoplab-local').expect(200);
    expect(res.body.name).toBe('ShopLab (local demo app)');
  });
});

describe('HAR import', () => {
  it('previews without storing anything', async () => {
    const res = await upload('/api/programs/shoplab-local/imports?dryRun=true').expect(201);
    expect(res.body).toMatchObject({ dryRun: true, importRunId: null, kept: 6, refused: { total: 3 } });
    expect((await get('/api/programs/shoplab-local/endpoints').expect(200)).body).toHaveLength(0);
  });

  it('imports in-scope traffic and reports what was refused', async () => {
    const res = await upload('/api/programs/shoplab-local/imports').expect(201);
    expect(res.body).toMatchObject({
      dryRun: false,
      adapter: 'har',
      totalEntries: 9,
      kept: 6,
      duplicates: 0,
      refused: {
        total: 3,
        byReason: { excluded: 2, 'no-include-match': 1 },
        byHost: { 'api.shoplab.test': 1, 'admin.shoplab.test': 1, 'cdn.thirdparty.test': 1 },
      },
      endpoints: { touched: 5, new: 5 },
    });
    expect(res.body.importRunId).toEqual(expect.any(String));
  });

  it('builds the endpoint inventory', async () => {
    const res = await get('/api/programs/shoplab-local/endpoints').expect(200);
    const rows = (res.body as { method: string; host: string; pathTemplate: string; hitCount: number; queryParams: string[]; bodyParams: string[] }[])
      .map((e) => `${e.method} ${e.host}${e.pathTemplate} x${e.hitCount}`);
    expect(rows).toEqual([
      'POST api.shoplab.test/api/cart/coupon x1',
      'POST api.shoplab.test/api/login x1',
      'GET api.shoplab.test/api/orders/{id} x2',
      'GET api.shoplab.test/api/products x1',
      'GET shop.shoplab.test/ x1',
    ]);
    const products = res.body.find((e: { pathTemplate: string }) => e.pathTemplate === '/api/products');
    expect(products.queryParams).toEqual(['category', 'page']);
    const login = res.body.find((e: { pathTemplate: string }) => e.pathTemplate === '/api/login');
    expect(login.bodyParams).toEqual(['email', 'password']);
  });

  it('serves redacted exchanges', async () => {
    const list = await get('/api/programs/shoplab-local/exchanges').expect(200);
    expect(list.body).toHaveLength(6);
    expect(list.body[0].entry).toBeUndefined();
    const order = list.body.find((x: { path: string }) => x.path === '/api/orders/1001');
    const one = await get(`/api/programs/shoplab-local/exchanges/${order.id}`).expect(200);
    const auth = one.body.entry.request.headers.find((h: { name: string }) => h.name === 'Authorization');
    expect(auth.value).toMatch(/^Bearer \[REDACTED:jwt:[0-9a-f]{8}\]$/);
  });

  it('writes no secret and no out-of-scope URL to disk', () => {
    const bytes = ['test.db', 'test.db-wal', 'test.db-journal']
      .map((f) => join(dir, f))
      .filter((f) => existsSync(f) && statSync(f).size > 0)
      .map((f) => readFileSync(f).toString('latin1'))
      .join('');
    expect(bytes.length).toBeGreaterThan(0);
    for (const forbidden of ['FAKE', 'EXAMPLE', 'alice@example.com', 'eyJhbGci', 'payments/callback', 'analytics.js', 'admin.shoplab.test/login']) {
      expect(bytes.includes(forbidden), forbidden).toBe(false);
    }
  });

  it('skips duplicates on re-import', async () => {
    const res = await upload('/api/programs/shoplab-local/imports').expect(201);
    expect(res.body).toMatchObject({ kept: 0, duplicates: 6, endpoints: { touched: 0, new: 0 } });
    const orders = (await get('/api/programs/shoplab-local/endpoints').expect(200)).body.find(
      (e: { pathTemplate: string }) => e.pathTemplate === '/api/orders/{id}',
    );
    expect(orders.hitCount).toBe(2);
    const history = await get('/api/programs/shoplab-local/imports').expect(200);
    expect(history.body.map((r: { keptEntries: number }) => r.keptEntries)).toEqual([0, 6]);
  });

  it('rejects files it cannot read', async () => {
    await upload('/api/programs/shoplab-local/imports', Buffer.from('hello'), 'notes.txt').expect(415);
    await upload('/api/programs/shoplab-local/imports', Buffer.from('{"log": broken'), 'x.har').expect(400);
    const res = await upload('/api/programs/shoplab-local/imports', Buffer.from('{"log":{"entries":[{}]}}'), 'x.har').expect(400);
    expect(res.body.issues.length).toBeGreaterThan(0);
  });

  it('rejects files over the upload limit', async () => {
    await upload('/api/programs/shoplab-local/imports', Buffer.alloc(1_100_000, 32), 'big.har').expect(413);
  });

  it('refuses imports while the kill switch is on', async () => {
    await post('/api/programs').send({ ...scope, id: 'stopped-lab', killSwitch: true }).expect(201);
    await upload('/api/programs/stopped-lab/imports').expect(409);
  });

  it('returns 404 for an unknown program', async () => {
    await upload('/api/programs/nope/imports').expect(404);
  });
});

describe('audit trail', () => {
  it('records what happened, newest first', async () => {
    const res = await get('/api/audit').expect(200);
    const actions = (res.body as { action: string }[]).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['program.created', 'import.previewed', 'import.completed', 'import.refused']));
    expect(actions[0]).toBe('import.refused');
  });
});

describe('graphs', () => {
  it('returns the attack surface with refused hosts locked out', async () => {
    const res = await get('/api/programs/shoplab-local/graph/surface').expect(200);
    expect(res.body.endpoints).toHaveLength(5);
    expect(res.body.refusedHosts.map((h: { host: string }) => h.host).sort()).toEqual(['admin.shoplab.test', 'cdn.thirdparty.test']);
  });

  it('finds the login issuing credentials used by orders and coupon', async () => {
    const eps = (await get('/api/programs/shoplab-local/endpoints').expect(200)).body as { id: string; pathTemplate: string }[];
    const idOf = (p: string) => eps.find((e) => e.pathTemplate === p)!.id;
    const rel = await get('/api/programs/shoplab-local/graph/relations').expect(200);
    const issues = rel.body.edges.filter((e: { kind: string; source: string }) => e.kind === 'issues' && e.source === idOf('/api/login'));
    expect(issues.map((e: { target: string }) => e.target).sort()).toEqual([idOf('/api/cart/coupon'), idOf('/api/orders/{id}')].sort());
    const kase = await get(`/api/programs/shoplab-local/endpoints/${idOf('/api/orders/{id}')}/case`).expect(200);
    expect(kase.body.recent).toHaveLength(2);
    expect(kase.body.related.some((r: { direction: string }) => r.direction === 'issued-by')).toBe(true);
  });
});

describe('more importers and the declared surface', () => {
  const b64 = (s: string) => Buffer.from(s).toString('base64');
  const burpItem = (path: string) => `<item><time>Thu Nov 20 10:00:00 UTC 2026</time><host ip="">api.shoplab.test</host><port>443</port><protocol>https</protocol>
<request base64="true"><![CDATA[${b64(`GET ${path} HTTP/1.1\r\nHost: api.shoplab.test\r\nCookie: session=FAKE-BURP-EXAMPLE\r\n\r\n`)}]]></request>
<status>200</status><response base64="true"><![CDATA[${b64('HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{"ok":true}')}]]></response></item>`;
  const burp = `<?xml version="1.0"?>\n<items burpVersion="2026.1">${burpItem('/api/wishlist/77')}</items>`;

  it('imports Burp XML as traffic', async () => {
    const res = await upload('/api/programs/shoplab-local/imports', Buffer.from(burp), 'burp-export.xml').expect(201);
    expect(res.body).toMatchObject({ adapter: 'burp-xml', kept: 1 });
  });

  it('refuses XML with entity declarations (XXE)', async () => {
    const xxe = burp.replace('<?xml version="1.0"?>', '<?xml version="1.0"?><!DOCTYPE items [<!ENTITY x SYSTEM "file:///etc/passwd">]>');
    const res = await upload('/api/programs/shoplab-local/imports', Buffer.from(xxe), 'burp-export.xml').expect(400);
    expect(res.body.message).toMatch(/DOCTYPE or ENTITY/);
  });

  it('imports OpenAPI, Postman and curl as declared surface, not traffic', async () => {
    const openapi = readFileSync(join(root, 'examples/declared/shoplab-openapi.yaml'));
    const r1 = await upload('/api/programs/shoplab-local/imports', openapi, 'shoplab-openapi.yaml').expect(201);
    expect(r1.body).toMatchObject({ adapter: 'openapi', kept: 5 });
    const pm = { info: { _postman_id: 'x', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' }, item: [{ name: 'Me', request: { method: 'GET', url: 'https://api.shoplab.test/api/me' } }, { name: 'Elsewhere', request: { method: 'GET', url: 'https://cdn.thirdparty.test/x' } }] };
    const r2 = await upload('/api/programs/shoplab-local/imports', Buffer.from(JSON.stringify(pm)), 'collection.json').expect(201);
    expect(r2.body).toMatchObject({ adapter: 'postman', kept: 1, refused: { total: 1 } });
    const r3 = await upload('/api/programs/shoplab-local/imports', Buffer.from("curl 'https://api.shoplab.test/api/cart' -X DELETE"), 'commands.txt').expect(201);
    expect(r3.body).toMatchObject({ adapter: 'curl', kept: 1 });
    const exchanges = (await get('/api/programs/shoplab-local/exchanges?take=500').expect(200)).body as unknown[];
    expect(exchanges).toHaveLength(7);
  });

  it('shows documented-but-unseen and seen-but-undocumented endpoints', async () => {
    const d = (await get('/api/programs/shoplab-local/surface-diff').expect(200)).body;
    const notSeen = d.documentedNotSeen.map((x: { method: string; pathTemplate: string }) => `${x.method} ${x.pathTemplate}`);
    expect(notSeen).toEqual(expect.arrayContaining(['POST /api/orders/{orderId}/refund', 'GET /api/me', 'DELETE /api/cart']));
    const undocumented = d.seenNotDocumented.map((x: { method: string; pathTemplate: string }) => `${x.method} ${x.pathTemplate}`);
    expect(undocumented).toEqual(expect.arrayContaining(['GET /', 'GET /api/wishlist/{id}']));
    expect(d.matched).toBe(4);
  });
});

describe('operations and passive modules', () => {
  let opId = '';

  it('lists module manifests with their kind', async () => {
    const mods = (await get('/api/modules').expect(200)).body as { id: string; kind: string }[];
    expect(mods.find((m) => m.id === 'auth-matrix')).toMatchObject({ kind: 'passive' });
  });

  it('creates an operation and runs passive modules inside it', async () => {
    opId = (await post('/api/programs/shoplab-local/operations').send({ name: 'Week 1 review', objective: 'Passive review of captured traffic' }).expect(201)).body.id;
    const headers = await post(`/api/operations/${opId}/modules/header-audit/run`).send({}).expect(201);
    expect(headers.body.result.observations.map((o: { title: string }) => o.title)).toContain('No Strict-Transport-Security');
    const cookies = await post(`/api/operations/${opId}/modules/cookie-audit/run`).send({}).expect(201);
    expect(cookies.body.result.summary).toMatch(/All cookies seen carry/);
    const matrix = await post(`/api/operations/${opId}/modules/auth-matrix/run`).send({}).expect(201);
    expect(matrix.body.result.table.columns[0]).toBe('Endpoint');
  });

  it('promotes an observation to an unverified hypothesis', async () => {
    const run = (await get(`/api/operations/${opId}/runs`).expect(200)).body.find((r: { moduleId: string }) => r.moduleId === 'header-audit');
    const h = await post(`/api/module-runs/${run.id}/promote`).send({ index: 0 }).expect(201);
    expect(h.body).toMatchObject({ source: 'module', status: 'unverified', model: 'header-audit' });
  });

  it('needs two different imports for a surface diff', async () => {
    await post(`/api/operations/${opId}/modules/surface-diff/run`).send({ params: { importA: 'x', importB: 'x' } }).expect(400);
  });

  it('refuses unknown modules, closed operations and a stopped program', async () => {
    await post(`/api/operations/${opId}/modules/nope/run`).send({}).expect(404);
    await post(`/api/operations/${opId}/close`).expect(201);
    await post(`/api/operations/${opId}/modules/header-audit/run`).send({}).expect(409);
    await post('/api/programs/stopped-lab/operations').send({ name: 'Blocked', objective: 'Should be refused' }).expect(409);
    const audit = (await get('/api/audit').expect(200)).body as { action: string }[];
    expect(audit.some((a) => a.action === 'module.run')).toBe(true);
  });
});

describe('traffic query', () => {
  it('searches stored traffic with the query language, and says how far it looked', async () => {
    const all = (await get('/api/programs/shoplab-local/exchanges?take=500').expect(200)).body as { status: number; method: string; path: string }[];
    expect(all.length).toBeGreaterThan(0);
    const r = (await get(`/api/programs/shoplab-local/exchanges/search?query=${encodeURIComponent('status:2xx and method=GET')}`).expect(200)).body as { rows: { status: number; method: string }[]; scanned: number; total: number; complete: boolean };
    expect(r.rows.length).toBe(all.filter((x) => x.status >= 200 && x.status < 300 && x.method === 'GET').length);
    expect(r.rows.every((x) => x.status >= 200 && x.status < 300 && x.method === 'GET')).toBe(true);
    expect(r).toMatchObject({ scanned: all.length, total: all.length, complete: true });
    expect(JSON.stringify(r.rows)).not.toContain('"entry"');
    const body = (await get(`/api/programs/shoplab-local/exchanges/search?query=${encodeURIComponent('resp.body:"shoplab"')}`).expect(200)).body as { rows: unknown[] };
    expect(body.rows.length).toBeGreaterThan(0);
  });

  it('answers a mistake with the position, and refuses patterns that could hang', async () => {
    const bad = (await get(`/api/programs/shoplab-local/exchanges/search?query=${encodeURIComponent('status:2xx and')}`).expect(400)).body;
    expect(bad).toMatchObject({ message: 'The query ends too early', at: 14 });
    await get(`/api/programs/shoplab-local/exchanges/search?query=${encodeURIComponent('body~"(a+)+$"')}`).expect(400);
  });
});

describe('change watch', () => {
  const at = (d: string) => `2026-12-0${d}T10:00:00.000Z`;
  const e = (when: string, path: string, cookie: string, status: number, body: unknown, headers: [string, string][] = []) => ({
    startedDateTime: when, time: 5,
    request: { method: 'GET', url: `https://api.shoplab.test${path}`, httpVersion: 'HTTP/1.1', headers: [{ name: 'Cookie', value: `sid=FAKE${cookie}` }], queryString: [] },
    response: { status, statusText: '', httpVersion: 'HTTP/1.1', headers: [{ name: 'Content-Type', value: 'application/json' }, ...headers.map(([name, value]) => ({ name, value }))], content: { size: 0, mimeType: 'application/json', text: JSON.stringify(body) } },
  });
  const har = (...entries: unknown[]) => Buffer.from(JSON.stringify({ log: { version: '1.2', creator: { name: 'test', version: '1' }, entries } }));

  it('shows what the newest import changed, per user, most important first', async () => {
    await upload('/api/programs/shoplab-local/imports', har(
      e(at('1'), '/api/admin/users', 'bobSESSIONxx', 403, { error: 'forbidden' }),
      e(at('1'), '/api/me', 'bobSESSIONxx', 200, { id: 2, name: 'bob' }, [['Strict-Transport-Security', 'max-age=31536000']]),
      e(at('1'), '/api/orders/1001', 'bobSESSIONxx', 200, { id: 1001, total: 5 }),
      e(at('1'), '/api/old-thing', 'bobSESSIONxx', 200, { ok: true }),
    ), 'release-1.har').expect(201);
    await upload('/api/programs/shoplab-local/imports', har(
      e(at('2'), '/api/admin/users', 'bobSESSIONxx', 200, [{ id: 1 }]),
      e(at('2'), '/api/me', 'bobSESSIONxx', 200, { id: 2, name: 'bob', isAdmin: false }),
      e(at('2'), '/api/orders/1001', 'bobSESSIONxx', 200, { id: 1001, total: 9 }),
      e(at('2'), '/api/new-thing', 'bobSESSIONxx', 200, { ok: true }),
    ), 'release-2.har').expect(201);
    const r = (await get('/api/programs/shoplab-local/changes').expect(200)).body as { since: string; changes: { endpoint: { pathTemplate: string }; attention: string; changes: { text: string }[] }[]; newEndpoints: { pathTemplate: string }[]; imports: { fileName: string }[] };
    expect(r.since).toBe(at('2'));
    expect(r.imports[0]!.fileName).toBe('release-2.har');
    expect(r.changes.map((c) => [c.endpoint.pathTemplate, c.attention, c.changes.map((x) => x.text)])).toEqual([
      ['/api/admin/users', 'high', ['Was refused (403), now answers 200']],
      ['/api/me', 'high', ['New field that may expose data: isAdmin', 'Lost Strict-Transport-Security']],
    ]);
    expect(r.newEndpoints.map((x) => x.pathTemplate)).toContain('/api/new-thing');
    // Answered in release 1, not in release 2: listed apart, never as a change.
    const notSeen = ((await get('/api/programs/shoplab-local/changes').expect(200)).body as { notSeen: { pathTemplate: string }[] }).notSeen.map((x) => x.pathTemplate);
    expect(notSeen).toContain('/api/old-thing');
    expect(notSeen).not.toContain('/api/me');
    // An earlier cut-off compares with what came before it instead.
    const all = (await get(`/api/programs/shoplab-local/changes?since=${encodeURIComponent(at('1'))}`).expect(200)).body as { changes: unknown[] };
    expect(all.changes).toEqual([]);
    await get('/api/programs/shoplab-local/changes?since=yesterday').expect(400);
  });
});

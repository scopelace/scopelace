import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.factory';
import { loadConfig, type AppConfig } from '../src/config';
import { migrate, signIn } from './helpers';

/* Checks for research and QA, built from two imports of stored traffic. */

const root = resolve(__dirname, '..', '..', '..');
const scope = JSON.parse(readFileSync(join(root, 'examples/scopes/shoplab.scope.json'), 'utf8')) as Record<string, unknown>;
const P = '/api/programs/shoplab-local';
let dir: string;
let config: AppConfig;
let app: INestApplication;
let cookie = '';
const host = () => `127.0.0.1:${config.port}`;
const get = (p: string) => request(app.getHttpServer()).get(p).set('Host', host()).set('Cookie', cookie);
const post = (p: string) => request(app.getHttpServer()).post(p).set('Host', host()).set('Cookie', cookie).set('X-ScopeLace-Client', '1');
const entry = (path: string, status: number, body: unknown, at: string) => ({
  startedDateTime: at, time: 5,
  request: { method: 'GET', url: `https://api.shoplab.test${path}`, httpVersion: 'HTTP/1.1', headers: [], queryString: [], cookies: [], headersSize: -1, bodySize: 0 },
  response: { status, statusText: '', httpVersion: 'HTTP/1.1', headers: [{ name: 'Content-Type', value: 'application/json' }], cookies: [], content: { size: 1, mimeType: 'application/json', text: JSON.stringify(body) }, redirectURL: '', headersSize: -1, bodySize: 1 },
  cache: {}, timings: { send: 0, wait: 5, receive: 0 },
});
const har = (...entries: unknown[]) => Buffer.from(JSON.stringify({ log: { version: '1.2', creator: { name: 't', version: '1' }, entries } }));

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scopelace-checks-test-'));
  const env: NodeJS.ProcessEnv = { ...process.env, SCOPELACE_DATA_DIR: dir, DATABASE_URL: `file:${join(dir, 'c.db')}`, SCOPELACE_AI_WORKER: '0', SCOPELACE_AUTO_ANALYSIS: '0', SCOPELACE_CAIDO_WATCH_MS: '3600000', SCOPELACE_ZAP_WATCH_MS: '3600000', SCOPELACE_INBOX_DIR: join(dir, 'inbox'), SCOPELACE_INBOX_POLL_MS: '3600000', PRISMA_HIDE_UPDATE_MESSAGE: '1' };
  migrate(env);
  config = loadConfig(env);
  app = await createApp(config, false);
  await app.init();
  cookie = await signIn(app, host());
  await post('/api/programs').send(scope).expect(201);
  await post(`${P}/imports`).attach('file', har(entry('/api/profile', 200, { name: 'a' }, '2026-11-20T10:00:00.000Z'), entry('/api/profile', 200, { name: 'a' }, '2026-11-20T10:01:00.000Z')), 'a.har').expect(201);
  await post(`${P}/imports`).attach('file', har(
    entry('/api/profile', 200, { name: 'a', apiKey: 'k-123' }, '2026-11-21T10:00:00.000Z'),
    entry('/api/profile', 502, { error: 'bad gateway' }, '2026-11-21T10:01:00.000Z'),
    entry('/api/profile', 502, { error: 'bad gateway' }, '2026-11-21T10:02:00.000Z'),
  ), 'b.har').expect(201);
});

afterAll(async () => {
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('checks', () => {
  it('lists research checks with quotes and the requests behind them', async () => {
    const r = (await get(`${P}/checks?role=research`).expect(200)).body as { since: string; checks: { kind: string; isNew: boolean; seen: string[]; exampleIds: string[] }[] };
    expect(r.since).toBe('2026-11-21T10:00:00.000Z');
    const leak = r.checks.find((c) => c.kind === 'sensitive-field')!;
    expect(leak.isNew).toBe(true);
    expect(leak.seen[0]).toContain('$.apiKey');
    const x = (await get(`${P}/exchanges/${leak.exampleIds[0]}`).expect(200)).body as { url: string };
    expect(x.url).toContain('/api/profile');
    expect(r.checks.every((c) => !['error-spike', 'slow'].includes(c.kind))).toBe(true);
  });

  it('lists QA checks: what changed and the error jump since the last import', async () => {
    const r = (await get(`${P}/checks?role=qa`).expect(200)).body as { counts: { new: number }; checks: { kind: string; isNew: boolean }[] };
    expect(r.checks.filter((c) => c.isNew).map((c) => c.kind)).toEqual(expect.arrayContaining(['field-change', 'error-spike']));
    expect(r.counts.new).toBeGreaterThanOrEqual(3);
    await get(`${P}/checks?role=nope`).expect(400);
  });

  it('hides a check, a kind on one host or a kind everywhere, and shows it again', async () => {
    type L = { checks: { key: string; kind: string }[]; hidden: { check: { key: string }; muteId: string }[]; mutes: { id: string }[] };
    const before = (await get(`${P}/checks?role=research`).expect(200)).body as L;
    const leak = before.checks.find((c) => c.kind === 'sensitive-field')!;
    await post(`${P}/checks/mutes`).send({ kind: 'sensitive-field', scope: 'check' }).expect(400);
    await post(`${P}/checks/mutes`).send({ kind: 'sensitive-field', scope: 'check', checkKey: leak.key, reason: 'nope' }).expect(400);
    const m = (await post(`${P}/checks/mutes`).send({ kind: 'sensitive-field', scope: 'check', checkKey: leak.key, reason: 'expected', note: 'test key, rotated' }).expect(201)).body as { id: string };
    const after = (await get(`${P}/checks?role=research`).expect(200)).body as L;
    expect(after.checks.some((c) => c.key === leak.key)).toBe(false);
    expect(after.hidden.map((h) => h.check.key)).toContain(leak.key);
    // A kind on one host hides every check of that kind there.
    await post(`${P}/checks/mutes`).send({ kind: 'sensitive-field', scope: 'host', host: 'API.shoplab.test', reason: 'not-useful' }).expect(201);
    const host = (await get(`${P}/checks?role=research`).expect(200)).body as L;
    expect(host.checks.some((c) => c.kind === 'sensitive-field')).toBe(false);
    for (const x of host.mutes) await request(app.getHttpServer()).delete(`${P}/checks/mutes/${x.id}`).set('Host', config ? `127.0.0.1:${config.port}` : '').set('Cookie', cookie).set('X-ScopeLace-Client', '1').expect(200);
    expect(((await get(`${P}/checks?role=research`).expect(200)).body as L).checks.some((c) => c.key === leak.key)).toBe(true);
    expect(m.id).toBeTruthy();
  });

  it('switches automatic analysis from Settings without a password', async () => {
    const put = (body: unknown) => request(app.getHttpServer()).put(`${P}/analysis`).set('Host', host()).set('Cookie', cookie).set('X-ScopeLace-Client', '1').send(body as object);
    await put({}).expect(400);
    await put({ events: 'no' }).expect(400);
    await put({ bogus: true }).expect(400);
    const r = (await put({ events: false }).expect(200)).body as { scope: { analysis: Record<string, boolean> } };
    expect(r.scope.analysis).toEqual({ newEndpoints: true, highMatches: true, events: false });
    await put({ events: true }).expect(200);
  });

  it('drafts assertions to export', async () => {
    const a = (await get(`${P}/checks/assertions`).expect(200)).body as { assertions: { endpoint: string; expect?: { status: number; fields: string[] } }[] };
    expect(a.assertions.find((x) => x.endpoint.endsWith('/api/profile'))!.expect).toMatchObject({ status: 200, fields: ['name', 'apiKey'] });
  });

  it('finds a list of values sent through the proxy and where limiting began', async () => {
    const at = (i: number) => new Date(Date.parse('2026-11-22T09:00:00.000Z') + i * 500).toISOString();
    const run = Array.from({ length: 8 }, (_, i) => entry(`/api/orders/${500 + i}`, i >= 6 ? 429 : 404, i >= 6 ? 'Too Many Requests' : { error: 'not found' }, at(i)));
    await post(`${P}/imports`).attach('file', har(...run), 'automate.har').expect(201);
    const runs = (await get(`${P}/runs`).expect(200)).body as { endpoint: { pathTemplate: string }; count: number; varies: string[]; summary: string[]; rows: { flags: string[] }[] }[];
    const r = runs.find((x) => x.endpoint.pathTemplate === '/api/orders/{id}')!;
    expect(r.count).toBe(8);
    expect(r.varies).toEqual(['path after /api/orders']);
    expect(r.summary[0]).toContain('Limiting began at request 7');
    expect(r.rows[6]!.flags).toContain('first-limit');
  });
});

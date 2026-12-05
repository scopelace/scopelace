import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.factory';
import { loadConfig, type AppConfig } from '../src/config';
import { migrate, signIn } from './helpers';

/* The browser extension's way in: a per-program key, one route, the normal import pipeline. */

const root = resolve(__dirname, '..', '..', '..');
const scope = JSON.parse(readFileSync(join(root, 'examples/scopes/shoplab.scope.json'), 'utf8')) as Record<string, unknown>;
const har = readFileSync(join(root, 'examples/synthetic-traffic/shoplab-basic.har'), 'utf8');
const EXT = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
let dir: string;
let config: AppConfig;
let app: INestApplication;
let cookie = '';
const host = () => `127.0.0.1:${config.port}`;
const get = (p: string) => request(app.getHttpServer()).get(p).set('Host', host()).set('Cookie', cookie);
const send = (m: 'post' | 'put' | 'delete', p: string) => request(app.getHttpServer())[m](p).set('Host', host()).set('X-ScopeLace-Client', '1').set('Cookie', cookie);
const ingest = (token: string, body: string, origin = EXT) =>
  request(app.getHttpServer()).post('/api/ingest/har').set('Host', host()).set('Origin', origin).set('X-ScopeLace-Client', '1').set('Authorization', `Bearer ${token}`).set('Content-Type', 'application/x-har+json').send(body);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scopelace-ingest-test-'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SCOPELACE_DATA_DIR: dir,
    DATABASE_URL: `file:${join(dir, 'ingest.db')}`,
    SCOPELACE_AI_WORKER: '0',
    SCOPELACE_AUTO_ANALYSIS: '0',
    SCOPELACE_CAIDO_WATCH_MS: '3600000',
    SCOPELACE_INBOX_DIR: join(dir, 'inbox'),
    SCOPELACE_INBOX_POLL_MS: '3600000',
    PRISMA_HIDE_UPDATE_MESSAGE: '1',
  };
  migrate(env);
  config = loadConfig(env);
  app = await createApp(config, false);
  await app.init();
  cookie = await signIn(app, host());
  await send('post', '/api/programs').send(scope).expect(201);
});

afterAll(async () => {
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('browser extension ingest', () => {
  let token = '';
  let keyId = '';

  it('creates a key shown once, stored as a hash', async () => {
    const r = (await send('post', '/api/programs/shoplab-local/ingest-keys').send({ label: 'Firefox research' }).expect(201)).body as { id: string; token: string; prefix: string };
    expect(r.token).toMatch(/^sli_[A-Za-z0-9_-]{30,}$/);
    token = r.token;
    keyId = r.id;
    const list = (await get('/api/programs/shoplab-local/ingest-keys').expect(200)).body as Record<string, unknown>[];
    expect(list[0]).toMatchObject({ label: 'Firefox research', prefix: token.slice(0, 10), uses: 0 });
    expect(JSON.stringify(list)).not.toContain(token);
  });

  it('accepts a HAR batch from the extension origin, through scope and redaction', async () => {
    const res = await ingest(token, har);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const r = res.body as { programId: string; kept: number; refused: number };
    expect(r.programId).toBe('shoplab-local');
    expect(r.kept).toBeGreaterThan(0);
    expect(r.refused).toBeGreaterThan(0); // out-of-scope entries in the sample are dropped as usual
    const again = (await ingest(token, har).expect(200)).body as { kept: number; duplicates: number };
    expect(again).toMatchObject({ kept: 0 });
    const ex = (await get('/api/programs/shoplab-local/exchanges?take=50').expect(200)).body as unknown[];
    expect(JSON.stringify(ex)).not.toMatch(/eyJhbGciOi/);
  });

  it('takes pushes from the Burp extension (no browser origin) and records the tool', async () => {
    const entry = JSON.parse(har) as { log: { entries: { request: { url: string } }[] } };
    const one = { log: { ...entry.log, entries: entry.log.entries.filter((e) => e.request.url.includes('shoplab')).slice(0, 1).map((e) => ({ ...e, startedDateTime: '2026-11-22T12:00:00.000Z', request: { ...e.request, url: `${e.request.url}${e.request.url.includes('?') ? '&' : '?'}resent=1` } })) } };
    const res = await request(app.getHttpServer())
      .post('/api/ingest/har')
      .set('Host', host())
      .set('X-ScopeLace-Client', '1')
      .set('X-ScopeLace-Source', 'burp-repeater')
      .set('Authorization', `Bearer ${token}`)
      .set('Content-Type', 'application/x-har+json')
      .send(JSON.stringify(one));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.kept).toBe(1);
    const runs = (await get('/api/programs/shoplab-local/imports').expect(200)).body as { adapter: string }[];
    expect(runs.map((r) => r.adapter)).toContain('burp-repeater');
  });

  it('takes requests picked in Caido and names their Analysis screens, also for ones already stored', async () => {
    const log = (JSON.parse(har) as { log: { entries: { request: { url: string } }[] } }).log;
    const one = JSON.stringify({ log: { ...log, entries: log.entries.filter((e) => e.request.url.includes('shoplab')).slice(0, 1).map((e) => ({ ...e, _caidoId: '4242', startedDateTime: '2026-11-23T12:00:00.000Z', request: { ...e.request, url: `${e.request.url}${e.request.url.includes('?') ? '&' : '?'}picked=1` } })) } });
    const pick = () => request(app.getHttpServer()).post('/api/ingest/har').set('Host', host()).set('X-ScopeLace-Client', '1').set('X-ScopeLace-Source', 'caido-send').set('Authorization', `Bearer ${token}`).set('Content-Type', 'application/x-har+json').send(one);
    const first = (await pick().expect(200)).body as { kept: number; analyze: string[] };
    expect(first.kept).toBe(1);
    expect(first.analyze).toHaveLength(1);
    expect(first.analyze[0]).toMatch(/^\/p\/shoplab-local\/analyze\/[\w-]+$/);
    expect((await pick().expect(200)).body).toMatchObject({ kept: 0, duplicates: 1, analyze: first.analyze });
    const runs = (await get('/api/programs/shoplab-local/imports').expect(200)).body as { adapter: string }[];
    expect(runs.map((r) => r.adapter)).toContain('caido-send');
    for (const tool of ['burp-send', 'zap-send']) {
      const r = await request(app.getHttpServer()).post('/api/ingest/har').set('Host', host()).set('X-ScopeLace-Client', '1').set('X-ScopeLace-Source', tool).set('Authorization', `Bearer ${token}`).set('Content-Type', 'application/x-har+json').send(one).expect(200);
      expect(r.body.analyze).toEqual(first.analyze);
    }
    const rows = (await get('/api/programs/shoplab-local/exchanges?source=caido-send').expect(200)).body as { id: string }[];
    const stored = (await get(`/api/programs/shoplab-local/exchanges/${rows[0]!.id}`).expect(200)).body as { entry: { _caidoId?: string } };
    expect(stored.entry._caidoId).toBe('4242'); // kept, so Replay can fill real values from Caido's copy
    // Other tools get no links.
    expect((await ingest(token, har).expect(200)).body).not.toHaveProperty('analyze');
  });

  it('queues "Open in Burp Repeater" for the extension: in scope only, handed over once', async () => {
    const raw = 'GET /api/orders/1002 HTTP/1.1\r\nHost: api.shoplab.test\r\nCookie: session=MY-OWN-TEST-SESSION-EXAMPLE\r\n\r\n';
    await send('post', '/api/programs/shoplab-local/open-in').send({ tool: 'burp', raw, url: 'https://cdn.thirdparty.test/x' }).expect(400);
    await send('post', '/api/programs/shoplab-local/open-in').send({ tool: 'burp', raw, url: 'https://shop.shoplab.test/' }).expect(400);
    await send('post', '/api/programs/shoplab-local/open-in').send({ tool: 'burp', raw: 'not http', url: 'https://api.shoplab.test/api/orders/1002' }).expect(400);
    const r = (await send('post', '/api/programs/shoplab-local/open-in').send({ tool: 'burp', raw, url: 'https://api.shoplab.test/api/orders/1002', name: 'IDOR check' }).expect(201)).body;
    expect(r).toMatchObject({ tool: 'burp', waiting: 1, name: 'IDOR check' });
    const out = (await request(app.getHttpServer()).get('/api/ingest/outbox').set('Host', host()).set('Authorization', `Bearer ${token}`).expect(200)).body as { items: { name: string; host: string; port: number; secure: boolean; raw: string }[] };
    expect(out.items).toHaveLength(1);
    expect(out.items[0]).toMatchObject({ name: 'IDOR check', host: 'api.shoplab.test', port: 443, secure: true });
    expect(Buffer.from(out.items[0]!.raw, 'base64').toString()).toContain('MY-OWN-TEST-SESSION-EXAMPLE');
    const again = (await request(app.getHttpServer()).get('/api/ingest/outbox').set('Host', host()).set('Authorization', `Bearer ${token}`).expect(200)).body;
    expect(again.items).toEqual([]);
    await request(app.getHttpServer()).get('/api/ingest/outbox').set('Host', host()).expect(401);
  });

  it('refuses everything else', async () => {
    await ingest('sli_wrongwrongwrongwrongwrongwrong', har).expect(401);
    await request(app.getHttpServer()).post('/api/ingest/har').set('Host', host()).set('Origin', EXT).set('X-ScopeLace-Client', '1').set('Content-Type', 'application/x-har+json').send(har).expect(401);
    // The extension origin cannot reach any other route.
    await request(app.getHttpServer()).get('/api/programs').set('Host', host()).set('Origin', EXT).expect(403);
    // Other websites cannot reach the ingest route.
    await ingest(token, har, 'https://evil.example').expect(403);
    // Creating a key needs the password again.
    const fresh = (await request(app.getHttpServer()).post('/api/auth/login').set('Host', host()).set('X-ScopeLace-Client', '1').send({ username: 'tester', password: 'correct-horse-FAKE-EXAMPLE' })).headers['set-cookie'] as unknown as string[];
    const plain = fresh[0]!.split(';')[0]!;
    await request(app.getHttpServer()).post('/api/programs/shoplab-local/ingest-keys').set('Host', host()).set('X-ScopeLace-Client', '1').set('Cookie', plain).send({}).expect(403);
  });

  it('keeps real session values for your own views and proxy, unless switched off, and never anywhere else', async () => {
    const secret = 'session=KEEP-ME-FAKE-EXAMPLE-0123456789';
    const url = 'https://api.shoplab.test/api/orders/7777';
    const doc = JSON.stringify({ log: { version: '1.2', creator: { name: 't', version: '1' }, entries: [{ startedDateTime: '2026-11-24T12:00:00.000Z', time: 1, request: { method: 'GET', url, headers: [{ name: 'Cookie', value: secret }] }, response: { status: 200, headers: [], content: {} } }] } });
    const push = () => request(app.getHttpServer()).post('/api/ingest/har').set('Host', host()).set('X-ScopeLace-Client', '1').set('X-ScopeLace-Source', 'burp-send').set('Authorization', `Bearer ${token}`).set('Content-Type', 'application/x-har+json').send(doc).expect(200);
    const base = '/api/programs/shoplab-local';
    const copy = async (exchangeId: string, cookieLine: string) => (await send('post', `${base}/open-in`).send({ tool: 'copy', url, exchangeId, account: 'none', raw: `GET /api/orders/7777 HTTP/1.1\r\nHost: api.shoplab.test\r\n${cookieLine}\r\n\r\n` }).expect(201)).body as { raw: string; restored: number; stillMasked: number };
    const state = async () => (await get(`${base}/session-values`).expect(200)).body as { enabled: boolean; kept: number };
    expect((await state()).enabled).toBe(true); // on until someone switches it off
    expect((await send('put', `${base}/session-values`).send({ enabled: false }).expect(200)).body).toEqual({ enabled: false, kept: 0 });
    await push();
    const rows = (await get(`${base}/exchanges?q=7777`).expect(200)).body as { id: string }[];
    const id = rows[0]!.id;
    const stored = (await get(`${base}/exchanges/${id}`).expect(200)).body as { entry: { request: { headers: { name: string; value: string }[] } } };
    const masked = `Cookie: ${stored.entry.request.headers.find((h) => h.name === 'Cookie')!.value}`;
    expect(masked).toContain('[REDACTED:');
    expect(await copy(id, masked)).toMatchObject({ restored: 0 });
    expect((await get(`${base}/exchanges/${id}/real-values`).expect(200)).body).toMatchObject({ enabled: false, values: {} });
    await send('put', `${base}/session-values`).send({ enabled: true }).expect(200);
    await push(); // already stored: importing again still keeps its values
    const filled = await copy(id, masked);
    expect(filled.raw).toContain(secret);
    expect(filled.stillMasked).toBe(0);
    const shown = (await get(`${base}/exchanges/${id}/real-values`).expect(200)).body as { values: Record<string, string>; stillMasked: number };
    expect(Object.values(shown.values)).toContain(secret.slice('session='.length));
    expect(shown.stillMasked).toBe(0);
    // What is stored, listed and reported stays masked.
    for (const path of [`${base}/exchanges/${id}`, `${base}/exchanges?q=7777`, `${base}/session-values`, `${base}/report`]) {
      expect(JSON.stringify((await get(path).expect(200)).body)).not.toContain('KEEP-ME-FAKE');
    }
    // Without a signed-in session there is nothing to show.
    await request(app.getHttpServer()).get(`${base}/exchanges/${id}/real-values`).set('Host', host()).expect(401);
    expect((await send('put', `${base}/session-values`).send({ enabled: false }).expect(200)).body).toEqual({ enabled: false, kept: 0 });
    expect(await copy(id, masked)).toMatchObject({ restored: 0 });
  });

  it('refuses a query parameter given twice', async () => {
    await get('/api/programs/shoplab-local/exchanges?source=har&source=burp').expect(400);
    await get('/api/programs/shoplab-local/exchanges?source=har').expect(200);
  });

  it('stops working once revoked', async () => {
    await send('delete', `/api/programs/shoplab-local/ingest-keys/${keyId}`).expect(200);
    await ingest(token, har).expect(401);
  });
});

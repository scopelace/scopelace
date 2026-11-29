import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.factory';
import { loadConfig, type AppConfig } from '../src/config';
import { migrate, signIn } from './helpers';

const root = resolve(__dirname, '..', '..', '..');
const scope = JSON.parse(readFileSync(join(root, 'examples/scopes/shoplab.scope.json'), 'utf8')) as Record<string, unknown>;
let dir: string;
let config: AppConfig;
let app: INestApplication;
let cookie = '';
const P = '/api/programs/shoplab-local';
const host = () => `127.0.0.1:${config.port}`;
const get = (p: string) => request(app.getHttpServer()).get(p).set('Host', host()).set('Cookie', cookie);
const post = (p: string) => request(app.getHttpServer()).post(p).set('Host', host()).set('Cookie', cookie).set('X-ScopeLace-Client', '1');

const entry = (url: string, mime: string, text: string) => ({
  startedDateTime: '2026-11-22T10:00:00.000Z',
  time: 5,
  request: { method: 'GET', url, httpVersion: 'HTTP/1.1', headers: [], queryString: [], cookies: [], headersSize: -1, bodySize: 0 },
  response: { status: 200, statusText: 'OK', httpVersion: 'HTTP/1.1', headers: [{ name: 'Content-Type', value: mime }], cookies: [], content: { size: text.length, mimeType: mime, text }, redirectURL: '', headersSize: -1, bodySize: text.length },
  cache: {},
  timings: { send: 0, wait: 5, receive: 0 },
});
const bundle = 'fetch(`/api/orders/${id}`); axios.post("/api/admin/refunds", b); const u = "https://cdn.thirdparty.test/x/api/v1/track";';

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scopelace-js-test-'));
  const env: NodeJS.ProcessEnv = { ...process.env, SCOPELACE_DATA_DIR: dir, DATABASE_URL: `file:${join(dir, 'js.db')}`, SCOPELACE_AI_WORKER: '0', SCOPELACE_AUTO_ANALYSIS: '0', SCOPELACE_CAIDO_WATCH_MS: '3600000', SCOPELACE_ZAP_WATCH_MS: '3600000', PRISMA_HIDE_UPDATE_MESSAGE: '1' };
  migrate(env);
  config = loadConfig(env);
  app = await createApp(config, false);
  await app.init();
  cookie = await signIn(app, host());
  await post('/api/programs').send(scope).expect(201);
  const har = { log: { version: '1.2', creator: { name: 'test', version: '1' }, entries: [entry('https://shop.shoplab.test/static/app.js', 'application/javascript', bundle), entry('https://api.shoplab.test/api/orders/1001', 'application/json', '{"id":1001}')] } };
  await post(`${P}/imports`).attach('file', Buffer.from(JSON.stringify(har)), 'js.har').expect(201);
});

afterAll(async () => {
  await app?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('JavaScript files', () => {
  it('lists what a bundle names: seen, not seen yet, and out-of-scope hosts', async () => {
    const files = (await get(`${P}/js-files`).expect(200)).body as { url: string; unseen: number; endpoints: { method: string; path: string; seen: boolean; inScope: boolean }[]; hosts: { host: string; inScope: boolean }[] }[];
    expect(files).toHaveLength(1);
    const f = files[0]!;
    expect(f.endpoints.find((e) => e.path === '/api/orders/{id}')).toMatchObject({ seen: true });
    expect(f.endpoints.find((e) => e.path === '/api/admin/refunds')).toMatchObject({ method: 'POST', seen: false, inScope: true });
    expect(f.hosts.find((h) => h.host === 'cdn.thirdparty.test')).toMatchObject({ inScope: false });
    expect(f.unseen).toBe(1);
  });

  it('stores WebSocket frames from a browser HAR, redacted, and lists WebSockets apart', async () => {
    const ws = {
      ...entry('wss://api.shoplab.test/api/live', 'application/json', ''),
      response: { status: 101, statusText: 'Switching Protocols', httpVersion: 'HTTP/1.1', headers: [], cookies: [], content: { size: 0, mimeType: '' }, redirectURL: '', headersSize: -1, bodySize: 0 },
      _webSocketMessages: [
        { type: 'send', time: 1763800000.1, opcode: 1, data: '{"type":"auth","token":"FAKE-ws-token-123456-EXAMPLE"}' },
        { type: 'receive', time: 1763800000.2, opcode: 1, data: '{"type":"order","id":1001,"owner":"user-1001"}' },
        { type: 'receive', time: 1763800000.3, opcode: 2, data: 'AAECAw==' },
      ],
    };
    const har = { log: { version: '1.2', creator: { name: 'test', version: '1' }, entries: [ws] } };
    const r = (await post(`${P}/imports`).attach('file', Buffer.from(JSON.stringify(har)), 'ws.har').expect(201)).body;
    expect(r.kept).toBe(1);
    const list = (await get(`${P}/exchanges?ws=1`).expect(200)).body as { id: string; wsMessages: number; url: string }[];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ wsMessages: 3, url: 'wss://api.shoplab.test/api/live' });
    const one = (await get(`${P}/exchanges/${list[0]!.id}`).expect(200)).body as { entry: { _webSocketMessages: { data: string }[] } };
    const frames = one.entry._webSocketMessages;
    expect(frames[0]!.data).not.toContain('FAKE-ws-token');
    expect(frames[0]!.data).toContain('[REDACTED:');
    expect(frames[2]!.data).toBe('[binary frame, 4 bytes]');
  });

  it('links out-of-band callbacks to the endpoint by tag, or to the request that carried them', async () => {
    const eps = (await get(`${P}/endpoints`).expect(200)).body as { id: string; pathTemplate: string }[];
    const orders = eps.find((e) => e.pathTemplate === '/api/orders/{id}')!;
    await get(`${P}/oast/payloads?endpointId=${orders.id}&domain=not a domain`).expect(400);
    const pay = (await get(`${P}/oast/payloads?endpointId=${orders.id}&domain=abc123.oast.example`).expect(200)).body as { params: { param: string; tag: string; payloads: { label: string; value: string }[] }[] };
    const path = pay.params.find((p) => p.param === '(path)')!;
    expect(path.payloads.find((p) => p.label === 'HTTP URL')!.value).toBe(`http://${path.tag}.abc123.oast.example/`);
    // A request that carried an untagged identifier, then the interactsh log.
    const carried = 'cnq2v0acarried00000000000000000000';
    const har = { log: { version: '1.2', creator: { name: 't', version: '1' }, entries: [entry(`https://api.shoplab.test/api/products?image=http://${carried}.oast.example/x`, 'application/json', '[]')] } };
    await post(`${P}/imports`).attach('file', Buffer.from(JSON.stringify(har)), 'carry.har').expect(201);
    const log = [
      JSON.stringify({ protocol: 'http', 'unique-id': 'cnq2v0atagged000000000000000000000', 'full-id': `${path.tag}.cnq2v0atagged000000000000000000000`, 'remote-address': '192.0.2.10', timestamp: '2026-11-22T10:00:00Z', 'raw-request': 'GET / HTTP/1.1' }),
      JSON.stringify({ protocol: 'dns', 'unique-id': carried, 'full-id': carried, 'q-type': 'A', 'remote-address': '192.0.2.11', timestamp: '2026-11-22T10:00:01Z' }),
    ].join('\n');
    const imp = (await post(`${P}/imports`).attach('file', Buffer.from(log), 'callbacks.json').expect(201)).body;
    expect(imp.adapter).toBe('interactsh');
    const cbs = (await get(`${P}/callbacks`).expect(200)).body as { id: string; protocol: string; param: string | null; endpoint: { pathTemplate: string } | null; exchange: { url: string } | null; severity: string }[];
    const tagged = cbs.find((c) => c.protocol === 'http')!;
    expect(tagged).toMatchObject({ param: '(path)', severity: 'high', endpoint: { pathTemplate: '/api/orders/{id}' } });
    const viaRequest = cbs.find((c) => c.protocol === 'dns')!;
    expect(viaRequest.endpoint?.pathTemplate).toBe('/api/products');
    expect(viaRequest.exchange?.url).toContain(carried);
    const h = (await post(`${P}/callbacks/${viaRequest.id}/finding`).expect(201)).body as { title: string };
    expect(h.title).toMatch(/Out-of-band DNS callback from GET \/api\/products/);
  });

  it('adds the unseen in-scope paths to the declared surface', async () => {
    const r = (await post(`${P}/js-files/declare`).expect(201)).body as { kept: number };
    expect(r.kept).toBe(1);
    expect((await post(`${P}/js-files/declare`).expect(201)).body.kept).toBe(0);
  });

  it('compares versions of one bundle: routes a new build added and dropped', async () => {
    const v1 = { ...entry('https://shop.shoplab.test/assets/main.3f9a1c2b.js', 'application/javascript', 'fetch("/api/cart"); axios.post("/api/coupons/old", b);'), startedDateTime: '2026-11-22T11:00:00.000Z' };
    const v2 = { ...entry('https://shop.shoplab.test/assets/main.8b2d4e11.js', 'application/javascript', 'fetch("/api/cart"); axios.delete("/api/admin/users/42");'), startedDateTime: '2026-11-23T11:00:00.000Z' };
    const har = { log: { version: '1.2', creator: { name: 'test', version: '1' }, entries: [v1, v2] } };
    await post(`${P}/imports`).attach('file', Buffer.from(JSON.stringify(har)), 'builds.har').expect(201);
    const files = (await get(`${P}/js-files`).expect(200)).body as { url: string; bundle: string; versions: number; changes?: { added: { method: string; path: string }[]; removed: { path: string }[] } }[];
    const main = files.filter((f) => f.bundle.endsWith('/assets/main.*.js'));
    expect(main).toHaveLength(1); // one entry per bundle, the newest build
    expect(main[0]).toMatchObject({ url: 'https://shop.shoplab.test/assets/main.8b2d4e11.js', versions: 2 });
    expect(main[0]!.changes!.added.map((e) => `${e.method} ${e.path}`)).toEqual(['DELETE /api/admin/users/42']);
    expect(main[0]!.changes!.removed.map((e) => e.path)).toEqual(['/api/coupons/old']);
    // Changed bundles come first.
    expect(files[0]!.bundle).toBe(main[0]!.bundle);
  });
});

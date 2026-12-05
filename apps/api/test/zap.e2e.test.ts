import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.factory';
import { ANSWER_LIMIT } from '../src/common/read-capped';
import { loadConfig, type AppConfig } from '../src/config';
import { ZapClient } from '../src/zap/zap.client';
import { zapToHar } from '../src/zap/zap.service';
import { migrate, signIn } from './helpers';

const root = resolve(__dirname, '..', '..', '..');
const scope = JSON.parse(readFileSync(join(root, 'examples/scopes/shoplab.scope.json'), 'utf8')) as Record<string, unknown>;
const KEY = 'zap-key-FAKE-EXAMPLE';
const msg = (id: number, url: string, type = '1', status = 200) => ({
  id: String(id),
  type,
  timestamp: String(Date.parse('2026-11-22T10:00:00Z') + id * 1000),
  rtt: '25',
  requestHeader: `GET ${url} HTTP/1.1\r\nHost: ${new URL(url).host}\r\nAuthorization: Bearer FAKE-ZAP-TOKEN-EXAMPLE\r\n`,
  requestBody: '',
  responseHeader: `HTTP/1.1 ${status} OK\r\nContent-Type: application/json\r\n`,
  responseBody: `{"id":${id}}`,
});
let history = [
  msg(1, 'https://api.shoplab.test/api/orders/1001'),
  msg(2, 'https://cdn.thirdparty.test/lib.js'),
  msg(3, 'https://api.shoplab.test/api/orders/1002', '15', 403),
];
const paths: string[] = [];
let zap: Server;
let dir: string;
let config: AppConfig;
let app: INestApplication;
let cookie = '';
const host = () => `127.0.0.1:${config.port}`;
const get = (p: string) => request(app.getHttpServer()).get(p).set('Host', host()).set('Cookie', cookie);
const send = (m: 'post' | 'put' | 'delete', p: string) => request(app.getHttpServer())[m](p).set('Host', host()).set('Cookie', cookie).set('X-ScopeLace-Client', '1');

beforeAll(async () => {
  zap = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x');
    paths.push(u.pathname);
    res.setHeader('Content-Type', 'application/json');
    if (req.headers['x-zap-api-key'] !== KEY) {
      res.statusCode = 400;
      return res.end(JSON.stringify({ code: 'bad_api_key', message: 'Bad API Key' }));
    }
    if (u.pathname === '/JSON/core/view/version/') return res.end(JSON.stringify({ version: '2.16.1' }));
    if (u.pathname === '/JSON/core/view/numberOfMessages/') return res.end(JSON.stringify({ numberOfMessages: String(history.length) }));
    if (u.pathname === '/JSON/core/view/messages/') {
      const start = Number(u.searchParams.get('start'));
      const count = Number(u.searchParams.get('count'));
      const slice = history.slice(start - 1, start - 1 + count);
      // A message with a huge body, as a download in ZAP's history would be.
      if (slice.some((m) => m.requestHeader.includes('/api/huge'))) return res.end('x'.repeat(ANSWER_LIMIT + 1));
      return res.end(JSON.stringify({ messages: slice }));
    }
    res.statusCode = 404;
    res.end('{}');
  });
  await new Promise<void>((r) => zap.listen(0, '127.0.0.1', r));
  dir = mkdtempSync(join(tmpdir(), 'scopelace-zap-test-'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SCOPELACE_DATA_DIR: dir,
    DATABASE_URL: `file:${join(dir, 'zap.db')}`,
    SCOPELACE_ZAP_URL: `http://127.0.0.1:${(zap.address() as AddressInfo).port}`,
    SCOPELACE_ZAP_WATCH_MS: '3600000',
    SCOPELACE_CAIDO_WATCH_MS: '3600000',
    SCOPELACE_AI_WORKER: '0',
    SCOPELACE_AUTO_ANALYSIS: '0',
    PRISMA_HIDE_UPDATE_MESSAGE: '1',
  };
  delete env.SCOPELACE_ZAP_KEY;
  migrate(env);
  config = loadConfig(env);
  app = await createApp(config, false);
  await app.init();
  cookie = await signIn(app, host());
  await send('post', '/api/programs').send(scope).expect(201);
});

afterAll(async () => {
  await app?.close();
  zap?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('ZAP sync (read-only)', () => {
  it('refuses a ZAP that is not on this machine and any call that is not a view', async () => {
    expect(() => new ZapClient({ ...config, zapUrl: 'https://zap.example.com' })).toThrow(/loopback/);
    await expect(new ZapClient(config).view('shutdown/../../action')).rejects.toThrow(/Refusing/);
  });

  it('turns a ZAP message into a HAR entry with the right URL', () => {
    const e = zapToHar(msg(9, 'https://api.shoplab.test:8443/api/x?y=1'))!;
    expect(e.request.url).toBe('https://api.shoplab.test:8443/api/x?y=1');
    expect(e.response.status).toBe(200);
    expect(zapToHar({ id: '1', requestHeader: 'garbage' })).toBeNull();
  });

  it('needs the API key, then imports in-scope history, manual resends apart, only once', async () => {
    expect((await get('/api/zap/status').expect(200)).body).toMatchObject({ reachable: true, authorized: false, keySet: false });
    await send('put', '/api/zap/key').send({ key: KEY }).expect(200);
    expect(existsSync(join(dir, 'zap.key'))).toBe(true);
    expect((await get('/api/zap/status').expect(200)).body).toMatchObject({ authorized: true, version: '2.16.1', messages: 3 });

    const r = (await send('post', '/api/programs/shoplab-local/zap/sync').expect(201)).body;
    expect(r).toMatchObject({ fetched: 3, kept: 2, refused: 1 });
    const again = (await send('post', '/api/programs/shoplab-local/zap/sync').expect(201)).body;
    expect(again.fetched).toBe(0);

    history = [...history, msg(4, 'https://api.shoplab.test/api/orders/1003', '15')];
    expect((await send('post', '/api/programs/shoplab-local/zap/sync').expect(201)).body).toMatchObject({ fetched: 1, kept: 1 });

    const rows = (await get('/api/programs/shoplab-local/repeats').expect(200)).body as { repeats: { source: string; changes: { kind: string }[] }[] }[];
    const back = rows.flatMap((g) => g.repeats).find((x) => x.source === 'zap-manual')!;
    expect(back.changes.some((c) => c.kind === 'path')).toBe(true);
    expect(paths.every((p) => p.startsWith('/JSON/core/view/'))).toBe(true);
    // Stored traffic is redacted like any import.
    const ex = (await get('/api/programs/shoplab-local/exchanges?take=10').expect(200)).body as { id: string }[];
    const one = (await get(`/api/programs/shoplab-local/exchanges/${ex[0]!.id}`).expect(200)).body as { entry: { request: { headers: { value: string }[] } } };
    expect(JSON.stringify(one.entry.request.headers)).not.toContain('FAKE-ZAP-TOKEN-EXAMPLE');
  });

  it('watches and forgets the key', async () => {
    expect((await send('post', '/api/programs/shoplab-local/zap/watch').send({ on: true }).expect(201)).body.watch).toBe(true);
    await send('delete', '/api/zap/key').expect(200);
    expect((await get('/api/zap/status').expect(200)).body.keySet).toBe(false);
  });

  it('steps over an answer too large to read, says so, and goes on to the end', async () => {
    await send('put', '/api/zap/key').send({ key: KEY }).expect(200);
    const before = history;
    const n = history.length;
    history = [...history, msg(n + 1, 'https://api.shoplab.test/api/huge'), msg(n + 2, 'https://api.shoplab.test/api/orders/1004')];
    const r = (await send('post', '/api/programs/shoplab-local/zap/sync').expect(201)).body;
    expect(r).toMatchObject({ tooLarge: 1, caughtUp: true, kept: 1 });
    expect(r.state.lastId).toBe(n + 2);
    expect(r.state.lastError).toMatch(/too large/);
    history = before;
  });
});

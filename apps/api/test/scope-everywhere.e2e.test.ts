import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { checkScope, parseProgram } from '@scopelace/core';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.factory';
import { loadConfig, type AppConfig } from '../src/config';
import { InboxService } from '../src/inbox/inbox.service';
import { migrate, signIn } from './helpers';

/*
 * Every way traffic comes in (file upload, the browser extension, the drop
 * folder; Caido and ZAP use the same function) must keep exactly the same
 * requests: what checkScope calls in scope, nothing else. One hostile file,
 * three doors, one answer.
 */

const root = resolve(__dirname, '..', '..', '..');
const baseScope = JSON.parse(readFileSync(join(root, 'examples/scopes/shoplab.scope.json'), 'utf8')) as Record<string, unknown>;
const URLS = [
  'https://shop.shoplab.test/',
  'https://api.shoplab.test/api/orders/1',
  'https://API.SHOPLAB.TEST/api/orders/2',
  'https://api.shoplab.test/api//products',
  'http://shop.shoplab.test/plain-http',
  'https://api.shoplab.test/api/payments/callback',
  'https://api.shoplab.test/api//payments/callback',
  'https://api.shoplab.test/api/payments;x=1/callback',
  'https://api.shoplab.test/api/%70ayments/callback',
  'https://api.shoplab.test/api/orders/../payments/x',
  'https://api.shoplab.test/api/PAYMENTS/callback',
  'https://admin.shoplab.test/',
  'https://admin.shoplab.test.:8443/',
  'https://api.shoplab.test@evil.test/api/orders/3',
  'https://shop.shoplab.test.evil.test/',
  'https://shop.shoplab.test:8443/',
  'https://evil.test/?next=https://shop.shoplab.test/',
  'ftp://shop.shoplab.test/file',
];
const har = JSON.stringify({
  log: {
    version: '1.2',
    creator: { name: 'scope-everywhere test', version: '1' },
    entries: URLS.map((url, i) => ({
      startedDateTime: `2026-11-19T10:00:${String(i).padStart(2, '0')}.000Z`,
      time: 10,
      request: { method: 'GET', url, httpVersion: 'HTTP/1.1', headers: [], queryString: [], cookies: [], headersSize: -1, bodySize: 0 },
      response: { status: 200, statusText: 'OK', httpVersion: 'HTTP/1.1', headers: [], cookies: [], content: { size: 2, mimeType: 'text/plain', text: `r${i}` }, redirectURL: '', headersSize: -1, bodySize: 2 },
      cache: {},
      timings: { send: 0, wait: 10, receive: 0 },
    })),
  },
});

let dir: string;
let config: AppConfig;
let app: INestApplication;
let cookie = '';
const host = () => `127.0.0.1:${config.port}`;
const get = (p: string) => request(app.getHttpServer()).get(p).set('Host', host()).set('Cookie', cookie);
const post = (p: string) => request(app.getHttpServer()).post(p).set('Host', host()).set('X-ScopeLace-Client', '1').set('Cookie', cookie);
const PROGRAMS = ['door-upload', 'door-extension', 'door-inbox'] as const;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scopelace-scope-everywhere-'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SCOPELACE_DATA_DIR: dir,
    DATABASE_URL: `file:${join(dir, 'scope.db')}`,
    SCOPELACE_AI_WORKER: '0',
    SCOPELACE_AUTO_ANALYSIS: '0',
    SCOPELACE_CAIDO_WATCH_MS: '3600000',
    SCOPELACE_ZAP_WATCH_MS: '3600000',
    SCOPELACE_INBOX_DIR: join(dir, 'inbox'),
    SCOPELACE_INBOX_POLL_MS: '3600000',
    PRISMA_HIDE_UPDATE_MESSAGE: '1',
  };
  migrate(env);
  config = loadConfig(env);
  app = await createApp(config, false);
  await app.init();
  cookie = await signIn(app, host());
  for (const id of PROGRAMS) await post('/api/programs').send({ ...baseScope, id, name: id }).expect(201);
});

afterAll(async () => {
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
});

const stored = async (programId: string) =>
  ((await get(`/api/programs/${programId}/exchanges?take=500`).expect(200)).body as { url: string }[]).map((e) => e.url).sort();

describe('the same scope decision through every way in', () => {
  const program = parseProgram({ ...baseScope, id: 'door-upload', name: 'x' });
  const expected = URLS.filter((u) => checkScope(program, u, { now: new Date() }).inScope).map((u) => new URL(u).toString()).sort();

  it('the file is a real test: some requests are in scope, most are not', () => {
    expect(expected.length).toBeGreaterThanOrEqual(3);
    expect(URLS.length - expected.length).toBeGreaterThanOrEqual(10);
    for (const u of expected) expect(u).not.toMatch(/payments|admin|evil|:8443|^http:/i);
  });

  it('file upload', async () => {
    await post('/api/programs/door-upload/imports').attach('file', Buffer.from(har), 'hostile.har').expect(201);
    expect(await stored('door-upload')).toEqual(expected);
  });

  it('browser extension (ingest key)', async () => {
    const { token } = (await post('/api/programs/door-extension/ingest-keys').send({ label: 'test' }).expect(201)).body as { token: string };
    const res = await request(app.getHttpServer())
      .post('/api/ingest/har')
      .set('Host', host())
      .set('Origin', 'chrome-extension://abcdefghijklmnopabcdefghijklmnop')
      .set('X-ScopeLace-Client', '1')
      .set('Authorization', `Bearer ${token}`)
      .set('Content-Type', 'application/x-har+json')
      .send(har);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await stored('door-extension')).toEqual(expected);
  });

  it('drop folder', async () => {
    const folder = join(dir, 'inbox', 'door-inbox');
    mkdirSync(folder, { recursive: true });
    const file = join(folder, 'hostile.har');
    writeFileSync(file, har);
    const old = new Date(Date.now() - 60_000);
    utimesSync(file, old, old);
    const inbox = app.get(InboxService);
    await inbox.scan('door-inbox', Date.now());
    expect(await inbox.scan('door-inbox', Date.now() + 60_000)).toBeDefined();
    expect(await stored('door-inbox')).toEqual(expected);
  });

  it('Open in Burp refuses every URL the scope refuses', async () => {
    for (const url of URLS.filter((u) => !expected.includes(new URL(u).toString()) && /^https?:/.test(u))) {
      const u = new URL(url);
      const raw = `GET ${u.pathname}${u.search} HTTP/1.1\r\nHost: ${u.host}\r\n\r\n`;
      const res = await post('/api/programs/door-upload/open-in').send({ tool: 'burp', raw, url });
      expect(res.status, url).toBe(400);
    }
  });
});

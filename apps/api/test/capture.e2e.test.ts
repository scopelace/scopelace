import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.factory';
import { loadConfig, type AppConfig } from '../src/config';
import { migrate, signIn } from './helpers';

/* Capture filters (in-scope noise skipped on import) and the extension's scope endpoint. */

const root = resolve(__dirname, '..', '..', '..');
const P = '/api/programs/filehub-live';
let dir: string;
let config: AppConfig;
let app: INestApplication;
let cookie = '';
const host = () => `127.0.0.1:${config.port}`;
const get = (p: string) => request(app.getHttpServer()).get(p).set('Host', host()).set('Cookie', cookie);
const send = (m: 'post' | 'put', p: string) => request(app.getHttpServer())[m](p).set('Host', host()).set('X-ScopeLace-Client', '1').set('Cookie', cookie);

const entry = (url: string, mime: string, method = 'GET') => ({
  startedDateTime: '2026-11-21T10:00:00.000Z',
  time: 5,
  request: { method, url, httpVersion: 'HTTP/1.1', headers: [], queryString: [], cookies: [], headersSize: -1, bodySize: 0 },
  response: { status: 200, statusText: 'OK', httpVersion: 'HTTP/1.1', headers: [{ name: 'Content-Type', value: mime }], cookies: [], content: { size: 2, mimeType: mime, text: mime.includes('json') ? '{}' : '' }, redirectURL: '', headersSize: -1, bodySize: 2 },
  cache: {},
  timings: { send: 0, wait: 5, receive: 0 },
});
const har = { log: { version: '1.2', creator: { name: 'test', version: '1' }, entries: [
  entry('http://127.0.0.1:4500/api/files', 'application/json'),
  entry('http://127.0.0.1:4500/static/logo.png', 'image/png'),
  entry('http://127.0.0.1:4500/static/app.css', 'text/css'),
  entry('http://127.0.0.1:4500/static/app.js', 'application/javascript'),
  entry('http://127.0.0.1:4500/collect', 'text/plain', 'POST'),
  entry('http://127.0.0.1:9999/elsewhere', 'application/json'),
] } };

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scopelace-capture-'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SCOPELACE_DATA_DIR: dir,
    DATABASE_URL: `file:${join(dir, 'capture.db')}`,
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
  const scope = JSON.parse(readFileSync(join(root, 'examples/scopes/filehub-live.scope.json'), 'utf8'));
  await send('post', '/api/programs').send({ ...scope, capture: { skip: ['static', 'telemetry'] } }).expect(201);
});

afterAll(async () => {
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('capture filters', () => {
  it('skip in-scope noise on import, count it apart from refused traffic, and keep scripts', async () => {
    const r = await send('post', `${P}/imports`).attach('file', Buffer.from(JSON.stringify(har)), 'mixed.har').expect(201);
    expect(r.body.kept).toBe(2);
    expect(r.body.filtered).toEqual({ total: 3, byKind: { static: 2, telemetry: 1 } });
    expect(r.body.refused.total).toBe(1);
    const eps = (await get(`${P}/endpoints`).expect(200)).body.map((e: { pathTemplate: string }) => e.pathTemplate).sort();
    expect(eps).toEqual(['/api/files', '/static/app.js']);
  });

  it('give the extension its program scope and filters for its key, and nothing without one', async () => {
    const key = (await send('post', `${P}/ingest-keys`).send({ label: 'test' }).expect(201)).body.token;
    const r = await request(app.getHttpServer()).get('/api/ingest/scope').set('Host', host()).set('Authorization', `Bearer ${key}`).expect(200);
    expect(r.body).toMatchObject({ programId: 'filehub-live', include: ['127.0.0.1:4500'], exclude: ['127.0.0.1/api/__lab/'], capture: { skip: ['static', 'telemetry'] }, killSwitch: false });
    await request(app.getHttpServer()).get('/api/ingest/scope').set('Host', host()).expect(401);
    await request(app.getHttpServer()).get('/api/ingest/scope').set('Host', host()).set('Authorization', 'Bearer sli_notarealkeynotarealkey00').expect(401);
  });
});

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.factory';
import { loadConfig, type AppConfig } from '../src/config';
import { migrate, signIn } from './helpers';

/* Rule packs, and automatic analysis after imports (jobs are queued; the worker is off here). */

const root = resolve(__dirname, '..', '..', '..');
const P = '/api/programs/filehub-live';
let dir: string;
let config: AppConfig;
let app: INestApplication;
let cookie = '';
let ollama: Server;
const host = () => `127.0.0.1:${config.port}`;
const get = (p: string) => request(app.getHttpServer()).get(p).set('Host', host()).set('Cookie', cookie);
const send = (m: 'post' | 'put' | 'patch' | 'delete', p: string) => request(app.getHttpServer())[m](p).set('Host', host()).set('X-ScopeLace-Client', '1').set('Cookie', cookie);

const entry = (url: string, status = 200, body = '{}') => ({
  startedDateTime: new Date().toISOString(),
  time: 5,
  request: { method: 'GET', url, httpVersion: 'HTTP/1.1', headers: [], queryString: [], cookies: [], headersSize: -1, bodySize: 0 },
  response: { status, statusText: 'OK', httpVersion: 'HTTP/1.1', headers: [{ name: 'Content-Type', value: 'application/json' }], cookies: [], content: { size: body.length, mimeType: 'application/json', text: body }, redirectURL: '', headersSize: -1, bodySize: body.length },
  cache: {},
  timings: { send: 0, wait: 5, receive: 0 },
});
const har = (...urls: string[]) => Buffer.from(JSON.stringify({ log: { version: '1.2', creator: { name: 't', version: '1' }, entries: urls.map((u) => entry(u)) } }));
const jobs = async () => (await get(`${P}/ai/jobs`).expect(200)).body as { task: string; endpointId: string }[];
const settle = () => new Promise((r) => setTimeout(r, 400));

beforeAll(async () => {
  ollama = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ models: ['qwen3:8b', 'qwen3-coder:30b', 'qwen3:30b', 'qwen3:32b'].map((name) => ({ name })) }));
  });
  await new Promise<void>((r) => ollama.listen(0, '127.0.0.1', r));
  dir = mkdtempSync(join(tmpdir(), 'scopelace-auto-'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SCOPELACE_DATA_DIR: dir,
    DATABASE_URL: `file:${join(dir, 'a.db')}`,
    SCOPELACE_AI_WORKER: '0',
    SCOPELACE_CAIDO_WATCH_MS: '3600000',
    SCOPELACE_INBOX_DIR: join(dir, 'inbox'),
    SCOPELACE_INBOX_POLL_MS: '3600000',
    SCOPELACE_OLLAMA_URL: `http://127.0.0.1:${(ollama.address() as { port: number }).port}`,
    PRISMA_HIDE_UPDATE_MESSAGE: '1',
  };
  delete env['SCOPELACE_AUTO_ANALYSIS'];
  migrate(env);
  config = loadConfig(env);
  app = await createApp(config, false);
  await app.init();
  cookie = await signIn(app, host());
  const scope = JSON.parse(readFileSync(join(root, 'examples/scopes/filehub-live.scope.json'), 'utf8'));
  await send('post', '/api/programs').send(scope).expect(201);
});

afterAll(async () => {
  await app?.close();
  ollama?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('rule packs', () => {
  it('lists OWASP and stack packs, and installs one without duplicating rules', async () => {
    const packs = (await get(`${P}/rules/packs`).expect(200)).body as { id: string; rules: { installed: boolean }[] }[];
    expect(packs.map((p) => p.id)).toEqual(expect.arrayContaining(['owasp-web-2025', 'owasp-api-2023', 'stack-spring', 'stack-graphql']));
    const first = (await send('post', `${P}/rules/packs/owasp-api-2023`).expect(201)).body;
    expect(first.added).toBeGreaterThan(5);
    expect((await send('post', `${P}/rules/packs/owasp-api-2023`).expect(201)).body.added).toBe(0);
    const api = ((await get(`${P}/rules/packs`).expect(200)).body as { id: string; rules: { installed: boolean }[] }[]).find((p) => p.id === 'owasp-api-2023')!;
    expect(api.rules.every((r) => r.installed)).toBe(true);
    await send('post', `${P}/rules/packs/nope`).expect(404);
  });

  it('switches a whole pack off and on, counts its matches, and removes it', async () => {
    type Pack = { id: string; installed: number; enabled: number; matches: number; suggested: unknown; rules: { enabled: boolean }[] };
    const list = async () => (await get(`${P}/rules/packs`).expect(200)).body as Pack[];
    const before = (await list()).find((p) => p.id === 'owasp-api-2023')!;
    expect(before.enabled).toBe(before.installed);
    expect(typeof before.matches).toBe('number');
    expect((await send('patch', `${P}/rules/packs/owasp-api-2023`).send({ enabled: false }).expect(200)).body.changed).toBe(before.installed);
    expect((await list()).find((p) => p.id === 'owasp-api-2023')!.enabled).toBe(0);
    await send('patch', `${P}/rules/packs/owasp-api-2023`).send({ enabled: 'yes' }).expect(400);
    await send('patch', `${P}/rules/packs/owasp-api-2023`).send({ enabled: true }).expect(200);
    expect((await send('delete', `${P}/rules/packs/owasp-api-2023`).expect(200)).body.removed).toBe(before.installed);
    expect((await list()).find((p) => p.id === 'owasp-api-2023')!.installed).toBe(0);
    // The more packs are listed too, each with a suggestion (or null) from the traffic.
    const all = await list();
    expect(all.map((p) => p.id)).toEqual(expect.arrayContaining(['stack-wordpress', 'auth-tokens', 'cloud-storage', 'file-upload']));
    expect(all.every((p) => p.suggested === null || typeof p.suggested === 'object')).toBe(true);
    // Back as it was for the automatic-analysis tests below.
    await send('post', `${P}/rules/packs/owasp-api-2023`).expect(201);
  });
});

describe('automatic analysis', () => {
  it('queues triage for new endpoints after an import, and a deeper look where a high rule matched', async () => {
    await send('post', `${P}/imports`).attach('file', har('http://127.0.0.1:4500/api/files', 'http://127.0.0.1:4500/api/share?token=abcdef123456'), 'a.har').expect(201);
    await settle();
    const j = await jobs();
    expect(j.filter((x) => x.task === 'triage')).toHaveLength(2);
    expect(j.filter((x) => x.task === 'deep')).toHaveLength(1);
  });

  it('does not queue the same endpoint twice, and a program can switch it off', async () => {
    await send('post', `${P}/imports`).attach('file', har('http://127.0.0.1:4500/api/files?x=1'), 'b.har').expect(201);
    await settle();
    expect((await jobs()).filter((x) => x.task === 'triage')).toHaveLength(2);
    const scope = (await get(P).expect(200)).body.scope;
    await send('put', `${P}/scope`).send({ ...scope, analysis: { newEndpoints: false, highMatches: false } }).expect(200);
    await send('post', `${P}/imports`).attach('file', har('http://127.0.0.1:4500/api/other'), 'c.har').expect(201);
    await settle();
    expect((await jobs()).filter((x) => x.task === 'triage')).toHaveLength(2);
  });

  it('looks again when something new happens in an import, says why, and can be switched off', async () => {
    const errors = (n: number) => Buffer.from(JSON.stringify({ log: { version: '1.2', creator: { name: 't', version: '1' }, entries: Array.from({ length: n }, () => entry('http://127.0.0.1:4500/api/files', 500, 'Error\nSQLSTATE[42000]: syntax error near "files"')) } }));
    const scope = (await get(P).expect(200)).body.scope;
    await send('put', `${P}/scope`).send({ ...scope, analysis: { newEndpoints: false, highMatches: false, events: true } }).expect(200);
    await send('post', `${P}/imports`).attach('file', errors(2), 'd.har').expect(201);
    await settle();
    const all = (await get(`${P}/ai/jobs`).expect(200)).body as { task: string; reason: string; endpoint: { pathTemplate: string } }[];
    const queued = all.filter((j) => j.reason.startsWith('New:'));
    expect(queued).toHaveLength(1);
    expect(queued[0]!.endpoint.pathTemplate).toBe('/api/files');
    await send('put', `${P}/scope`).send({ ...scope, analysis: { newEndpoints: false, highMatches: false, events: false } }).expect(200);
    await send('post', `${P}/imports`).attach('file', errors(3), 'e.har').expect(201);
    await settle();
    expect(((await get(`${P}/ai/jobs`).expect(200)).body as unknown[]).length).toBe(all.length);
  });
});

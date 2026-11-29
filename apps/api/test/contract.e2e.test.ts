import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.factory';
import { loadConfig, type AppConfig } from '../src/config';
import { migrate, signIn } from './helpers';

/* Stored answers checked against the OpenAPI document. */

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
const put = (p: string) => request(app.getHttpServer()).put(p).set('Host', host()).set('Cookie', cookie).set('X-ScopeLace-Client', '1');

const spec = {
  openapi: '3.0.3',
  servers: [{ url: 'https://api.shoplab.test' }],
  paths: {
    '/api/orders/{id}': {
      get: {
        responses: {
          '200': { description: 'ok', content: { 'application/json': { schema: { type: 'object', required: ['id', 'total'], additionalProperties: false, properties: { id: { type: 'integer' }, total: { type: 'number' }, owner: { type: 'string' } } } } } },
          '404': { description: 'not found' },
        },
      },
    },
    '/api/never': { get: { responses: { '200': { description: 'ok', content: { 'application/json': { schema: { type: 'object' } } } } } } },
  },
};
const entry = (path: string, status: number, body: unknown, at: string) => ({
  startedDateTime: at, time: 5,
  request: { method: 'GET', url: `https://api.shoplab.test${path}`, httpVersion: 'HTTP/1.1', headers: [], queryString: [], cookies: [], headersSize: -1, bodySize: 0 },
  response: { status, statusText: '', httpVersion: 'HTTP/1.1', headers: [{ name: 'Content-Type', value: 'application/json' }], cookies: [], content: { size: 1, mimeType: 'application/json', text: JSON.stringify(body) }, redirectURL: '', headersSize: -1, bodySize: 1 },
  cache: {}, timings: { send: 0, wait: 5, receive: 0 },
});

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scopelace-contract-test-'));
  const env: NodeJS.ProcessEnv = { ...process.env, SCOPELACE_DATA_DIR: dir, DATABASE_URL: `file:${join(dir, 'c.db')}`, SCOPELACE_AI_WORKER: '0', SCOPELACE_AUTO_ANALYSIS: '0', SCOPELACE_CAIDO_WATCH_MS: '3600000', SCOPELACE_ZAP_WATCH_MS: '3600000', SCOPELACE_INBOX_DIR: join(dir, 'inbox'), SCOPELACE_INBOX_POLL_MS: '3600000', PRISMA_HIDE_UPDATE_MESSAGE: '1' };
  migrate(env);
  config = loadConfig(env);
  app = await createApp(config, false);
  await app.init();
  cookie = await signIn(app, host());
  await post('/api/programs').send(scope).expect(201);
  await post(`${P}/imports`).attach('file', Buffer.from(JSON.stringify(spec)), 'openapi.json').expect(201);
  const har = { log: { version: '1.2', creator: { name: 't', version: '1' }, entries: [
    entry('/api/orders/1', 200, { id: 1, total: 9.5 }, '2026-11-24T10:00:00.000Z'),
    entry('/api/orders/2', 200, { id: '2', owner: 'bob', debug: true }, '2026-11-24T10:01:00.000Z'),
    entry('/api/orders/3', 500, { error: 'boom' }, '2026-11-24T10:02:00.000Z'),
  ] } };
  await post(`${P}/imports`).attach('file', Buffer.from(JSON.stringify(har)), 't.har').expect(201);
});

afterAll(async () => {
  await app?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('API contract', () => {
  it('names undocumented statuses and each difference, with an example request', async () => {
    const c = (await get(`${P}/contract`).expect(200)).body as {
      documented: number; withSchema: number; called: number; failing: number;
      operations: { pathTemplate: string; checked: number; passed: number; statuses: { status: number; count: number; exampleId: string }[]; problems: { at: string; problem: string; count: number; exampleId: string }[]; endpointIds: string[] }[];
    };
    expect(c).toMatchObject({ documented: 2, withSchema: 2, called: 1, failing: 1 });
    const op = c.operations[0]!;
    expect(op.pathTemplate).toBe('/api/orders/{id}');
    expect(op).toMatchObject({ checked: 3, passed: 1 });
    expect(op.statuses).toMatchObject([{ status: 500, count: 1 }]);
    expect(op.problems.map((p) => `${p.at} ${p.problem}`)).toEqual(expect.arrayContaining([
      '$.total is missing (required)',
      '$.id is string, expected integer',
      '$.debug is not in the document',
    ]));
    expect(op.problems[0]!.exampleId).toBeTruthy();
    // Documented but never called: listed, with nothing checked.
    expect(c.operations.find((o) => o.pathTemplate === '/api/never')).toMatchObject({ checked: 0, endpointIds: [] });
  });

  it('explains each difference and keeps your decision on it', async () => {
    type Op = { opKey: string; pathTemplate: string; documentedStatuses: string[]; statuses: { status: number; review: string | null }[]; problems: { at: string; problem: string; kind: string; expected: string; observed: string; exampleStatus: number; review: string | null }[] };
    const read = async () => ((await get(`${P}/contract`).expect(200)).body as { operations: Op[] }).operations[0]!;
    const op = await read();
    expect(op.documentedStatuses).toEqual(['200', '404']);
    const id = op.problems.find((p) => p.at === '$.id')!;
    expect(id).toMatchObject({ kind: 'wrong-type', expected: 'integer', observed: '"2"', exampleStatus: 200, review: null });
    const debug = op.problems.find((p) => p.at === '$.debug')!;
    expect(debug).toMatchObject({ kind: 'not-documented', observed: 'true' });
    expect(debug.expected).toContain('fields id, total, owner');
    expect(op.problems.find((p) => p.at === '$.total')).toMatchObject({ kind: 'missing', observed: 'absent' });

    await put(`${P}/contract/review`).send({ opKey: op.opKey, at: '$.debug', problem: 'is not in the document', state: 'bug', note: 'debug flag leaks' }).expect(200);
    await put(`${P}/contract/review`).send({ opKey: op.opKey, at: 'status', problem: '500', state: 'expected' }).expect(200);
    await put(`${P}/contract/review`).send({ opKey: op.opKey, at: '$.id', problem: 'x', state: 'maybe' }).expect(400);
    let again = await read();
    expect(again.problems.find((p) => p.at === '$.debug')!.review).toBe('bug');
    expect(again.statuses[0]!.review).toBe('expected');
    await put(`${P}/contract/review`).send({ opKey: op.opKey, at: '$.debug', problem: 'is not in the document', state: null }).expect(200);
    again = await read();
    expect(again.problems.find((p) => p.at === '$.debug')!.review).toBeNull();
    const audit = (await get('/api/audit?take=20').expect(200)).body as { action: string }[];
    expect(audit.some((a) => a.action === 'contract.reviewed')).toBe(true);
  });
});

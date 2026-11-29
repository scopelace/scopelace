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
const send = (m: 'post' | 'put' | 'patch' | 'delete', p: string) => request(app.getHttpServer())[m](p).set('Host', host()).set('Cookie', cookie).set('X-ScopeLace-Client', '1');

const definition = {
  id: 'acme-scan',
  name: 'Acme scanner',
  format: 'jsonl',
  detect: { keys: ['acme_check', 'where'] },
  produces: 'finding',
  map: { url: 'where', title: 'acme_check', severity: 'risk', ruleId: 'acme_check', evidence: ['why'] },
  severityMap: { P2: 'high' },
};
const output = [
  '{"acme_check":"missing-auth","where":"https://api.shoplab.test/api/orders/1001","risk":"P2","why":"200 without a token"}',
  '{"acme_check":"missing-auth","where":"https://cdn.thirdparty.test/x","risk":"P2","why":"out of scope"}',
].join('\n');

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scopelace-readers-test-'));
  const env: NodeJS.ProcessEnv = { ...process.env, SCOPELACE_DATA_DIR: dir, DATABASE_URL: `file:${join(dir, 'readers.db')}`, SCOPELACE_AI_WORKER: '0', SCOPELACE_AUTO_ANALYSIS: '0', SCOPELACE_CAIDO_WATCH_MS: '3600000', SCOPELACE_ZAP_WATCH_MS: '3600000', PRISMA_HIDE_UPDATE_MESSAGE: '1' };
  migrate(env);
  config = loadConfig(env);
  app = await createApp(config, false);
  await app.init();
  cookie = await signIn(app, host());
  await send('post', '/api/programs').send(scope).expect(201);
});

afterAll(async () => {
  await app?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('custom tool readers', () => {
  it('lists the built-in readers and tries a definition on a sample without saving', async () => {
    const list = (await get('/api/readers').expect(200)).body as { builtIn: { id: string }[]; custom: unknown[] };
    expect(list.builtIn.length).toBeGreaterThan(30);
    expect(list.custom).toEqual([]);
    const t = (await send('post', '/api/readers/test').send({ definition, sample: output }).expect(201)).body;
    expect(t).toMatchObject({ matches: true, counts: { findings: 2 } });
    expect(t.preview.findings[0]).toMatchObject({ title: 'missing-auth', severity: 'high' });
    const bad = (await send('post', '/api/readers/test').send({ definition: { ...definition, map: {} }, sample: output }).expect(400)).body;
    expect(bad.message).toMatch(/Map a url/);
    await send('put', '/api/readers').send({ definition: { ...definition, id: 'nuclei' } }).expect(400);
  });

  it('saves the reader and imports a file with it, through the scope check', async () => {
    await send('put', '/api/readers').send({ definition }).expect(200);
    const r = (await send('post', `${P}/imports`).attach('file', Buffer.from(output), 'acme.jsonl').expect(201)).body;
    expect(r.adapter).toBe('custom:acme-scan');
    expect(r.findings).toMatchObject({ total: 2, added: 1, outOfScope: 1 });
    await send('patch', '/api/readers/acme-scan').send({ enabled: false }).expect(200);
    await send('post', `${P}/imports`).attach('file', Buffer.from(output), 'acme2.jsonl').expect(415);
    await send('delete', '/api/readers/acme-scan').expect(200);
    await send('delete', '/api/readers/acme-scan').expect(404);
  });
});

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
const fixture = (name: string) => readFileSync(join(root, 'tests/fixtures', name));
const P = '/api/programs/shoplab-local';

let dir: string;
let config: AppConfig;
let app: INestApplication;
let cookie = '';
const host = () => `127.0.0.1:${config.port}`;
const get = (p: string) => request(app.getHttpServer()).get(p).set('Host', host()).set('Cookie', cookie);
const post = (p: string) => request(app.getHttpServer()).post(p).set('Host', host()).set('Cookie', cookie).set('X-ScopeLace-Client', '1');
const upload = (name: string, file = fixture(name)) => post(`${P}/imports`).attach('file', file, name);

interface Row { method: string; status: number; source: string; sourceFile: string; capturedAt: string | null; importedAt: string; importRun?: unknown }
const rows = async (q = '') => (await get(`${P}/exchanges${q}`).expect(200)).body as Row[];

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scopelace-evidence-test-'));
  const env: NodeJS.ProcessEnv = { ...process.env, SCOPELACE_DATA_DIR: dir, DATABASE_URL: `file:${join(dir, 'evidence.db')}`, SCOPELACE_AI_WORKER: '0', SCOPELACE_AUTO_ANALYSIS: '0', PRISMA_HIDE_UPDATE_MESSAGE: '1' };
  migrate(env);
  config = loadConfig(env);
  app = await createApp(config, false);
  await app.init();
  cookie = await signIn(app, host());
  await post('/api/programs').send(scope).expect(201);
  await upload('cart-checkout-a.har').expect(201);
  await upload('cart-checkout-b.har').expect(201);
});

afterAll(async () => {
  await app?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('traffic evidence: source, capture time and import time', () => {
  it('keeps GET and POST on the same path as two operations', async () => {
    const eps = (await get(`${P}/endpoints`).expect(200)).body as { method: string; pathTemplate: string; hitCount: number }[];
    expect(eps.filter((e) => e.pathTemplate === '/api/catalog/cart').map((e) => `${e.method} ${e.hitCount}`).sort()).toEqual(['GET 2', 'POST 2']);
  });

  it('reports the capture time apart from the import time, in UTC whatever offset the file used', async () => {
    const [latest] = await rows('?method=POST');
    expect(latest).toMatchObject({ status: 503, source: 'har', sourceFile: 'cart-checkout-b.har', capturedAt: '2026-11-20T09:00:05.000Z' });
    expect(latest!.importedAt).not.toBe(latest!.capturedAt);
    expect(latest!.importRun).toBeUndefined();
  });

  it('filters by capture window and source', async () => {
    expect((await rows('?method=POST&to=2026-11-15T00:00:00.000Z')).map((r) => r.status)).toEqual([200]);
    expect((await rows('?method=POST&from=2026-11-15T00:00:00.000Z')).map((r) => r.status)).toEqual([503]);
    expect(await rows('?source=har')).toHaveLength(4);
    expect(await rows('?source=caido')).toHaveLength(0);
    await get(`${P}/exchanges?from=yesterday`).expect(400);
  });

  it('recognises the same file twice', async () => {
    const again = (await upload('cart-checkout-a.har').expect(201)).body as { kept: number; duplicates: number };
    expect(again).toMatchObject({ kept: 0, duplicates: 2 });
    expect(await rows()).toHaveLength(4);
  });

  it('never passes off a time a reader filled in as a capture time', async () => {
    const nuclei = JSON.stringify({ 'template-id': 'tech-detect', info: { name: 'Tech', severity: 'info' }, type: 'http', host: 'https://api.shoplab.test', 'matched-at': 'https://api.shoplab.test/api/health' });
    await upload('scan.jsonl', Buffer.from(`${nuclei}\n`)).expect(201);
    const scanned = (await rows('?source=nuclei'))[0]!;
    expect(scanned.capturedAt).toBeNull();
    // Inside any window it stays out; without one it is still listed.
    expect(await rows('?source=nuclei&from=2000-01-01T00:00:00.000Z')).toHaveLength(0);
    const sources = (await get(`${P}/traffic-sources`).expect(200)).body as { source: string; requests: number; withoutCaptureTime: number }[];
    expect(sources).toEqual([{ source: 'har', requests: 4, withoutCaptureTime: 0 }, { source: 'nuclei', requests: 1, withoutCaptureTime: 1 }]);
  });
});

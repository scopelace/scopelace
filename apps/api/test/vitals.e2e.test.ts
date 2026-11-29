import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.factory';
import { loadConfig, type AppConfig } from '../src/config';
import { migrate, signIn } from './helpers';

/* Overview for a lead: vitals, where the work stands, the team feed. */

const root = resolve(__dirname, '..', '..', '..');
const scope = JSON.parse(readFileSync(join(root, 'examples/scopes/shoplab.scope.json'), 'utf8')) as Record<string, unknown>;
const har = readFileSync(join(root, 'examples/synthetic-traffic/shoplab-basic.har'));
const P = '/api/programs/shoplab-local';
let dir: string;
let config: AppConfig;
let app: INestApplication;
let cookie = '';
const host = () => `127.0.0.1:${config.port}`;
const get = (p: string) => request(app.getHttpServer()).get(p).set('Host', host()).set('Cookie', cookie);
const send = (m: 'post' | 'put' | 'delete', p: string) => request(app.getHttpServer())[m](p).set('Host', host()).set('Cookie', cookie).set('X-ScopeLace-Client', '1');

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scopelace-vitals-'));
  const env: NodeJS.ProcessEnv = { ...process.env, SCOPELACE_DATA_DIR: dir, DATABASE_URL: `file:${join(dir, 'v.db')}`, SCOPELACE_AI_WORKER: '0', SCOPELACE_AUTO_ANALYSIS: '0', SCOPELACE_INBOX_DIR: join(dir, 'inbox'), SCOPELACE_INBOX_POLL_MS: '3600000', PRISMA_HIDE_UPDATE_MESSAGE: '1' };
  migrate(env);
  config = loadConfig(env);
  app = await createApp(config, false);
  await app.init();
  cookie = await signIn(app, host());
  await send('post', '/api/programs').send(scope).expect(201);
  await send('post', `${P}/imports`).attach('file', har, 'shoplab-basic.har').expect(201);
});

afterAll(async () => {
  await app?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('overview vitals, progress and feed', () => {
  it('counts the last window against the one before, tracks progress and lists who did what', async () => {
    const v = (await get(`${P}/stats/vitals?window=24h`).expect(200)).body;
    expect(v.window).toBe('24h');
    expect(v.buckets).toHaveLength(48);
    expect(v.totals.requests).toBeGreaterThan(0);
    // New endpoints count by when they first appear in the captured traffic (this HAR is old).
    expect(v.totals.endpoints).toBe(0);
    expect(v.previous.requests).toBe(0);
    expect(typeof v.totals.latencyMs).toBe('number');
    expect(v.buckets.reduce((n: number, b: { requests: number }) => n + b.requests, 0)).toBe(v.totals.requests);
    expect((await get(`${P}/stats/vitals?window=nonsense`).expect(200)).body.window).toBe('7d');

    const eps = (await get(`${P}/endpoints`).expect(200)).body as { id: string; pathTemplate: string }[];
    const orders = eps.find((e) => e.pathTemplate === '/api/orders/{id}')!;
    await send('post', `${P}/endpoints/${orders.id}/claim`).send({ on: true }).expect(201);
    const h = (await send('post', `${P}/hypotheses`).send({ endpointId: orders.id, title: 'IDOR on orders', rationale: 'Two users.', verify: ['Repeat as bob'] }).expect(201)).body.id as string;
    await send('post', `${P}/hypotheses/${h}/comments`).send({ text: 'I can reproduce with bob' }).expect(201);
    await send('post', `/api/hypotheses/${h}/decision`).send({ status: 'confirmed', severity: 'high', notes: 'Reproduced with two accounts.' }).expect(201);

    const p = (await get(`${P}/stats/progress`).expect(200)).body;
    expect(p.endpoints).toBe(eps.length);
    expect(p.review.testing).toBe(1);
    expect(p.review.untested).toBe(eps.length - 1);
    expect(p.findings.confirmed).toBe(1);
    expect(p.findings.severity).toEqual({ high: 1 });

    const f = (await get(`${P}/stats/feed`).expect(200)).body;
    const kinds = f.items.map((i: { kind: string }) => i.kind);
    expect(kinds).toEqual(expect.arrayContaining(['claim', 'comment', 'idea', 'confirmed', 'import']));
    expect(f.items.find((i: { kind: string }) => i.kind === 'comment').text).toContain('I can reproduce with bob');
    expect(f.people).toEqual([expect.objectContaining({ testing: 1, confirmed: 1 })]);
    expect(f.people[0].name).toBe(f.me);
  });
});

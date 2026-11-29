import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.factory';
import { loadConfig, type AppConfig } from '../src/config';
import { migrate, signIn } from './helpers';

/* The bounty tracker, the duplicate hint and the programs dashboard. */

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
  dir = mkdtempSync(join(tmpdir(), 'scopelace-bounty-'));
  const env: NodeJS.ProcessEnv = { ...process.env, SCOPELACE_DATA_DIR: dir, DATABASE_URL: `file:${join(dir, 'b.db')}`, SCOPELACE_AI_WORKER: '0', SCOPELACE_AUTO_ANALYSIS: '0', SCOPELACE_INBOX_DIR: join(dir, 'inbox'), SCOPELACE_INBOX_POLL_MS: '3600000', PRISMA_HIDE_UPDATE_MESSAGE: '1' };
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

describe('bounty tracker', () => {
  it('tracks a confirmed finding from submitted to paid, with totals and a dashboard', async () => {
    const eps = (await get(`${P}/endpoints`).expect(200)).body as { id: string; pathTemplate: string }[];
    const orders = eps.find((e) => e.pathTemplate === '/api/orders/{id}')!;
    const mk = async (title: string) => (await send('post', `${P}/hypotheses`).send({ endpointId: orders.id, title, rationale: 'Shown by two requests.', verify: ['Repeat as bob'] }).expect(201)).body.id as string;
    const a = await mk('IDOR: read another user order');
    // Only confirmed findings are submitted.
    await send('put', `${P}/hypotheses/${a}/submission`).send({ platform: 'hackerone' }).expect(400);
    await send('post', `/api/hypotheses/${a}/decision`).send({ status: 'confirmed', severity: 'high', notes: 'Reproduced with two accounts.' }).expect(201);
    await send('put', `${P}/hypotheses/${a}/submission`).send({ platform: 'nowhere' }).expect(400);
    await send('put', `${P}/hypotheses/${a}/submission`).send({ platform: 'hackerone', reference: '#123456', submittedAt: '2026-11-01' }).expect(200);
    await send('put', `${P}/hypotheses/${a}/submission`).send({ state: 'triaged', payout: 750 }).expect(200);
    const paid = (await send('put', `${P}/hypotheses/${a}/submission`).send({ state: 'paid', paidAt: '2026-11-20' }).expect(200)).body;
    expect(paid).toMatchObject({ platform: 'hackerone', reference: '#123456', state: 'paid', payout: 750, currency: 'USD' });
    expect((paid.history as { state: string }[]).map((h) => h.state)).toEqual(['submitted', 'triaged', 'paid']);

    const list = (await get('/api/bounties').expect(200)).body;
    expect(list.summary).toMatchObject({ count: 1, paid: { USD: 750 }, acceptance: 1, daysToPay: 19 });
    expect(list.rows[0]).toMatchObject({ title: 'IDOR: read another user order', programName: expect.any(String), state: 'paid' });

    // A second, similar finding: the hint points at the first.
    const b = await mk('IDOR: another user order readable');
    await send('post', `/api/hypotheses/${b}/decision`).send({ status: 'confirmed', severity: 'high', notes: 'Same pattern.' }).expect(201);
    const sim = (await get(`${P}/hypotheses/${b}/similar`).expect(200)).body as { id: string; submission: { reference: string } | null }[];
    expect(sim[0]).toMatchObject({ id: a, submission: { reference: '#123456' } });

    const dash = (await get('/api/dashboard').expect(200)).body;
    expect(dash.programs[0]).toMatchObject({ id: 'shoplab-local', confirmed: 2, submissions: 1, waiting: 0, paid: { USD: 750 } });
    expect(dash.programs[0].endpoints).toBeGreaterThan(0);
    expect(dash.bounties.paid).toEqual({ USD: 750 });

    await send('delete', `${P}/hypotheses/${a}/submission`).expect(200);
    expect((await get('/api/bounties').expect(200)).body.summary.count).toBe(0);
  });
});

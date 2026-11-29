import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.factory';
import { loadConfig, type AppConfig } from '../src/config';
import { migrate, signIn } from './helpers';

/* Pre-recorded labs load into a ready program: traffic imported, users named, answer key stored. */

let dir: string;
let config: AppConfig;
let app: INestApplication;
let cookie = '';
const host = () => `127.0.0.1:${config.port}`;
const get = (p: string) => request(app.getHttpServer()).get(p).set('Host', host()).set('Cookie', cookie);
const post = (p: string) => request(app.getHttpServer()).post(p).set('Host', host()).set('X-ScopeLace-Client', '1').set('Cookie', cookie);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scopelace-labs-test-'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SCOPELACE_DATA_DIR: dir,
    DATABASE_URL: `file:${join(dir, 'labs.db')}`,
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
});

afterAll(async () => {
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('pre-recorded labs', () => {
  it('lists the five labs', async () => {
    const labs = (await get('/api/labs').expect(200)).body as { id: string; loaded: boolean; users: unknown[] }[];
    expect(labs.map((l) => l.id)).toEqual(['shoplab', 'teamboard', 'graphlab', 'walletlab', 'filehub']);
    expect(labs.every((l) => !l.loaded)).toBe(true);
  });

  it('loads TeamBoard with four named users and the access-control hints', async () => {
    const r = (await post('/api/labs/teamboard/load').expect(201)).body as { programId: string; users: { label: string; requests: number; fingerprints: number }[] };
    expect(r.programId).toBe('teamboard-demo');
    expect(r.users.map((u) => u.label)).toEqual(['Alice', 'Bob', 'Dave', 'Carol']);
    expect(r.users.every((u) => u.requests > 0 && u.fingerprints === 1)).toBe(true);
    const m = (await get('/api/programs/teamboard-demo/auth-matrix').expect(200)).body as { rows: { endpoint: { method: string; pathTemplate: string }; flags: string[]; sameObject: { url: string; users: string[] } | null; cells: Record<string, { okSize: number | null }> }[] };
    const task = m.rows.find((x) => x.endpoint.pathTemplate === '/api/workspaces/{id}/tasks/{id}' && x.endpoint.method === 'GET');
    // The same workspace's task list answered 2xx to three users: the strongest hint, with the URL to compare.
    const list = m.rows.find((x) => x.endpoint.pathTemplate === '/api/workspaces/{id}/tasks' && x.endpoint.method === 'GET');
    expect(list?.flags[0]).toBe('same-object');
    expect(list?.flags).not.toContain('shared-object');
    expect(list?.sameObject).toMatchObject({ url: '/api/workspaces/ws-101/tasks' });
    expect(list?.sameObject?.users.length).toBe(3);
    expect(task?.flags.some((f) => f === 'shared-object' || f === 'same-object')).toBe(true);
    expect(Object.values(task!.cells).some((c) => typeof c.okSize === 'number' && c.okSize > 0)).toBe(true);
    expect((await get('/api/programs/teamboard-demo/scorecard').expect(200)).body.summary.bugs).toBe(6);
    await post('/api/labs/teamboard/load').expect(409);
    expect(((await get('/api/labs').expect(200)).body as { id: string; loaded: boolean }[]).find((l) => l.id === 'teamboard')?.loaded).toBe(true);
  });

  it('loads GraphLab with per-operation endpoints and schema leads', async () => {
    await post('/api/labs/graphlab/load').expect(201);
    const eps = ((await get('/api/programs/graphlab-demo/endpoints').expect(200)).body as { pathTemplate: string }[]).map((e) => e.pathTemplate);
    expect(eps).toContain('/graphql#mutation.login');
    expect(eps).toContain('/graphql#query.invoice');
    // One /graphql URL for every object: never "the same object", only "several users on an object route".
    const gm = (await get('/api/programs/graphlab-demo/auth-matrix').expect(200)).body as { rows: { endpoint: { pathTemplate: string }; flags: string[]; sameObject: unknown }[] };
    expect(gm.rows.every((x) => !x.endpoint.pathTemplate.startsWith('/graphql') || x.sameObject === null)).toBe(true);
    const leads = (await get('/api/programs/graphlab-demo/leads?kind=route').expect(200)).body as { leads: { title: string }[] };
    expect(leads.leads.some((l) => l.title.startsWith('mutation setUserRole'))).toBe(true);
  });

  it('loads FileHub with share and signed links grouped as endpoints', async () => {
    await post('/api/labs/filehub/load').expect(201);
    const eps = ((await get('/api/programs/filehub-demo/endpoints').expect(200)).body as { method: string; pathTemplate: string }[]).map((e) => `${e.method} ${e.pathTemplate}`);
    for (const k of ['GET /s/{token}', 'GET /api/signed/{id}', 'GET /api/files/download', 'DELETE /api/files/{id}', 'GET /api/files/{id}/content']) expect(eps).toContain(k);
  });

  it('loads ShopLab and WalletLab', async () => {
    for (const id of ['shoplab', 'walletlab']) {
      const r = (await post(`/api/labs/${id}/load`).expect(201)).body as { users: { requests: number }[] };
      expect(r.users.length).toBe(2);
    }
    await post('/api/labs/nope/load').expect(404);
  });
});

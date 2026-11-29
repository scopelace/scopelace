import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.factory';
import { loadConfig, type AppConfig } from '../src/config';
import { migrate, signIn } from './helpers';

/* Testing rules on a program: required headers checked against captured traffic. */

const P = '/api/programs/walletlab-demo';
let dir: string;
let config: AppConfig;
let app: INestApplication;
let cookie = '';
const host = () => `127.0.0.1:${config.port}`;
const get = (p: string) => request(app.getHttpServer()).get(p).set('Host', host()).set('Cookie', cookie);
const send = (m: 'post' | 'put', p: string) => request(app.getHttpServer())[m](p).set('Host', host()).set('X-ScopeLace-Client', '1').set('Cookie', cookie);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scopelace-testing-rules-'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SCOPELACE_DATA_DIR: dir,
    DATABASE_URL: `file:${join(dir, 'testing.db')}`,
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
  await send('post', '/api/labs/walletlab/load').expect(201);
});

afterAll(async () => {
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('testing rules', () => {
  it('report nothing until the program sets a rule', async () => {
    const r = await get(`${P}/testing-check`).expect(200);
    expect(r.body).toMatchObject({ checked: 0, failing: 0, headers: [] });
  });

  it('are saved with the scope and checked against captured traffic', async () => {
    const scope = (await get(P).expect(200)).body.scope;
    await send('put', `${P}/scope`).send({ ...scope, testing: { requiredHeaders: [{ name: 'X-Bug-Bounty', value: 'alice' }], maxRequestsPerSecond: 2 } }).expect(200);
    const saved = (await get(P).expect(200)).body.scope;
    expect(saved.testing).toEqual({ requiredHeaders: [{ name: 'X-Bug-Bounty', value: 'alice' }], maxRequestsPerSecond: 2 });
    const r = await get(`${P}/testing-check`).expect(200);
    // The pre-recorded lab sessions were captured without the header.
    expect(r.body.checked).toBeGreaterThan(0);
    expect(r.body.failing).toBe(r.body.checked);
    expect(r.body.headers).toEqual([expect.objectContaining({ name: 'X-Bug-Bounty', expected: 'alice', missing: r.body.checked, wrongValue: 0 })]);
  });

  it('refuse a header that would smuggle a second line or replace the credential', async () => {
    const scope = (await get(P).expect(200)).body.scope;
    await send('put', `${P}/scope`).send({ ...scope, testing: { requiredHeaders: [{ name: 'X-Bug-Bounty', value: 'a\r\nHost: evil.test' }] } }).expect(400);
    await send('put', `${P}/scope`).send({ ...scope, testing: { requiredHeaders: [{ name: 'Authorization', value: 'Bearer x' }] } }).expect(400);
  });
});

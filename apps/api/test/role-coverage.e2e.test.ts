import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.factory';
import { loadConfig, type AppConfig } from '../src/config';
import { migrate, signIn } from './helpers';

/* Coverage by role: recorded results per endpoint, test user and environment, beside what the traffic showed. */

const P = '/api/programs/teamboard-demo';
let dir: string;
let config: AppConfig;
let app: INestApplication;
let cookie = '';
const host = () => `127.0.0.1:${config.port}`;
const get = (p: string) => request(app.getHttpServer()).get(p).set('Host', host()).set('Cookie', cookie);
const send = (m: 'put' | 'patch' | 'post', p: string) => request(app.getHttpServer())[m](p).set('Host', host()).set('X-ScopeLace-Client', '1').set('Cookie', cookie);

interface Cov {
  environment: string;
  environments: string[];
  roles: { key: string; label: string; identityId: string | null }[];
  rows: { endpoint: { id: string; pathTemplate: string }; cells: Record<string, { status: string; note: string | null; recordedBy: string | null }>; observed: Record<string, { count: number; ok: number; denied: number }> }[];
  counts: Record<string, number>;
  cellsTotal: number;
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scopelace-role-cov-'));
  const env: NodeJS.ProcessEnv = {
    ...process.env, SCOPELACE_DATA_DIR: dir, DATABASE_URL: `file:${join(dir, 'rc.db')}`,
    SCOPELACE_AI_WORKER: '0', SCOPELACE_AUTO_ANALYSIS: '0', SCOPELACE_CAIDO_WATCH_MS: '3600000', SCOPELACE_INBOX_DIR: join(dir, 'inbox'), SCOPELACE_INBOX_POLL_MS: '3600000', PRISMA_HIDE_UPDATE_MESSAGE: '1',
  };
  migrate(env);
  config = loadConfig(env);
  app = await createApp(config, false);
  await app.init();
  cookie = await signIn(app, host());
  await send('post', '/api/labs/teamboard/load').expect(201);
});

afterAll(async () => {
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('coverage by role', () => {
  it('lists every test user and a guest column, with what the traffic showed and nothing recorded yet', async () => {
    const c = (await get(`${P}/role-coverage`).expect(200)).body as Cov;
    expect(c.roles.length).toBeGreaterThanOrEqual(3);
    expect(c.roles.at(-1)!.key).toBe('anonymous');
    expect(c.counts.recorded).toBe(0);
    expect(c.cellsTotal).toBe(c.rows.length * c.roles.length);
    // Observed is from the traffic: some user called some endpoint.
    expect(c.rows.some((r) => Object.values(r.observed).some((o) => o.count > 0))).toBe(true);
  });

  it('records, changes, clears and keeps environments apart; a test user rename carries the results', async () => {
    const c = (await get(`${P}/role-coverage`).expect(200)).body as Cov;
    const ep = c.rows[0]!.endpoint.id;
    const role = c.roles[0]!;
    await send('put', `${P}/role-coverage`).send({ endpointId: ep, role: role.key, status: 'nope' }).expect(400);
    await send('put', `${P}/role-coverage`).send({ endpointId: ep, role: 'nobody-here', status: 'verified' }).expect(400);
    await send('put', `${P}/role-coverage`).send({ endpointId: 'missing', role: role.key, status: 'verified' }).expect(404);
    await send('put', `${P}/role-coverage`).send({ endpointId: ep, role: role.key, status: 'pending', note: 'awaiting sign-off', environment: 'staging' }).expect(200);
    await send('put', `${P}/role-coverage`).send({ endpointId: ep, role: 'anonymous', status: 'na', environment: 'staging' }).expect(200);
    await send('put', `${P}/role-coverage`).send({ endpointId: ep, role: role.key, status: 'verified', environment: 'production' }).expect(200);

    const staging = (await get(`${P}/role-coverage?environment=staging`).expect(200)).body as Cov;
    expect(staging.environments).toEqual(['production', 'staging']);
    const row = staging.rows.find((r) => r.endpoint.id === ep)!;
    expect(row.cells[role.key]).toMatchObject({ status: 'pending', note: 'awaiting sign-off' });
    expect(row.cells.anonymous!.status).toBe('na');
    expect(staging.counts).toMatchObject({ pending: 1, na: 1, recorded: 2 });
    const prod = (await get(`${P}/role-coverage?environment=production`).expect(200)).body as Cov;
    expect(prod.rows.find((r) => r.endpoint.id === ep)!.cells[role.key]!.status).toBe('verified');
    // Without a choice, the latest environment used.
    expect(((await get(`${P}/role-coverage`).expect(200)).body as Cov).environment).toBe('production');

    // Clearing goes back to "not recorded".
    await send('put', `${P}/role-coverage`).send({ endpointId: ep, role: 'anonymous', status: null, environment: 'staging' }).expect(200);
    const after = (await get(`${P}/role-coverage?environment=staging`).expect(200)).body as Cov;
    expect(after.rows.find((r) => r.endpoint.id === ep)!.cells.anonymous).toBeUndefined();

    // Rename the test user: the results follow the new name.
    await send('patch', `${P}/identities/${role.identityId}`).send({ label: `${role.label} renamed` }).expect(200);
    const renamed = (await get(`${P}/role-coverage?environment=staging`).expect(200)).body as Cov;
    expect(renamed.rows.find((r) => r.endpoint.id === ep)!.cells[`${role.label} renamed`]!.status).toBe('pending');
  });

  it('goes into the report, a CSV and JUnit; a second import adds what changed', async () => {
    const c = (await get(`${P}/role-coverage`).expect(200)).body as Cov;
    const row = c.rows.find((r) => r.endpoint.pathTemplate.includes('{id}')) ?? c.rows[1]!;
    const role = c.roles[1]!;
    await send('put', `${P}/role-coverage`).send({ endpointId: row.endpoint.id, role: role.key, status: 'failed', note: 'sees another workspace', environment: 'production' }).expect(200);

    const rep = (await get(`${P}/report`).expect(200)).body as { roleCoverage: { roles: string[]; environments: { name: string; counts: Record<string, number>; rows: { endpoint: string }[] }[] }; appChanges: unknown; markdown: string };
    const prod = rep.roleCoverage.environments.find((e) => e.name === 'production')!;
    expect(prod.counts.failed).toBe(1);
    expect(rep.markdown).toContain('## Coverage by role');
    expect(rep.markdown).toContain('### Environment: production');
    expect(rep.markdown).toContain(`as ${role.label}: sees another workspace`);
    const summary = (await get(`${P}/report/markdown?version=summary`).expect(200)).text;
    expect(summary).toContain('| Test user | Verified | Pending review | Failed | N/A |');
    expect(summary).not.toContain('| Endpoint | ');

    const csv = (await get(`${P}/report/role-coverage.csv`).expect(200)).text;
    expect(csv.split('\r\n')[0]).toContain('"Environment","Host","Endpoint","Test user","Status","Note","Recorded by"');
    expect(csv).toContain('"Failed","sees another workspace"');
    const xml = (await get(`${P}/report/junit.xml`).expect(200)).text;
    expect(xml).toContain(`Coverage by role · ${role.label} · production`);
    expect(xml).toMatch(/<failure message="1 confirmed defect">sees another workspace<\/failure>/);

    // A second import of the same endpoint with a different answer: What changed goes in the report.
    const ex = (await get(`${P}/endpoints`).expect(200)).body as { id: string; method: string; host: string; pathTemplate: string }[];
    const target = ex.find((e) => e.method === 'GET' && !e.pathTemplate.includes('{'))!;
    const har = { log: { version: '1.2', creator: { name: 't', version: '1' }, entries: [{
      startedDateTime: new Date(Date.now() + 60_000).toISOString(), time: 1,
      request: { method: 'GET', url: `http://${target.host}${target.pathTemplate}`, httpVersion: 'HTTP/1.1', headers: [], queryString: [], cookies: [], headersSize: -1, bodySize: 0 },
      response: { status: 500, statusText: 'Error', httpVersion: 'HTTP/1.1', headers: [], cookies: [], content: { size: 2, mimeType: 'application/json', text: '{}' }, redirectURL: '', headersSize: -1, bodySize: 2 },
      cache: {}, timings: { send: 0, wait: 1, receive: 0 },
    }] } };
    await send('post', `${P}/imports`).attach('file', Buffer.from(JSON.stringify(har)), 'second.har').expect(201);
    const again = (await get(`${P}/report`).expect(200)).body as { appChanges: { importName: string; changed: { endpoint: string }[]; notSeen: string[] } | null; markdown: string };
    expect(again.appChanges).not.toBeNull();
    expect(again.appChanges!.importName).toBe('second.har');
    expect(again.markdown).toContain('## What changed in the application');
    const retest = (await get(`${P}/report/markdown?version=retest`).expect(200)).text;
    expect(retest).toContain('## What changed in the application');
    expect(retest).not.toContain('## Coverage by role');
  });

  it('fills a whole column or row at once, checked first, and undoes it', async () => {
    const c = (await get(`${P}/role-coverage?environment=qa`).expect(200)).body as Cov;
    const ids = c.rows.slice(0, 5).map((r) => r.endpoint.id);
    await send('put', `${P}/role-coverage/many`).send({ environment: 'qa', cells: [] }).expect(400);
    await send('put', `${P}/role-coverage/many`).send({ environment: 'qa', cells: [{ endpointId: ids[0], role: 'nobody', status: 'na' }] }).expect(400);
    await send('put', `${P}/role-coverage/many`).send({ environment: 'qa', cells: [{ endpointId: 'missing', role: 'anonymous', status: 'na' }] }).expect(404);
    // A bad cell anywhere: nothing is written.
    await send('put', `${P}/role-coverage/many`).send({ environment: 'qa', cells: [{ endpointId: ids[0], role: 'anonymous', status: 'na' }, { endpointId: ids[1], role: 'anonymous', status: 'maybe' }] }).expect(400);
    expect(((await get(`${P}/role-coverage?environment=qa`).expect(200)).body as Cov).counts.recorded).toBe(0);

    // Guest column: N/A on five endpoints.
    const col = await send('put', `${P}/role-coverage/many`).send({ environment: 'qa', cells: ids.map((endpointId) => ({ endpointId, role: 'anonymous', status: 'na', note: 'needs a login' })) }).expect(200);
    expect(col.body).toEqual({ recorded: 5, cleared: 0 });
    // A row: every role on the first endpoint verified.
    await send('put', `${P}/role-coverage/many`).send({ environment: 'qa', cells: c.roles.filter((r) => r.key !== 'anonymous').map((r) => ({ endpointId: ids[0], role: r.key, status: 'verified' })) }).expect(200);
    const after = (await get(`${P}/role-coverage?environment=qa`).expect(200)).body as Cov;
    expect(after.counts.na).toBe(5);
    expect(after.counts.verified).toBe(c.roles.length - 1);
    expect(after.rows.find((r) => r.endpoint.id === ids[2])!.cells.anonymous).toMatchObject({ status: 'na', note: 'needs a login' });
    // Undo: the previous state, which was empty, clears them again.
    await send('put', `${P}/role-coverage/many`).send({ environment: 'qa', cells: ids.map((endpointId) => ({ endpointId, role: 'anonymous', status: null })) }).expect(200);
    expect(((await get(`${P}/role-coverage?environment=qa`).expect(200)).body as Cov).counts.na).toBe(0);
  });

  it('investigates one test user or one object ID, small enough to read', async () => {
    await get(`${P}/investigate`).expect(400);
    await get(`${P}/investigate?user=nobody`).expect(404);
    await get(`${P}/investigate?id=ab`).expect(400);
    const ids = (await get(`${P}/identities`).expect(200)).body as { id: string; label: string }[];
    const inv = (await get(`${P}/investigate?user=${ids[0]!.id}`).expect(200)).body as {
      mode: string; center: { label: string };
      tokens: { kind: string; requests: number; issuer: { pathTemplate: string } | null; endpoints: { endpoint: { pathTemplate: string }; ok: number }[] }[];
      objects: { value: string; endpoints: string[]; others: { label: string }[] }[];
    };
    expect(inv.mode).toBe('user');
    expect(inv.center.label).toBe(ids[0]!.label);
    expect(inv.tokens.length).toBeGreaterThan(0);
    expect(inv.tokens.length).toBeLessThanOrEqual(6);
    expect(inv.tokens[0]!.endpoints.length).toBeGreaterThan(0);
    expect(inv.tokens.some((t) => t.issuer?.pathTemplate.includes('login'))).toBe(true);
    // TeamBoard has objects two users both got: listed first, with who else.
    const shared = inv.objects.find((o) => o.others.length > 0);
    expect(shared).toBeDefined();
    const byId = (await get(`${P}/investigate?id=${encodeURIComponent(shared!.value)}`).expect(200)).body as { mode: string; users: { user: { label: string }; endpoints: { ok: number }[] }[] };
    expect(byId.mode).toBe('id');
    expect(byId.users.map((u) => u.user.label)).toEqual(expect.arrayContaining([ids[0]!.label, shared!.others[0]!.label]));
  });
});

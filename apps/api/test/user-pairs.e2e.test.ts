import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.factory';
import { loadConfig, type AppConfig } from '../src/config';
import { migrate, signIn } from './helpers';
import { liveness } from '../src/graph/graph.service';

/* Users compared on the TeamBoard lab's recorded sessions (several named users). */

const P = '/api/programs/teamboard-demo';
let dir: string;
let config: AppConfig;
let app: INestApplication;
let cookie = '';
const host = () => `127.0.0.1:${config.port}`;
const get = (p: string) => request(app.getHttpServer()).get(p).set('Host', host()).set('Cookie', cookie);
const send = (p: string) => request(app.getHttpServer()).post(p).set('Host', host()).set('X-ScopeLace-Client', '1').set('Cookie', cookie);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scopelace-pairs-'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SCOPELACE_DATA_DIR: dir,
    DATABASE_URL: `file:${join(dir, 'pairs.db')}`,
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
  await send('/api/labs/teamboard/load').expect(201);
});

afterAll(async () => {
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('users compared', () => {
  it('finds requests captured from two named users and turns one into a finding to check, with evidence', async () => {
    const ids = (await get(`${P}/identities`).expect(200)).body as unknown[];
    expect(ids.length).toBeGreaterThan(1);
    const eps = (await get(`${P}/endpoints`).expect(200)).body as { id: string; pathTemplate: string }[];
    type Pair = { kind: string; baseline: { id: string; identity: string }; other: { id: string; identity: string } };
    let found = null as { endpointId: string; pair: Pair } | null;
    for (const e of eps) {
      const pairs = (await get(`${P}/endpoints/${e.id}/user-pairs`).expect(200)).body as Pair[];
      const p = pairs.find((x) => x.kind === 'same-response' || x.kind === 'both-allowed');
      if (p) {
        found = { endpointId: e.id, pair: p };
        break;
      }
    }
    expect(found).not.toBeNull();
    expect(found!.pair.baseline.identity).not.toBe(found!.pair.other.identity);
    const h = (await send(`${P}/endpoints/${found!.endpointId}/user-pairs/finding`).send({ baselineId: found!.pair.baseline.id, proofId: found!.pair.other.id }).expect(201)).body;
    expect(h).toMatchObject({ status: 'unverified', source: 'module', model: 'users-compared' });
    const ev = (await get(`${P}/hypotheses/${h.id}/evidence`).expect(200)).body as { role: string; identity: string | null }[];
    expect(ev.map((e) => [e.role, e.identity])).toEqual([['baseline', found!.pair.baseline.identity], ['proof', found!.pair.other.identity]]);
    await send(`${P}/endpoints/${found!.endpointId}/user-pairs/finding`).send({ baselineId: found!.pair.other.id, proofId: found!.pair.baseline.id }).expect(400);
  });

  it('groups requests sent again to the same target and compares each with the first', async () => {
    const eps = (await get(`${P}/endpoints`).expect(200)).body as { id: string }[];
    let groups: { target: string; first: { id: string; source: string }; repeats: { id: string; differs: string[] }[] }[] = [];
    for (const e of eps) {
      groups = (await get(`${P}/endpoints/${e.id}/repeats`).expect(200)).body;
      if (groups.length) break;
    }
    expect(groups.length).toBeGreaterThan(0);
    const g = groups[0]!;
    expect(g.target).toMatch(/^[A-Z]+ \//);
    expect(g.first.source).toBeTruthy();
    expect(g.repeats[0]!.differs[0]).toMatch(/answered|Status/);
    expect(g.repeats.map((r) => r.id)).not.toContain(g.first.id);
  });

  it('shows one test user\'s requests in order, split into sessions, with issued credentials', async () => {
    const ids = (await get(`${P}/identities`).expect(200)).body as { label: string }[];
    const rows = (await get(`${P}/timeline?identity=${encodeURIComponent(ids[0]!.label)}`).expect(200)).body as { at: string; session: number; path: string; issued: string[] }[];
    expect(rows.length).toBeGreaterThan(2);
    expect(rows.map((r) => r.at)).toEqual([...rows.map((r) => r.at)].sort());
    expect(rows[0]!.session).toBe(0);
    expect(rows.every((r) => r.path.startsWith('/'))).toBe(true);
    const none = (await get(`${P}/timeline?identity=nobody-at-all`).expect(200)).body;
    expect(none).toEqual([]);
  });

  it('follows one credential: the endpoints it was sent to, in the order first used', async () => {
    const creds = (await get(`${P}/credentials`).expect(200)).body as { fingerprint: string; endpoints: number }[];
    const c = creds.find((x) => x.endpoints > 1)!;
    const trail = (await get(`${P}/credentials/${c.fingerprint}/trail`).expect(200)).body as { endpointId: string; first: string; requests: number }[];
    expect(trail).toHaveLength(c.endpoints);
    expect(trail.map((t) => t.first)).toEqual([...trail.map((t) => t.first)].sort());
    expect(trail.every((t) => t.requests > 0)).toBe(true);
    await get(`${P}/credentials/not-hex/trail`).expect(400);
  });

  it('lists hosts under their domain, in scope, with their endpoints', async () => {
    const rows = (await get(`${P}/graph/hosts`).expect(200)).body as { host: string; domain: string; inScope: boolean; endpoints: number; sources: string[]; alive: string }[];
    expect(rows.length).toBeGreaterThan(0);
    const main = rows.find((r) => r.endpoints > 0)!;
    expect(main).toMatchObject({ inScope: true });
    expect(main.sources).toContain('traffic');
    expect(main.domain.length).toBeGreaterThan(0);
    // A host seen in traffic answered HTTP.
    expect(main.alive).toBe('http');
  });

  it('decodes a pasted value and lists resends with what was changed', async () => {
    const r = (await send('/api/decode').send({ text: Buffer.from('user:1002').toString('base64') }).expect(201)).body as { plain: string; reencoded: { plain: string }[] };
    expect(r.plain).toBe('user:1002');
    expect(r.reencoded[0]!.plain).toBe('user:1001');
    await send('/api/decode').send({}).expect(400);
    expect(Array.isArray((await get(`${P}/encoded-ids`).expect(200)).body)).toBe(true);
    const groups = (await get(`${P}/repeats`).expect(200)).body as { first: { id: string }; repeats: { changes: unknown[]; answerChanged: boolean }[] }[];
    expect(groups.length).toBeGreaterThan(0);
    expect(Array.isArray(groups[0]!.repeats[0]!.changes)).toBe(true);
  });

  it('says how alive a host is from the strongest evidence', () => {
    const base = { http: false, open: false, resolves: null, dangling: false };
    expect(liveness(base)).toBe('unchecked');
    expect(liveness({ ...base, resolves: false })).toBe('dead');
    expect(liveness({ ...base, resolves: true })).toBe('resolves');
    expect(liveness({ ...base, resolves: false, dangling: true })).toBe('dangling');
    expect(liveness({ ...base, resolves: true, open: true })).toBe('open');
    expect(liveness({ ...base, open: true, http: true })).toBe('http');
  });
});

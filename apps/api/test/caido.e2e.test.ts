import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.factory';
import { migrate, signIn } from './helpers';
import { CaidoClient, REQUIRED } from '../src/caido/caido.client';
import { ANSWER_LIMIT } from '../src/common/read-capped';
import { loadConfig, type AppConfig } from '../src/config';

const root = resolve(__dirname, '..', '..', '..');
const scope = JSON.parse(readFileSync(join(root, 'examples/scopes/shoplab.scope.json'), 'utf8')) as Record<string, unknown>;
const TOKEN = 'caido-test-token-FAKE-EXAMPLE';
const b64 = (s: string) => Buffer.from(s).toString('base64');
const node = (id: string, host: string, path: string, extra = '') => ({
  id,
  host,
  port: 443,
  isTls: true,
  method: 'GET',
  path,
  query: '',
  createdAt: `2026-11-20T10:00:0${id}.000Z`,
  raw: b64(`GET ${path} HTTP/1.1\r\nHost: ${host}\r\nAuthorization: Bearer FAKE-CAIDO-TOKEN-EXAMPLE\r\n${extra}\r\n`),
  response: { statusCode: 200, roundtripTime: 30, raw: b64(`HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{"id":${id},"email":"alice@example.com"}`) },
});
const PAGES: Record<string, { nodes: unknown[]; next: string | null; end?: string }> = {
  start: { nodes: [node('1', 'api.shoplab.test', '/api/orders/1001'), node('2', 'cdn.thirdparty.test', '/lib.js')], next: 'c2' },
  c2: { nodes: [node('3', 'api.shoplab.test', '/api/orders/1002')], next: null, end: 'c3' },
};
const seen: { query: string; auth?: string }[] = [];
const replays: Record<string, unknown>[] = [];
const fullReads: string[] = [];
let caido: Server;
let dir: string;
let config: AppConfig;
let app: INestApplication;
let cookie = '';

const host = () => `127.0.0.1:${config.port}`;
const get = (p: string) => request(app.getHttpServer()).get(p).set('Host', host()).set('Cookie', cookie);
const send = (m: 'post' | 'put' | 'delete', p: string) => request(app.getHttpServer())[m](p).set('Host', host()).set('Cookie', cookie).set('X-ScopeLace-Client', '1');

beforeAll(async () => {
  caido = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const { query, variables } = JSON.parse(raw) as { query: string; variables: Record<string, unknown> };
      seen.push({ query, auth: req.headers.authorization });
      res.setHeader('Content-Type', 'application/json');
      if (query.includes('__type(')) {
        const fields = (REQUIRED as Record<string, readonly string[]>)[String(variables.name)] ?? [];
        return res.end(JSON.stringify({ data: { __type: { fields: fields.map((name) => ({ name })) } } }));
      }
      if (req.headers.authorization !== `Bearer ${TOKEN}`) {
        return res.end(JSON.stringify({ data: null, errors: [{ message: 'Operation error', extensions: { CAIDO: { code: 'AUTHORIZATION', reason: 'INVALID_TOKEN' } } }] }));
      }
      if (query.includes('runtime')) return res.end(JSON.stringify({ data: { runtime: { version: '0.57.1' } } }));
      if (query.includes('createReplaySession')) {
        replays.push(variables);
        return res.end(JSON.stringify({ data: { createReplaySession: { session: { id: 'rs1', name: 'Replay 1' }, error: null } } }));
      }
      if (query.includes('ScopeLaceRequestOriginal')) {
        const n = Object.values(PAGES).flatMap((x) => x.nodes as { id: string }[]).find((x) => x.id === variables.id);
        return res.end(JSON.stringify({ data: { request: n ?? null } }));
      }
      if (query.includes('ScopeLaceRequestFull')) {
        fullReads.push(String(variables.id));
        const n = Object.values(PAGES).flatMap((x) => x.nodes as { id: string }[]).find((x) => x.id === variables.id);
        // Request 8 has an answer too large to read, as a video in the history would.
        if (variables.id === '8') return res.end('x'.repeat(ANSWER_LIMIT + 1));
        return res.end(JSON.stringify({ data: { request: n ?? null } }));
      }
      if (query.includes('ScopeLaceRequestsEnd')) return res.end(JSON.stringify({ data: { requests: { pageInfo: { endCursor: 'c9' } } } }));
      if (query.includes('renameReplaySession')) return res.end(JSON.stringify({ data: { renameReplaySession: { session: { id: 'rs1' } } } }));
      const page = PAGES[String(variables.after ?? 'start')] ?? { nodes: [], next: null };
      res.end(JSON.stringify({ data: { requests: { pageInfo: { hasNextPage: !!page.next, endCursor: page.next ?? page.end ?? variables.after ?? null }, edges: page.nodes.map((n) => ({ node: n })) } } }));
    });
  });
  await new Promise<void>((r) => caido.listen(0, '127.0.0.1', r));
  dir = mkdtempSync(join(tmpdir(), 'scopelace-caido-test-'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SCOPELACE_DATA_DIR: dir,
    DATABASE_URL: `file:${join(dir, 'caido.db')}`,
    SCOPELACE_CAIDO_URL: `http://127.0.0.1:${(caido.address() as AddressInfo).port}`,
    SCOPELACE_CAIDO_WATCH_MS: '3600000',
    SCOPELACE_AI_WORKER: '0',
    SCOPELACE_AUTO_ANALYSIS: '0',
    PRISMA_HIDE_UPDATE_MESSAGE: '1',
  };
  delete env.SCOPELACE_CAIDO_TOKEN;
  migrate(env);
  config = loadConfig(env);
  app = await createApp(config, false);
  await app.init();
  cookie = await signIn(app, host());
  await send('post', '/api/programs').send(scope).expect(201);
});

afterAll(async () => {
  await app?.close();
  caido?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('read-only Caido client', () => {
  it('refuses mutations and subscriptions before sending anything', () => {
    expect(() => CaidoClient.assertReadOnly('mutation { deleteRequests(ids: ["1"]) { deletedIds } }')).toThrow(/read-only/);
    expect(() => CaidoClient.assertReadOnly('subscription { createdRequest { id } }')).toThrow(/read-only/);
    expect(() => CaidoClient.assertReadOnly('query X { a } mutation Y { b }')).toThrow(/read-only/);
    expect(() => CaidoClient.assertReadOnly('query { runtime { version } }')).not.toThrow();
  });

  it('refuses a Caido that is not on this machine', () => {
    expect(() => new CaidoClient({ ...config, caidoUrl: 'https://caido.example.com' })).toThrow(/loopback/);
  });
});

describe('Caido sync', () => {
  it('reports capability without a token, then needs one for data', async () => {
    const s = (await get('/api/caido/status').expect(200)).body;
    expect(s).toMatchObject({ reachable: true, tokenSet: false, capability: { compatible: true, missing: [] } });
    const res = await send('post', '/api/programs/shoplab-local/caido/sync').expect(400);
    expect(res.body.code).toBe('UNAUTHORIZED');
  });

  it('stores the token privately and never returns it', async () => {
    await send('put', '/api/caido/token').send({ token: TOKEN }).expect(200);
    const file = join(dir, 'caido.token');
    expect(existsSync(file)).toBe(true);
    // Windows has no Unix modes; there the profile folder's ACL protects the file.
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
    const s = (await get('/api/caido/status').expect(200)).body;
    expect(s).toMatchObject({ tokenSet: true, authorized: true, version: '0.57.1', versionMatches: true });
    expect(JSON.stringify(s)).not.toContain(TOKEN);
  });

  it('pulls every page through scope and redaction', async () => {
    const res = await send('post', '/api/programs/shoplab-local/caido/sync').expect(201);
    expect(res.body.fetched).toBe(3);
    expect(res.body.summary).toMatchObject({ adapter: 'caido', kept: 2, refused: { total: 1, byHost: { 'cdn.thirdparty.test': 1 } } });
    expect(res.body.state.cursor).toBe('c3');
    const ex = (await get('/api/programs/shoplab-local/exchanges').expect(200)).body as { id: string }[];
    const one = (await get(`/api/programs/shoplab-local/exchanges/${ex[0]!.id}`).expect(200)).body;
    const text = JSON.stringify(one);
    expect(text).not.toMatch(/FAKE|alice@example\.com/);
    expect(text).toContain('[REDACTED:token:');
  });

  it('only sent queries, with the token, and continues from the cursor next time', async () => {
    expect(seen.every((q) => !/\bmutation\b|\bsubscription\b/.test(q.query))).toBe(true);
    const again = await send('post', '/api/programs/shoplab-local/caido/sync').expect(201);
    expect(again.body.fetched).toBe(0);
  });

  it('reads in full only what is in scope, and gets past an answer too large to read', async () => {
    expect(fullReads.sort()).toEqual(['1', '3']);
    PAGES['c3'] = { nodes: [node('8', 'api.shoplab.test', '/api/video'), node('4', 'api.shoplab.test', '/api/orders/1004')], next: null, end: 'c4' };
    const res = await send('post', '/api/programs/shoplab-local/caido/sync').expect(201);
    // The large one still comes in, without its answer; the sync reaches the end.
    expect(res.body).toMatchObject({ fetched: 2, caughtUp: true, tooLarge: 0, summary: { kept: 2 } });
    expect(res.body.state.cursor).toBe('c4');
    delete PAGES['c3'];
  });

  it('can start from now, leaving older history in Caido', async () => {
    const res = await send('post', '/api/programs/shoplab-local/caido/skip-history').expect(201);
    expect(res.body.cursor).toBe('c9');
    expect((await send('post', '/api/programs/shoplab-local/caido/sync').expect(201)).body.fetched).toBe(0);
  });

  it('respects the kill switch', async () => {
    await send('post', '/api/programs/shoplab-local/kill-switch').send({ on: true }).expect(201);
    await send('post', '/api/programs/shoplab-local/caido/sync').expect(409);
    await send('post', '/api/programs/shoplab-local/kill-switch').send({ on: false }).expect(201);
  });

  it('can forget the token', async () => {
    await send('delete', '/api/caido/token').expect(200);
    expect((await get('/api/caido/status').expect(200)).body.tokenSet).toBe(false);
  });
});

describe('Open in Caido Replay', () => {
  it('creates a Replay tab (never sends), for in-scope targets only', async () => {
    await send('put', '/api/caido/token').send({ token: TOKEN }).expect(200);
    const raw = 'GET /api/orders/1002 HTTP/1.1\nHost: api.shoplab.test\n\n';
    await send('post', '/api/programs/shoplab-local/open-in').send({ tool: 'caido', raw, url: 'https://cdn.thirdparty.test/' }).expect(400);
    const res = await send('post', '/api/programs/shoplab-local/open-in').send({ tool: 'caido', raw, url: 'https://api.shoplab.test/api/orders/1002', name: 'IDOR check' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const r = res.body;
    expect(r).toMatchObject({ tool: 'caido', sessionId: 'rs1' });
    const input = (replays[0] as { input: { kind: string; requestSource: { raw: { raw: string; connectionInfo: { host: string; port: number; isTLS: boolean } } } } }).input;
    expect(input.kind).toBe('HTTP');
    expect(input.requestSource.raw.connectionInfo).toEqual({ host: 'api.shoplab.test', port: 443, isTLS: true });
    expect(Buffer.from(input.requestSource.raw.raw, 'base64').toString()).toContain('\r\nHost: api.shoplab.test\r\n');
    // Nothing that sends was called.
    expect(seen.some((x) => /startReplayTask|sendReplay/.test(x.query))).toBe(false);
    await send('delete', '/api/caido/token').expect(200);
  });

  it('puts the real session back from Caido\'s original, keeps your edit, and records counts only', async () => {
    await send('put', '/api/caido/token').send({ token: TOKEN }).expect(200);
    // Caido's own copy is under test here and below: no values kept by ScopeLace.
    await send('put', '/api/programs/shoplab-local/session-values').send({ enabled: false }).expect(200);
    const xs = (await get('/api/programs/shoplab-local/exchanges?take=50').expect(200)).body as { id: string; path: string }[];
    const src = xs.find((x) => x.path === '/api/orders/1001')!;
    const one = (await get(`/api/programs/shoplab-local/exchanges/${src.id}`).expect(200)).body as { entry: { _caidoId?: string; request: { headers: { name: string; value: string }[] } } };
    expect(one.entry._caidoId).toBe('1');
    const auth = one.entry.request.headers.find((h) => h.name.toLowerCase() === 'authorization')!.value;
    expect(auth).toMatch(/\[REDACTED:/);
    // What the request editor holds: masked, with the order ID changed by the researcher.
    const edited = `GET /api/orders/1002 HTTP/1.1\nHost: api.shoplab.test\nAuthorization: ${auth}\n\n`;
    replays.length = 0;
    const r = (await send('post', '/api/programs/shoplab-local/open-in').send({ tool: 'caido', raw: edited, url: 'https://api.shoplab.test/api/orders/1002', exchangeId: src.id }).expect(201)).body;
    expect(r).toMatchObject({ restored: 1, stillMasked: 0 });
    const sent = Buffer.from((replays[0] as { input: { requestSource: { raw: { raw: string } } } }).input.requestSource.raw.raw, 'base64').toString();
    expect(sent).toContain('GET /api/orders/1002 HTTP/1.1');
    expect(sent).toContain('Authorization: Bearer FAKE-CAIDO-TOKEN-EXAMPLE');
    expect(sent).not.toContain('[REDACTED:');
    // The audit log has counts, never the value.
    const audit = JSON.stringify((await get('/api/audit?take=20').expect(200)).body);
    expect(audit).toContain('"restored":1');
    expect(audit).not.toContain('FAKE-CAIDO-TOKEN-EXAMPLE');
    // Without the request it came from, nothing is filled.
    replays.length = 0;
    const plain = (await send('post', '/api/programs/shoplab-local/open-in').send({ tool: 'caido', raw: edited, url: 'https://api.shoplab.test/api/orders/1002' }).expect(201)).body;
    expect(plain).toMatchObject({ restored: 0, stillMasked: 1 });
    expect(Buffer.from((replays[0] as { input: { requestSource: { raw: { raw: string } } } }).input.requestSource.raw.raw, 'base64').toString()).toContain('[REDACTED:');
    await send('delete', '/api/caido/token').expect(200);
  });
  it('test accounts: fill what stays masked, open "as" another account, never show the value', async () => {
    await send('put', '/api/caido/token').send({ token: TOKEN }).expect(200);
    const P = '/api/programs/shoplab-local';
    await send('put', `${P}/test-accounts`).send({ name: 'alice', session: 'GET / HTTP/1.1\nHost: api.shoplab.test\nAuthorization: Bearer ALICE-SECRET-EXAMPLE\nUser-Agent: x\n\n' }).expect(200);
    await send('put', `${P}/test-accounts`).send({ name: 'bob', session: 'Authorization: Bearer BOB-SECRET-EXAMPLE' }).expect(200);
    await send('put', `${P}/test-accounts`).send({ name: 'eve', session: 'nothing here' }).expect(400);
    const list = (await get(`${P}/test-accounts`).expect(200)).body as { id: string; name: string; isDefault: boolean; headers: { name: string; shape: string }[] }[];
    expect(list.map((a) => [a.name, a.isDefault])).toEqual([['alice', true], ['bob', false]]);
    expect(JSON.stringify(list)).not.toContain('SECRET');
    expect(list[0]!.headers).toEqual([{ name: 'Authorization', shape: 'Bearer token, 20 chars' }]);
    const masked = 'GET /api/orders/1002 HTTP/1.1\nHost: api.shoplab.test\nAuthorization: Bearer [REDACTED:token:0a1b2c3d]\n\n';
    const url = 'https://api.shoplab.test/api/orders/1002';
    replays.length = 0;
    const r = (await send('post', `${P}/open-in`).send({ tool: 'caido', raw: masked, url }).expect(201)).body;
    expect(r).toMatchObject({ stillMasked: 0, restored: 1, account: 'alice' });
    const sent = () => Buffer.from((replays.at(-1) as { input: { requestSource: { raw: { raw: string } } } }).input.requestSource.raw.raw, 'base64').toString();
    expect(sent()).toContain('Authorization: Bearer ALICE-SECRET-EXAMPLE\r\n');
    // As bob: bob's session replaces alice's.
    const bob = list.find((a) => a.name === 'bob')!;
    await send('post', `${P}/open-in`).send({ tool: 'caido', raw: masked, url, account: bob.id }).expect(201);
    expect(sent()).toContain('Authorization: Bearer BOB-SECRET-EXAMPLE\r\n');
    // "none" keeps the mask; "copy" hands the filled request back for the clipboard (ZAP).
    expect((await send('post', `${P}/open-in`).send({ tool: 'caido', raw: masked, url, account: 'none' }).expect(201)).body).toMatchObject({ stillMasked: 1 });
    const copy = (await send('post', `${P}/open-in`).send({ tool: 'copy', raw: masked, url }).expect(201)).body as { raw: string };
    expect(copy.raw).toContain('ALICE-SECRET-EXAMPLE');
    // Never in the audit log, the database or an export.
    expect(JSON.stringify((await get('/api/audit?take=50').expect(200)).body)).not.toContain('SECRET-EXAMPLE');
    for (const a of list) await send('delete', `${P}/test-accounts/${a.id}`).expect(200);
    expect((await get(`${P}/test-accounts`).expect(200)).body).toEqual([]);
    await send('delete', '/api/caido/token').expect(200);
  });
  it('discovery: a program with no scope lists the hosts Caido sees, then pulls earlier traffic for hosts added', async () => {
    await send('put', '/api/caido/token').send({ token: TOKEN }).expect(200);
    const D = '/api/programs/disco';
    const base = { schemaVersion: 1, id: 'disco', name: 'Discovery test', authorization: { source: 'Own lab', confirmedBy: 'me', confirmedAt: '2026-11-01', allowsActiveTesting: false }, killSwitch: false };
    // Without discovery, a program needs an include rule.
    await send('post', '/api/programs').send({ ...base, rules: [] }).expect(400);
    await send('post', '/api/programs').send({ ...base, rules: [], discovery: true }).expect(201);
    const first = (await send('post', `${D}/caido/sync`).expect(201)).body;
    expect(first.summary.kept).toBe(0);
    expect((await get(`${D}/exchanges`).expect(200)).body).toEqual([]);
    const seenHosts = (await get(`${D}/scope-suggestions`).expect(200)).body as { host: string; domain: string; thirdParty: boolean }[];
    expect(seenHosts.find((h) => h.host === 'api.shoplab.test')).toMatchObject({ domain: 'shoplab.test', thirdParty: false });
    // Add the host: from now on its traffic is kept, and Caido's history is read again for what was browsed before.
    await send('put', `${D}/scope`).send({ ...base, discovery: true, rules: [{ kind: 'include', host: 'api.shoplab.test', schemes: ['https', 'http'] }] }).expect(200);
    const again = (await send('post', `${D}/caido/rewind`).expect(201)).body;
    expect(again.fetched).toBe(3);
    expect(again.summary.kept).toBe(2);
    expect(((await get(`${D}/exchanges`).expect(200)).body as unknown[]).length).toBe(2);
    expect(((await get(`${D}/scope-suggestions`).expect(200)).body as { host: string }[]).some((h) => h.host === 'api.shoplab.test')).toBe(false);
    // Rewinding twice keeps nothing twice.
    expect((await send('post', `${D}/caido/rewind`).expect(201)).body.summary.kept).toBe(0);
    await send('delete', '/api/caido/token').expect(200);
  });
});

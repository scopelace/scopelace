import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decryptBackup, encryptBackup } from '../src/backup/backup.service';
import { createApp } from '../src/app.factory';
import { PrismaService } from '../src/prisma/prisma.service';
import { loadConfig, type AppConfig } from '../src/config';
import { migrate, signIn } from './helpers';

/* Identities and the authorization matrix, graph insight, findings details, attachments and backups. */

const root = resolve(__dirname, '..', '..', '..');
const scope = JSON.parse(readFileSync(join(root, 'examples/scopes/shoplab.scope.json'), 'utf8')) as Record<string, unknown>;
const har = join(root, 'examples/synthetic-traffic/shoplab-basic.har');
const P = '/api/programs/shoplab-local';
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');

let dir: string;
let config: AppConfig;
let app: INestApplication;
let cookie = '';
const host = () => `127.0.0.1:${config.port}`;
const get = (p: string) => request(app.getHttpServer()).get(p).set('Host', host()).set('Cookie', cookie);
const send = (m: 'post' | 'put' | 'patch' | 'delete', p: string) => request(app.getHttpServer())[m](p).set('Host', host()).set('X-ScopeLace-Client', '1').set('Cookie', cookie);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scopelace-insight-test-'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SCOPELACE_DATA_DIR: dir,
    DATABASE_URL: `file:${join(dir, 'insight.db')}`,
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
  await send('post', '/api/programs').send(scope).expect(201);
  await send('post', `${P}/imports`).attach('file', har, 'shoplab-basic.har').expect(201);
});

afterAll(async () => {
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
});

let findingId = '';

describe('identities and the authorization matrix', () => {
  it('lists masked credentials and lets the user name their owner', async () => {
    const creds = (await get(`${P}/credentials`).expect(200)).body as { fingerprint: string; requests: number; identityId: string | null }[];
    expect(creds.length).toBeGreaterThan(0);
    expect(creds.every((c) => /^[0-9a-f]{8}$/.test(c.fingerprint) && c.identityId === null)).toBe(true);
    const a = (await send('post', `${P}/identities`).send({ label: 'User A', fingerprints: [creds[0]!.fingerprint] }).expect(201)).body;
    await send('post', `${P}/identities`).send({ label: 'User A' }).expect(409);
    await send('post', `${P}/identities`).send({ label: 'anonymous' }).expect(400);
    await send('post', `${P}/identities`).send({ label: 'Bad', fingerprints: ['not-a-fp'] }).expect(400);
    // Moving a fingerprint to another identity takes it away from the first.
    const b = (await send('post', `${P}/identities`).send({ label: 'User B', fingerprints: [creds[0]!.fingerprint] }).expect(201)).body;
    const list = (await get(`${P}/identities`).expect(200)).body as { id: string; fingerprints: string[] }[];
    expect(list.find((i) => i.id === a.id)!.fingerprints).toEqual([]);
    expect(list.find((i) => i.id === b.id)!.fingerprints).toEqual([creds[0]!.fingerprint]);
    await send('patch', `${P}/identities/${a.id}`).send({ fingerprints: [creds[0]!.fingerprint] }).expect(200);

    const m = (await get(`${P}/auth-matrix`).expect(200)).body as { identities: { id: string; label: string }[]; columns: string[]; rows: { endpoint: { id: string }; cells: Record<string, { count: number }> }[] };
    expect(m.columns).toEqual([a.id, b.id, 'anonymous', 'unlabelled']);
    expect(m.rows.some((r) => r.cells[a.id]?.count)).toBe(true);
    expect(m.rows.some((r) => r.cells.anonymous?.count)).toBe(true);
    await send('delete', `${P}/identities/${b.id}`).expect(200);
  });
});

describe('graph insight', () => {
  it('scores endpoints, keeps a review status and builds the test-next queue', async () => {
    const eps = (await get(`${P}/insight/endpoints`).expect(200)).body as { id: string; pathTemplate: string; score: number; reasons: string[]; review: string; roles: unknown[] }[];
    expect(eps.length).toBeGreaterThan(0);
    const top = [...eps].sort((x, y) => y.score - x.score)[0]!;
    expect(top.reasons.length).toBeGreaterThan(0);
    expect(eps.every((e) => e.review === 'untested')).toBe(true);
    await send('put', `${P}/endpoints/${top.id}/review`).send({ status: 'bogus' }).expect(400);
    await send('put', `${P}/endpoints/${top.id}/review`).send({ status: 'tested', note: 'checked as two users' }).expect(200);
    const q = (await get(`${P}/test-next`).expect(200)).body as { queue: { id: string }[]; done: { id: string }[]; progress: { tested: number; total: number } };
    expect(q.done.map((d) => d.id)).toEqual([top.id]);
    expect(q.queue.some((d) => d.id === top.id)).toBe(false);
    expect(q.progress).toEqual({ tested: 1, total: eps.length });
  });

  it('marks many endpoints at once, leaving tested ones alone when asked', async () => {
    const eps = (await get(`${P}/insight/endpoints`).expect(200)).body as { id: string; review: string }[];
    const ids = eps.map((e) => e.id);
    await send('put', `${P}/endpoints/review`).send({ endpointIds: [], status: 'skip' }).expect(400);
    await send('put', `${P}/endpoints/review`).send({ endpointIds: ids, status: 'nope' }).expect(400);
    const tested = eps.filter((e) => e.review === 'tested').length;
    expect(tested).toBeGreaterThan(0);
    const r = (await send('put', `${P}/endpoints/review`).send({ endpointIds: [...ids, 'not-an-endpoint'], status: 'skip', onlyUntested: true }).expect(200)).body;
    expect(r).toEqual({ changed: ids.length - tested, unchanged: tested, notFound: 1 });
    const after = (await get(`${P}/insight/endpoints`).expect(200)).body as { review: string }[];
    expect(after.filter((e) => e.review === 'tested')).toHaveLength(tested);
    expect(after.filter((e) => e.review === 'skip')).toHaveLength(ids.length - tested);
    // Back to untested for the tests that follow, except the one tested above.
    await send('put', `${P}/endpoints/review`).send({ endpointIds: eps.filter((e) => e.review !== 'tested').map((e) => e.id), status: 'untested' }).expect(200);
  });

  it('shows the masked exchanges behind a link', async () => {
    const rel = (await get(`${P}/graph/relations`).expect(200)).body as { edges: { source: string; target: string; evidence: string[] }[] };
    expect(rel.edges.length).toBeGreaterThan(0);
    const e = rel.edges[0]!;
    const res = (await get(`${P}/graph/link?source=${e.source}&target=${e.target}&evidence=${e.evidence.join(',')}`).expect(200)).body;
    expect(res.source.exchanges.length + res.target.exchanges.length).toBeGreaterThan(0);
    expect(res.source.exchanges[0] ?? res.target.exchanges[0]).toMatchObject({ where: expect.any(Array), evidence: expect.any(String) });
    expect(JSON.stringify(res)).not.toMatch(/eyJhbGciOi|FAKE-SESSION-EXAMPLE/);
    await get(`${P}/graph/link?source=${e.source}`).expect(400);
  });

  it('searches the whole program', async () => {
    const s = (await get(`${P}/search?q=orders`).expect(200)).body;
    expect(s.endpoints.length).toBeGreaterThan(0);
    expect((await get(`${P}/search?q=x`).expect(200)).body.endpoints).toEqual([]);
  });
});

describe('findings: CVSS, classes, variants, attachments', () => {
  it('scores a CVSS vector on the server and keeps the CWE', async () => {
    const eps = (await get(`${P}/endpoints`).expect(200)).body as { id: string; pathTemplate: string }[];
    const ep = eps.find((e) => e.pathTemplate.includes('{id}')) ?? eps[0]!;
    findingId = (await send('post', `${P}/hypotheses`).send({ endpointId: ep.id, title: 'IDOR on order details', rationale: 'User B can read orders of User A', verify: ['Replay as User B'] }).expect(201)).body.id;
    await send('patch', `${P}/hypotheses/${findingId}/details`).send({ cvss: 'CVSS:3.1/AV:N/AC:L' }).expect(400);
    await send('patch', `${P}/hypotheses/${findingId}/details`).send({ cwe: 'XSS' }).expect(400);
    const d = (await send('patch', `${P}/hypotheses/${findingId}/details`).send({ cvss: 'CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N', cwe: 'cwe-639' }).expect(200)).body;
    expect(d).toMatchObject({ cvssScore: 6.5, cwe: 'CWE-639' });
    const c = (await get(`${P}/finding-classes`).expect(200)).body;
    expect(c.byId[findingId]).toBe('access-control');
    const v = (await get(`${P}/hypotheses/${findingId}/variants`).expect(200)).body;
    expect(v.class).toBe('access-control');
    expect(Array.isArray(v.variants)).toBe(true);
  });

  it('accepts images by their bytes, serves them sandboxed, refuses other files', async () => {
    await send('post', `${P}/hypotheses/${findingId}/attachments`).attach('file', Buffer.from('MZ\0\0binary'), 'tool.exe').expect(400);
    const a = (await send('post', `${P}/hypotheses/${findingId}/attachments`).attach('file', PNG, { filename: 'proof<1>.png', contentType: 'text/html' }).expect(201)).body;
    expect(a).toMatchObject({ mime: 'image/png', name: 'proof_1_.png', bytes: PNG.length });
    const res = await get(`${P}/attachments/${a.id}`).expect(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toContain('sandbox');
    await send('post', `/api/hypotheses/${findingId}/decision`).send({ status: 'confirmed', notes: 'Reproduced as User B with order 1001', severity: 'high' }).expect(201);
    const report = (await get(`${P}/report`).expect(200)).body;
    expect(report.findings[0]).toMatchObject({ cvssScore: 6.5, cwe: 'CWE-639', attachments: [{ name: 'proof_1_.png' }] });
    expect(report.markdown).toContain('CVSS 6.5');
  });
});

describe('encrypted backup, restore and delete', () => {
  it('shows what a backup would carry before anything leaves, and flags a secret that got through', async () => {
    const before = (await get(`${P}/backup/preview`).expect(200)).body as { counts: Record<string, number>; attachments: { name: string; mime: string }[]; residual: unknown[] };
    expect(before.counts.exchange).toBeGreaterThan(0);
    expect(before.attachments.some((a) => a.mime === 'image/png')).toBe(true);
    expect(before.residual).toEqual([]);
    // A secret written straight into the database (as an old install might hold) is found, by table and field only.
    const note = await app.get(PrismaService).journalEntry.create({ data: { programId: 'shoplab-local', text: 'token AKIAFAKEEXAMPLE12345 from the staging box' } });
    const after = (await get(`${P}/backup/preview`).expect(200)).body as { residual: { table: string; field: string; kinds: string[] }[] };
    expect(after.residual).toEqual([{ table: 'journalEntry', field: 'text', kinds: ['aws-key'] }]);
    expect(JSON.stringify(after)).not.toContain('AKIAFAKEEXAMPLE12345');
    await app.get(PrismaService).journalEntry.delete({ where: { id: note.id } });
  });

  it('round-trips a program under a new id', async () => {
    await send('post', `/api/programs/shoplab-local/backup`).send({ passphrase: 'short' }).expect(400);
    const res = await send('post', `/api/programs/shoplab-local/backup`).send({ passphrase: 'correct horse battery' }).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(201);
    const file = res.body as Buffer;
    expect(file.subarray(0, 5).toString()).toBe('SLBK1');
    expect(file.toString('latin1')).not.toContain('shoplab');
    await send('post', '/api/programs/restore').attach('file', file, 'b.slbackup').field('passphrase', 'wrong passphrase!!').expect(400);
    await send('post', '/api/programs/restore').attach('file', file, 'b.slbackup').field('passphrase', 'correct horse battery').expect(409);
    const r = (await send('post', '/api/programs/restore').attach('file', file, 'b.slbackup').field('passphrase', 'correct horse battery').field('newId', 'shoplab-copy').expect(201)).body;
    expect(r.id).toBe('shoplab-copy');
    const [a, b] = await Promise.all([get(`${P}/stats`).expect(200), get('/api/programs/shoplab-copy/stats').expect(200)]);
    expect(b.body.exchanges).toBe(a.body.exchanges);
    expect(b.body.endpoints).toBe(a.body.endpoints);
    const copyFinding = ((await get('/api/programs/shoplab-copy/hypotheses').expect(200)).body as { id: string; cvssScore: number }[])[0]!;
    expect(copyFinding.cvssScore).toBe(6.5);
    const att = (await get(`/api/programs/shoplab-copy/hypotheses/${copyFinding.id}/attachments`).expect(200)).body as { id: string }[];
    const img = await get(`/api/programs/shoplab-copy/attachments/${att[0]!.id}`).expect(200);
    expect(Buffer.compare(img.body as Buffer, PNG)).toBe(0);
    expect(((await get('/api/programs/shoplab-copy/identities').expect(200)).body as unknown[]).length).toBe(1);
  });

  it('refuses a file that is not a ScopeLace backup', async () => {
    const res = await send('post', `/api/programs/shoplab-local/backup`).send({ passphrase: 'correct horse battery' }).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(201);
    expect(res.headers['content-disposition']).toMatch(/\.slbackup"/);
    const doc = (await decryptBackup(res.body as Buffer, 'correct horse battery')) as { format: string };
    expect(doc.format).toBe('scopelace-backup');
    const other = await encryptBackup({ ...doc, format: 'something-else' }, 'correct horse battery');
    await send('post', '/api/programs/restore').attach('file', other, 'x.slbackup').field('passphrase', 'correct horse battery').field('newId', 'shoplab-nope').expect(400);
  });

  it('merges a teammate\'s file: adds what is new with their handle, never duplicates', async () => {
    const download = (body: Record<string, unknown>) => send('post', `/api/programs/shoplab-local/backup`).send(body).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    await download({ passphrase: 'correct horse battery', author: 'bad<handle>' }).expect(400);
    const res = await download({ passphrase: 'correct horse battery', author: 'alice' }).expect(201);
    expect(res.headers['content-disposition']).toContain('shoplab-local-alice-');
    const file = res.body as Buffer;
    // Into the same program: everything is already there.
    const same = (await send('post', `${P}/merge`).attach('file', file, 'a.slbackup').field('passphrase', 'correct horse battery').expect(201)).body as { counts: Record<string, { added: number; kept: number }> };
    expect(same.counts.exchange!.added).toBe(0);
    expect(same.counts.hypothesis!.added).toBe(0);
    // Into another program for the same target: refused unless confirmed, then added with alice as author.
    await send('post', '/api/programs/shoplab-copy/merge').attach('file', file, 'a.slbackup').field('passphrase', 'correct horse battery').expect(400);
    const before = (await get('/api/programs/shoplab-copy/stats').expect(200)).body as { exchanges: number };
    const merged = (await send('post', '/api/programs/shoplab-copy/merge').attach('file', file, 'a.slbackup').field('passphrase', 'correct horse battery').field('anyProgram', 'true').expect(201)).body as { author: string; counts: Record<string, { added: number; kept: number }> };
    expect(merged.author).toBe('alice');
    expect(merged.counts.exchange!.kept).toBe(before.exchanges);
    const again = (await send('post', '/api/programs/shoplab-copy/merge').attach('file', file, 'a.slbackup').field('passphrase', 'correct horse battery').field('anyProgram', 'true').expect(201)).body as { counts: Record<string, { added: number; kept: number }> };
    expect(Object.values(again.counts).reduce((a, c) => a + c.added, 0)).toBe(0);
    const people = (await get('/api/programs/shoplab-copy/contributors').expect(200)).body as { people: { handle: string | null }[]; merges: unknown[] };
    expect(people.merges.length).toBe(2);
    // Into an empty program for the same target: everything is new and marked as alice's.
    const sc = ((await get(P).expect(200)).body as { scope: Record<string, unknown> }).scope;
    await send('post', '/api/programs').send({ ...sc, id: 'shoplab-team', name: 'ShopLab team' }).expect(201);
    const fresh = (await send('post', '/api/programs/shoplab-team/merge').attach('file', file, 'a.slbackup').field('passphrase', 'correct horse battery').field('anyProgram', 'true').expect(201)).body as { counts: Record<string, { added: number }> };
    expect(fresh.counts.hypothesis!.added).toBeGreaterThan(0);
    const hyps = (await get('/api/programs/shoplab-team/hypotheses').expect(200)).body as { author: string | null }[];
    expect(hyps.every((h) => h.author === 'alice')).toBe(true);
    const team = (await get('/api/programs/shoplab-team/contributors').expect(200)).body as { people: { handle: string | null; findings: number }[] };
    expect(team.people.find((p) => p.handle === 'alice')!.findings).toBe(hyps.length);
    await send('delete', '/api/programs/shoplab-team').send({ confirm: 'shoplab-team' }).expect(200);
  });

  it('deletes a program only when its id is typed', async () => {
    await send('delete', '/api/programs/shoplab-copy').send({ confirm: 'nope' }).expect(400);
    await send('delete', '/api/programs/shoplab-copy').send({ confirm: 'shoplab-copy' }).expect(200);
    await get('/api/programs/shoplab-copy').expect(404);
  });
});

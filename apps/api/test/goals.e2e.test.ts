import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.factory';
import { loadConfig, type AppConfig } from '../src/config';
import { migrate, signIn } from './helpers';

/* The goal map: goals you write, the endpoints and findings you link to them, kept through backups. */

const P = '/api/programs/teamboard-demo';
let dir: string;
let config: AppConfig;
let app: INestApplication;
let cookie = '';
const host = () => `127.0.0.1:${config.port}`;
const get = (p: string) => request(app.getHttpServer()).get(p).set('Host', host()).set('Cookie', cookie);
const send = (m: 'post' | 'patch' | 'delete', p: string) => request(app.getHttpServer())[m](p).set('Host', host()).set('X-ScopeLace-Client', '1').set('Cookie', cookie);

interface Goal { id: string; title: string; status: string; endpoints: { linkId: string; id: string; review: string }[]; findings: { linkId: string; id: string; status: string }[]; progress: Record<string, number> }

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scopelace-goals-test-'));
  const env: NodeJS.ProcessEnv = {
    ...process.env, SCOPELACE_DATA_DIR: dir, DATABASE_URL: `file:${join(dir, 'goals.db')}`,
    SCOPELACE_AI_WORKER: '0', SCOPELACE_AUTO_ANALYSIS: '0', SCOPELACE_CAIDO_WATCH_MS: '3600000', SCOPELACE_INBOX_DIR: join(dir, 'inbox'), SCOPELACE_INBOX_POLL_MS: '3600000', PRISMA_HIDE_UPDATE_MESSAGE: '1',
  };
  migrate(env);
  config = loadConfig(env);
  app = await createApp(config, false);
  await app.init();
  cookie = await signIn(app, host());
  await send('post', '/api/labs/teamboard/load').expect(201);
  await send('post', '/api/labs/walletlab/load').expect(201);
});

afterAll(async () => {
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('goal map', () => {
  let goalId = '';
  let endpointId = '';
  let findingId = '';

  it('keeps goals you write, with checks on what you send', async () => {
    await send('post', `${P}/goals`).send({ title: 'x' }).expect(400);
    const g = (await send('post', `${P}/goals`).send({ title: "Read another workspace's tasks", why: 'Workspaces are the tenant boundary.' }).expect(201)).body as { id: string };
    goalId = g.id;
    await send('patch', `${P}/goals/${goalId}`).send({ status: 'won' }).expect(400);
    await send('patch', `${P}/goals/nope`).send({ status: 'met' }).expect(404);
  });

  it("links this program's endpoints and findings only, once each", async () => {
    const eps = (await get(`${P}/endpoints`).expect(200)).body as { id: string; pathTemplate: string }[];
    endpointId = eps.find((e) => e.pathTemplate.includes('/tasks'))!.id;
    findingId = ((await send('post', `${P}/hypotheses`).send({ endpointId, title: 'Bob reads a task of ws-102', rationale: 'Seen in two requests.', verify: ['Repeat as bob'] }).expect(201)).body as { id: string }).id;
    await send('post', `${P}/goals/${goalId}/links`).send({ endpointId }).expect(201);
    await send('post', `${P}/goals/${goalId}/links`).send({ endpointId }).expect(201); // the same link again is not duplicated
    await send('post', `${P}/goals/${goalId}/links`).send({ hypothesisId: findingId }).expect(201);
    await send('post', `${P}/goals/${goalId}/links`).send({ endpointId, hypothesisId: findingId }).expect(400);
    await send('post', `${P}/goals/${goalId}/links`).send({}).expect(400);
    // Another program's endpoint cannot be linked here.
    const other = ((await get('/api/programs/walletlab-demo/endpoints').expect(200)).body as { id: string }[])[0]!.id;
    await send('post', `${P}/goals/${goalId}/links`).send({ endpointId: other }).expect(404);

    const [g] = (await get(`${P}/goals`).expect(200)).body as Goal[];
    expect(g!.endpoints).toHaveLength(1);
    expect(g!.findings).toMatchObject([{ id: findingId, status: 'unverified' }]);
    expect(g!.progress).toMatchObject({ endpoints: 1, tested: 0, findings: 1, confirmed: 0, ruledOut: 0 });
  });

  it('survives an encrypted backup and restore, pointing at the restored rows', async () => {
    const res = await send('post', `${P}/backup`).send({ passphrase: 'correct horse battery' }).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(201);
    await send('post', '/api/programs/restore').attach('file', res.body as Buffer, 'b.slbackup').field('passphrase', 'correct horse battery').field('newId', 'teamboard-copy').expect(201);
    const [g] = (await get('/api/programs/teamboard-copy/goals').expect(200)).body as Goal[];
    expect(g!.title).toBe("Read another workspace's tasks");
    expect(g!.endpoints).toHaveLength(1);
    expect(g!.endpoints[0]!.id).not.toBe(endpointId);
    expect(g!.findings[0]!.id).not.toBe(findingId);
    // Merged back into the original: the same goal, nothing doubled.
    const merged = (await send('post', `${P}/merge`).attach('file', res.body as Buffer, 'b.slbackup').field('passphrase', 'correct horse battery').expect(201)).body as { counts: Record<string, { added: number; kept: number }> };
    expect(merged.counts['goal']).toEqual({ added: 0, kept: 1 });
    expect((await get(`${P}/goals`).expect(200)).body as Goal[]).toHaveLength(1);
  });

  it('ticks the first steps from the data, per who is testing', async () => {
    type Steps = { focus: string; steps: { id: string; done: boolean }[] };
    const sec = (await get(`${P}/coverage/first-steps`).expect(200)).body as Steps;
    expect(sec.focus).toBe('security');
    expect(sec.steps.map((s) => s.id)).toEqual(['traffic', 'users', 'rules', 'ai', 'goal', 'tested', 'finding']);
    const done = Object.fromEntries(sec.steps.map((s) => [s.id, s.done]));
    expect(done).toMatchObject({ traffic: true, users: true, goal: true, finding: false });
    await request(app.getHttpServer()).put(`${P}/focus`).set('Host', host()).set('X-ScopeLace-Client', '1').set('Cookie', cookie).send({ focus: 'qa' }).expect(200);
    const qa = (await get(`${P}/coverage/first-steps`).expect(200)).body as Steps;
    expect(qa.steps.map((s) => s.id)).toEqual(['traffic', 'case', 'result', 'defect', 'retest', 'run', 'report']);
    await request(app.getHttpServer()).put(`${P}/focus`).set('Host', host()).set('X-ScopeLace-Client', '1').set('Cookie', cookie).send({ focus: 'security' }).expect(200);
  });

  it('shows goals in the report, worded for who is testing, and exports test cases as CSV', async () => {
    const put = (focus: string) => request(app.getHttpServer()).put(`${P}/focus`).set('Host', host()).set('X-ScopeLace-Client', '1').set('Cookie', cookie).send({ focus }).expect(200);
    let md = ((await get(`${P}/report`).expect(200)).body as { markdown: string }).markdown;
    expect(md).toMatch(/^# Security assessment: /);
    expect(md).toContain('## Goals');
    expect(md).toContain("Read another workspace's tasks");
    expect(md).toMatch(/- Endpoints tested: \d+ of \d+/);
    await put('qa');
    md = ((await get(`${P}/report`).expect(200)).body as { markdown: string }).markdown;
    expect(md).toMatch(/^# QA test report: /);
    expect(md).toContain('## Defects');

    // QA: a result per endpoint (tested with no defect = passed) and JUnit XML for CI.
    const review = (status: string) => request(app.getHttpServer()).put(`${P}/endpoints/${endpointId}/review`).set('Host', host()).set('X-ScopeLace-Client', '1').set('Cookie', cookie).send({ status }).expect(200);
    await review('tested');
    const qa = (await get(`${P}/report`).expect(200)).body as { focus: string; testResults: { endpoint: string; result: string }[]; findings: { retest: unknown }[]; markdown: string };
    expect(qa.focus).toBe('qa');
    expect(qa.testResults.filter((t) => t.result === 'passed')).toHaveLength(1);
    expect(qa.testResults.some((t) => t.result === 'not-run')).toBe(true);
    expect(qa.markdown).toMatch(/## Test results\n\n1 passed, 0 failed, 0 in progress, 0 skipped, \d+ not run\./);
    const junit = await get(`${P}/report/junit.xml`).expect(200);
    expect(junit.headers['content-type']).toMatch(/application\/xml/);
    expect(junit.text).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>\n<testsuites name="[^"]+" tests="\d+" failures="0" errors="0" skipped="\d+">/);
    expect(junit.text).toContain('<skipped message="not run"/>');
    expect((junit.text.match(/<testcase /g) ?? []).length).toBe(qa.testResults.length);
    await review('untested');
    await put('security');

    // A goal named like a spreadsheet formula must not run as one.
    const evil = ((await send('post', `${P}/goals`).send({ title: '=cmd|calc' }).expect(201)).body as { id: string }).id;
    const others = ((await get(`${P}/endpoints`).expect(200)).body as { id: string; pathTemplate: string }[]).filter((e) => e.id !== endpointId);
    const lone = others[0]!;
    await send('post', `${P}/goals/${evil}/links`).send({ endpointId: lone.id }).expect(201);
    const res = await get(`${P}/report/test-cases.csv`).expect(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    const csv = res.text.replace(/^\uFEFF/, '');
    const [head, ...rows] = csv.trim().split('\r\n');
    expect(head).toBe('"Summary","Method","Host","Path","Test status","Tester","Statuses seen","Requests","Goals","Confirmed findings","Open ideas","Note"');
    const row = rows.find((r) => r.includes("Read another workspace's tasks"))!;
    expect(row).toContain('"Not tested"');
    // The cell that starts with "=" is escaped; a cell that only contains it is safe as it is.
    expect(rows.find((r) => r.includes('=cmd|calc') && !r.includes('Read another'))).toContain('"\'=cmd|calc"');
    await send('delete', `${P}/goals/${evil}`).expect(200);

    // The one-page status: goals and progress, escaped, no scripts and no traffic.
    const st = await get(`${P}/report/status.html`).expect(200);
    expect(st.headers['content-security-policy']).toContain("default-src 'none'");
    expect(st.text).toContain('Read another workspace&#39;s tasks');
    expect(st.text).not.toMatch(/<script/i);
    // Header values from captured traffic never appear ("Authorization" alone is a checklist phase).
    expect(st.text).not.toMatch(/Authorization: Bearer|Cookie:|tb_session=|REDACTED:/i);
  });

  it('says in plain sentences what the traffic shows, each with where to look', async () => {
    const notes = (await get(`${P}/stats/insights`).expect(200)).body as { id: string; tone: string; text: string; to?: string }[];
    const ids = notes.map((n) => n.id);
    expect(ids).toContain('writes');
    expect(ids).toContain('users-differ');
    expect(notes.find((n) => n.id === 'users-differ')).toMatchObject({ tone: 'warn', to: 'access' });
    expect(notes.find((n) => n.id === 'writes')!.text).toMatch(/\d+% of requests change data/);
    // Nothing for an empty program.
    await request(app.getHttpServer()).post('/api/programs').set('Host', host()).set('X-ScopeLace-Client', '1').set('Cookie', cookie).send({ schemaVersion: 1, id: 'empty-one', name: 'Empty', authorization: { source: 'test', confirmedBy: 'me', confirmedAt: '2026-11-24', allowsActiveTesting: false }, rules: [{ kind: 'include', host: 'empty.test' }] }).expect(201);
    expect((await get('/api/programs/empty-one/stats/insights').expect(200)).body).toEqual([]);
  });

  it('marks, unlinks and deletes', async () => {
    await send('patch', `${P}/goals/${goalId}`).send({ status: 'met' }).expect(200);
    const [g] = (await get(`${P}/goals`).expect(200)).body as Goal[];
    expect(g!.status).toBe('met');
    await send('delete', `${P}/goals/${goalId}/links/${g!.endpoints[0]!.linkId}`).expect(200);
    expect(((await get(`${P}/goals`).expect(200)).body as Goal[])[0]!.endpoints).toHaveLength(0);
    await send('delete', `${P}/goals/${goalId}`).expect(200);
    expect((await get(`${P}/goals`).expect(200)).body).toEqual([]);
    const audit = ((await get('/api/audit?take=30').expect(200)).body as { action: string }[]).map((a) => a.action);
    expect(audit).toEqual(expect.arrayContaining(['goal.created', 'goal.linked', 'goal.unlinked', 'goal.deleted']));
  });
});

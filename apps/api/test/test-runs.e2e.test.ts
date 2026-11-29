import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.factory';
import { loadConfig, type AppConfig } from '../src/config';
import { migrate, signIn } from './helpers';

/* Defects with expected and actual results, and test runs saved per build and compared. */

const P = '/api/programs/teamboard-demo';
let dir: string;
let config: AppConfig;
let app: INestApplication;
let cookie = '';
const host = () => `127.0.0.1:${config.port}`;
const get = (p: string) => request(app.getHttpServer()).get(p).set('Host', host()).set('Cookie', cookie);
const send = (m: 'post' | 'patch' | 'put' | 'delete', p: string) => request(app.getHttpServer())[m](p).set('Host', host()).set('X-ScopeLace-Client', '1').set('Cookie', cookie);
const binary = (r: request.Response, cb: (e: Error | null, b: Buffer) => void) => {
  const chunks: Buffer[] = [];
  const s = r as unknown as NodeJS.ReadableStream;
  s.on('data', (c: Buffer) => chunks.push(c));
  s.on('end', () => cb(null, Buffer.concat(chunks)));
};

interface Run { id: string; name: string; total: number; counts: Record<string, number>; reset?: number }
interface Diff { a: { name: string }; b: { name: string }; counts: Record<string, number>; rows: { key: string; endpointId: string | null; before: string; after: string; change: string; newDefects: string[]; goneDefects: string[] }[] }

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scopelace-runs-test-'));
  const env: NodeJS.ProcessEnv = {
    ...process.env, SCOPELACE_DATA_DIR: dir, DATABASE_URL: `file:${join(dir, 'runs.db')}`,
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

describe('defects and test runs', () => {
  let a = '';
  let b = '';
  let passId = '';
  let failId = '';
  let findingId = '';

  it('keeps expected and actual on a defect and puts them in the report, CSV and JUnit', async () => {
    const eps = (await get(`${P}/endpoints`).expect(200)).body as { id: string; method: string; pathTemplate: string }[];
    failId = eps.find((e) => e.pathTemplate.includes('/tasks'))!.id;
    passId = eps.find((e) => e.id !== failId)!.id;
    findingId = ((await send('post', `${P}/hypotheses`).send({ endpointId: failId, title: 'Bob reads a task of ws-102', rationale: 'Seen in two requests.', verify: ['Sign in as bob', 'Open a ws-102 task'] }).expect(201)).body as { id: string }).id;
    await send('patch', `${P}/hypotheses/${findingId}/details`).send({ expected: 42 }).expect(400);
    await send('patch', `${P}/hypotheses/${findingId}/details`).send({ expected: 'x'.repeat(4001) }).expect(400);
    const saved = (await send('patch', `${P}/hypotheses/${findingId}/details`).send({ expected: '  403 Forbidden, no task data  ', actual: '200 OK with the task of ws-102' }).expect(200)).body as { expected: string; actual: string };
    expect(saved).toMatchObject({ expected: '403 Forbidden, no task data', actual: '200 OK with the task of ws-102' });
    await send('post', `/api/hypotheses/${findingId}/decision`).send({ status: 'confirmed', severity: 'high', notes: 'Reproduced as bob.' }).expect(201);

    const rep = (await get(`${P}/report`).expect(200)).body as { findings: { expected: string; actual: string }[]; markdown: string };
    expect(rep.findings[0]).toMatchObject({ expected: '403 Forbidden, no task data', actual: '200 OK with the task of ws-102' });
    expect(rep.markdown).toContain('**Expected.** 403 Forbidden, no task data');
    expect(rep.markdown).toContain('**Actual.** 200 OK with the task of ws-102');

    const csv = (await get(`${P}/report/defects.csv`).expect(200)).text.replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(csv[0]).toBe('"Summary","Issue Type","Priority","Severity","Component","Endpoint","Description","Steps to Reproduce","Expected Result","Actual Result","Found in","CWE","CVSS","Retest","Evidence","Status","Fixed in","Verified in","Reopened"');
    expect(csv).toHaveLength(2);
    expect(csv[1]).toContain('"Bob reads a task of ws-102","Bug","High","high"');
    expect(csv[1]).toContain('"1. Sign in as bob 2. Open a ws-102 task","403 Forbidden, no task data","200 OK with the task of ws-102"');

    const junit = (await get(`${P}/report/junit.xml`).expect(200)).text;
    expect(junit).toMatch(/<failure message="1 confirmed defect">Bob reads a task of ws-102 \(high\)\nExpected: 403 Forbidden, no task data\nActual: 200 OK with the task of ws-102<\/failure>/);
    // Clearing a field stores nothing.
    expect(((await send('patch', `${P}/hypotheses/${findingId}/details`).send({ actual: '' }).expect(200)).body as { actual: string | null }).actual).toBeNull();
    await send('patch', `${P}/hypotheses/${findingId}/details`).send({ actual: '200 OK with the task of ws-102' }).expect(200);
  });

  it('saves a run per build, refuses a run without a name, and can start the next one from scratch', async () => {
    await send('post', `${P}/test-runs`).send({}).expect(400);
    await send('post', `${P}/test-runs`).send({ name: 'x', reset: 'yes' }).expect(400);
    await send('put', `${P}/endpoints/${passId}/review`).send({ status: 'tested' }).expect(200);
    const first = (await send('post', `${P}/test-runs`).send({ name: '2.4.0 (build 1182)', note: 'Staging', reset: true }).expect(201)).body as Run;
    a = first.id;
    expect(first.counts).toMatchObject({ passed: 1, failed: 1 });
    expect(first.reset).toBe(1);
    // The reset sets every endpoint back to not tested; the run keeps what was there.
    const now = (await get(`${P}/report`).expect(200)).body as { testResults: { result: string }[] };
    expect(now.testResults.filter((t) => t.result === 'passed')).toHaveLength(0);

    // Next build: the defect is refuted (fixed), and the endpoint that passed now fails.
    await send('post', `/api/hypotheses/${findingId}/decision`).send({ status: 'refuted', notes: 'Fixed in 2.4.1' }).expect(201);
    await send('put', `${P}/endpoints/${failId}/review`).send({ status: 'tested' }).expect(200);
    const reg = ((await send('post', `${P}/hypotheses`).send({ endpointId: passId, title: 'Totals are wrong', rationale: 'Sum differs.', verify: ['Open it'] }).expect(201)).body as { id: string }).id;
    await send('post', `/api/hypotheses/${reg}/decision`).send({ status: 'confirmed', severity: 'low', notes: 'Seen in the totals view.' }).expect(201);
    b = ((await send('post', `${P}/test-runs`).send({ name: '2.4.1' }).expect(201)).body as Run).id;

    const list = (await get(`${P}/test-runs`).expect(200)).body as Run[];
    expect(list.map((r) => r.name)).toEqual(['2.4.1', '2.4.0 (build 1182)']);
  });

  it('compares two runs, or a run with now', async () => {
    await get(`${P}/test-runs/compare?a=${a}`).expect(400);
    await get(`${P}/test-runs/compare?a=${a}&b=nope`).expect(404);
    const d = (await get(`${P}/test-runs/compare?a=${a}&b=${b}`).expect(200)).body as Diff;
    expect(d.a.name).toBe('2.4.0 (build 1182)');
    expect(d.counts).toMatchObject({ regression: 1, fixed: 1 });
    expect(d.rows[0]).toMatchObject({ change: 'regression', before: 'passed', after: 'failed', newDefects: ['Totals are wrong (low)'], endpointId: passId });
    expect(d.rows.find((r) => r.change === 'fixed')).toMatchObject({ endpointId: failId, goneDefects: ['Bob reads a task of ws-102 (high)'] });
    const n = (await get(`${P}/test-runs/compare?a=${b}&b=now`).expect(200)).body as Diff;
    expect(n.b.name).toBe('Now');
    expect(n.counts.regression).toBe(0);

    const md = ((await get(`${P}/report`).expect(200)).body as { markdown: string }).markdown;
    expect(md).toContain('## Test runs');
    expect(md).toMatch(/\| 2\.4\.0 \(build 1182\) \| \d{4}-\d\d-\d\d \| 1 \| 1 \|/);
    const csv = (await get(`${P}/report/defects.csv`).expect(200)).text;
    expect(csv).toContain('"2.4.1"');

    const x = await get(`${P}/test-runs/${a}/junit.xml`).expect(200);
    expect(x.headers['content-disposition']).toContain('teamboard-demo-2.4.0-build-1182.xml');
    expect(x.text).toContain('<testsuites name="2.4.0 (build 1182)"');
    expect(x.text).toMatch(/failures="1"/);
  });

  it('keeps runs through a backup, restore and merge, pointing at the restored endpoints', async () => {
    const file = (await send('post', `${P}/backup`).send({ passphrase: 'correct horse battery' }).buffer(true).parse(binary).expect(201)).body as Buffer;
    await send('post', '/api/programs/restore').attach('file', file, 'b.slbackup').field('passphrase', 'correct horse battery').field('newId', 'runs-copy').expect(201);
    const runs = (await get('/api/programs/runs-copy/test-runs').expect(200)).body as Run[];
    expect(runs).toHaveLength(2);
    const d = (await get(`/api/programs/runs-copy/test-runs/compare?a=${runs[1]!.id}&b=${runs[0]!.id}`).expect(200)).body as Diff;
    const r = d.rows.find((x) => x.change === 'regression')!;
    expect(r.endpointId).toBeTruthy();
    expect(r.endpointId).not.toBe(passId);
    const merged = (await send('post', `${P}/merge`).attach('file', file, 'b.slbackup').field('passphrase', 'correct horse battery').expect(201)).body as { counts: Record<string, { added: number; kept: number }> };
    expect(merged.counts['testRun']).toEqual({ added: 0, kept: 2 });
  });

  it('keeps the environment and who runs it, and lists endpoints that got slower since the last run', async () => {
    await send('post', `${P}/test-runs`).send({ name: 'x', environment: 42 }).expect(400);
    await send('post', `${P}/test-runs`).send({ name: 'x', assignee: 'y'.repeat(121) }).expect(400);
    const eps = (await get(`${P}/endpoints`).expect(200)).body as { id: string; method: string; host: string; pathTemplate: string }[];
    const ep = eps.find((e) => e.method === 'GET' && !e.pathTemplate.includes('{'))!;
    const url = `http://${ep.host}${ep.pathTemplate}`;
    const har = (ms: number, n: string) => Buffer.from(JSON.stringify({ log: { version: '1.2', creator: { name: 'test', version: '1' }, entries: [1, 2, 3].map((i) => ({
      startedDateTime: `2026-11-27T10:0${i}:${n}.000Z`, time: ms,
      request: { method: 'GET', url, httpVersion: 'HTTP/1.1', headers: [], queryString: [], cookies: [], headersSize: -1, bodySize: 0 },
      response: { status: 200, statusText: 'OK', httpVersion: 'HTTP/1.1', headers: [{ name: 'Content-Type', value: 'application/json' }], cookies: [], content: { size: 2, mimeType: 'application/json', text: '{}' }, redirectURL: '', headersSize: -1, bodySize: 2 },
      cache: {}, timings: { send: 0, wait: ms, receive: 0 },
    })) } }));
    await send('post', `${P}/imports`).attach('file', har(80, '01'), 'fast.har').expect(201);
    const first = (await send('post', `${P}/test-runs`).send({ name: '3.0.0', environment: ' staging ', assignee: 'Dana' }).expect(201)).body as { id: string; environment: string; assignee: string };
    expect(first).toMatchObject({ environment: 'staging', assignee: 'Dana' });
    await send('post', `${P}/imports`).attach('file', har(1400, '02'), 'slow.har').expect(201);
    const second = (await send('post', `${P}/test-runs`).send({ name: '3.0.1', environment: 'staging' }).expect(201)).body as { id: string };
    const list = (await get(`${P}/test-runs`).expect(200)).body as { name: string; environment: string | null; assignee: string | null }[];
    expect(list.find((r) => r.name === '3.0.0')).toMatchObject({ environment: 'staging', assignee: 'Dana' });
    const diff = (await get(`${P}/test-runs/compare?a=${first.id}&b=${second.id}`).expect(200)).body as { a: { environment: string }; slower: { endpointId: string; before: number; after: number }[] };
    expect(diff.a.environment).toBe('staging');
    expect(diff.slower).toEqual([expect.objectContaining({ endpointId: ep.id, before: 80, after: 1400 })]);
    expect((await get(`${P}/report`).expect(200)).body.markdown).toContain('| 3.0.0 (staging) |');
    for (const id of [first.id, second.id]) await send('delete', `${P}/test-runs/${id}`).expect(200);
  });

  it('deletes a run', async () => {
    await send('delete', `${P}/test-runs/${a}`).expect(200);
    await send('delete', `${P}/test-runs/${a}`).expect(404);
    expect((await get(`${P}/test-runs`).expect(200)).body).toHaveLength(1);
  });
});

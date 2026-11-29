import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.factory';
import { loadConfig, type AppConfig } from '../src/config';
import { migrate, signIn } from './helpers';

/* The QA workflow: test cases, the defect lifecycle and retest queue, the release gate and sign-off. */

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


beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scopelace-qa-test-'));
  const env: NodeJS.ProcessEnv = {
    ...process.env, SCOPELACE_DATA_DIR: dir, DATABASE_URL: `file:${join(dir, 'qa.db')}`,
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

interface Case { id: string; ref: string; number: number; title: string; tags: string[]; result: string; actual: string | null; endpoint: { id: string } | null; defect: { id: string; state: string; severity: string } | null }
interface Queue { rows: { id: string; state: string; fixedIn: string | null; reopenCount: number; steps: string[]; expected: string | null; actual: string | null; cases: { number: number }[] }[]; counts: Record<string, number> }

describe('QA workflow', () => {
  let eps: { id: string; method: string; pathTemplate: string }[] = [];
  let login: Case;
  let defectId = '';
  let runId = '';

  it('keeps test cases, numbered, with checks on what you send', async () => {
    eps = (await get(`${P}/endpoints`).expect(200)).body as typeof eps;
    const tasks = eps.find((e) => e.pathTemplate.includes('/tasks'))!;
    await send('post', `${P}/test-cases`).send({}).expect(400);
    await send('post', `${P}/test-cases`).send({ title: 'x', endpointId: 'nope' }).expect(400);
    await send('post', `${P}/test-cases`).send({ title: 'x', steps: 5 }).expect(400);
    login = (await send('post', `${P}/test-cases`).send({ title: 'Members cannot read another workspace', endpointId: tasks.id, preconditions: 'Bob is in ws-101 only', steps: 'Sign in as bob\nOpen a ws-102 task', expected: '403 and no task data', tags: ['Smoke', 'auth'] }).expect(201)).body as Case;
    expect(login).toMatchObject({ ref: 'TC-1', tags: ['smoke', 'auth'], result: 'not-run' });
    await send('post', `${P}/test-cases`).send({ title: 'members cannot read another workspace ', endpointId: tasks.id }).expect(400);
    const other = (await send('post', `${P}/test-cases`).send({ title: 'Task list loads', endpointId: tasks.id, tags: 'smoke', steps: ['Open the list'] }).expect(201)).body as Case;
    expect(other.ref).toBe('TC-2');
    expect(((await send('patch', `${P}/test-cases/${other.id}`).send({ tags: ['smoke', 'regression'] }).expect(200)).body as Case).tags).toEqual(['smoke', 'regression']);
    await send('put', `${P}/test-cases/${other.id}/result`).send({ result: 'passed' }).expect(200);
  });

  it('imports TestRail-style CSV, matching endpoints, without doubling on a second import', async () => {
    const ep = eps.find((e) => !e.pathTemplate.includes('/tasks'))!;
    const csv = `ID,Title,Section,Steps,Expected Result,Endpoint\nC1,Imported one,Regression,"1. Open 2. Check",All good,${ep.method} ${ep.pathTemplate}\nC2,Imported two,Regression,Do it,Fine,GET /nowhere\n`;
    await send('post', `${P}/test-cases/import`).send({ csv: 'foo,bar\n1,2' }).expect(400);
    const r = (await send('post', `${P}/test-cases/import`).send({ csv }).expect(201)).body as { added: number; kept: number; unmatched: number };
    expect(r).toMatchObject({ added: 2, kept: 0, unmatched: 1 });
    expect(((await send('post', `${P}/test-cases/import`).send({ csv }).expect(201)).body as { added: number; kept: number }).kept).toBe(2);
    const list = (await get(`${P}/test-cases`).expect(200)).body as (Case & { steps: string[]; externalId: string })[];
    expect(list.find((c) => c.title === 'Imported one')).toMatchObject({ endpoint: { id: ep.id }, steps: ['Open', 'Check'], tags: ['regression'], externalId: 'C1' });
    expect(list.find((c) => c.title === 'Imported two')!.endpoint).toBeNull();
    const out = (await get(`${P}/test-cases/export.csv`).expect(200)).text.replace(/^\uFEFF/, '');
    expect(out.split('\r\n')[0]).toBe('"ID","Title","Endpoint","Tags","Preconditions","Steps","Expected Result","Result","Actual Result","Tested by","Tested at","Defect","External ID","Assigned to"');
    expect(out).toContain('"TC-1","Members cannot read another workspace"');
  });

  it('reads CI results (JUnit, Newman) into cases: updates by title, adds new ones, links endpoints', async () => {
    const tasks = eps.find((e) => e.pathTemplate.includes('/tasks'))!;
    const concrete = tasks.pathTemplate.replace(/\{[^}]+\}/g, 'ws-101');
    await send('post', `${P}/test-cases/results`).send({ text: '{"a":1}' }).expect(400);
    await send('post', `${P}/test-cases/results`).send({ text: '<!DOCTYPE x><testsuite><testcase name="a"/></testsuite>' }).expect(400);
    const junit = `<testsuites><testsuite name="ci"><testcase classname="tests.api.test_tasks" name="Task list loads"><failure message="timeout">took 30s</failure></testcase><testcase classname="tests.api.test_tasks" name="${tasks.method} ${concrete} as bob is refused"/></testsuite></testsuites>`;
    const r = (await send('post', `${P}/test-cases/results`).send({ text: junit }).expect(201)).body as Record<string, unknown>;
    expect(r).toMatchObject({ format: 'junit', updated: 1, created: 1, failed: 1, passed: 1, linked: 1 });
    const list = (await get(`${P}/test-cases`).expect(200)).body as (Case & { testedBy: string; tags: string[] })[];
    expect(list.find((c) => c.title === 'Task list loads')).toMatchObject({ result: 'failed', actual: 'timeout\ntook 30s', testedBy: expect.stringMatching(/^JUnit import/) });
    const made = list.find((c) => c.title.endsWith('as bob is refused'))!;
    expect(made).toMatchObject({ result: 'passed', tags: ['test-tasks', 'automated'], endpoint: { id: tasks.id } });
    const newman = JSON.stringify({ collection: { info: { name: 'Board' } }, run: { executions: [{ item: { name: 'Task list loads' }, request: { method: 'GET', url: 'https://x/api' }, assertions: [{ assertion: 'ok' }] }] } });
    expect(((await send('post', `${P}/test-cases/results`).send({ text: newman }).expect(201)).body as { format: string; updated: number }).updated).toBe(1);
    expect(((await get(`${P}/test-cases`).expect(200)).body as Case[]).find((c) => c.title === 'Task list loads')!.result).toBe('passed');
    // Back to how the next tests expect it.
    await send('delete', `${P}/test-cases/${made.id}`).expect(200);
  });

  it('logs the defect of a failed case, with its steps, expected and actual', async () => {
    await send('put', `${P}/test-cases/${login.id}/result`).send({ result: 'won' }).expect(400);
    await send('post', `${P}/test-cases/${login.id}/defect`).send({}).expect(400);
    const failed = (await send('put', `${P}/test-cases/${login.id}/result`).send({ result: 'failed', actual: '200 with the ws-102 task' }).expect(200)).body as Case;
    expect(failed).toMatchObject({ result: 'failed', actual: '200 with the ws-102 task' });
    await send('post', `${P}/test-cases/${login.id}/defect`).send({ severity: 'urgent' }).expect(400);
    const logged = (await send('post', `${P}/test-cases/${login.id}/defect`).send({ severity: 'high' }).expect(201)).body as Case;
    defectId = logged.defect!.id;
    expect(logged.defect).toMatchObject({ severity: 'high', state: 'open' });
    await send('post', `${P}/test-cases/${login.id}/defect`).send({ severity: 'high' }).expect(400);
    const rep = (await get(`${P}/report`).expect(200)).body as { findings: { id: string; steps: string[]; expected: string; actual: string; state: string }[] };
    expect(rep.findings.find((f) => f.id === defectId)).toMatchObject({ steps: ['Precondition: Bob is in ws-101 only', 'Sign in as bob', 'Open a ws-102 task'], expected: '403 and no task data', actual: '200 with the ws-102 task', state: 'open' });
  });

  it('moves a defect through fixed, verified and reopened, with the retest queue and history', async () => {
    await send('patch', `${P}/hypotheses/${defectId}/defect`).send({ action: 'reopen' }).expect(400);
    await send('patch', `${P}/hypotheses/${defectId}/defect`).send({ action: 'close' }).expect(400);
    await send('patch', `${P}/hypotheses/${defectId}/defect`).send({ action: 'fixed', build: '2.5.0' }).expect(200);
    const q = (await get(`${P}/retest-queue`).expect(200)).body as Queue;
    expect(q.counts.fixed).toBe(1);
    expect(q.rows[0]).toMatchObject({ id: defectId, state: 'fixed', fixedIn: '2.5.0', expected: '403 and no task data', cases: [{ number: 1 }] });
    // Fixed but not verified still fails.
    let results = ((await get(`${P}/report`).expect(200)).body as { testResults: { result: string }[] }).testResults;
    expect(results.some((t) => t.result === 'failed')).toBe(true);
    await send('patch', `${P}/hypotheses/${defectId}/defect`).send({ action: 'verify', build: '2.5.1' }).expect(200);
    results = ((await get(`${P}/report`).expect(200)).body as { testResults: { result: string }[] }).testResults;
    expect(results.some((t) => t.result === 'failed')).toBe(false);
    await send('patch', `${P}/hypotheses/${defectId}/defect`).send({ action: 'verify' }).expect(400);
    await send('patch', `${P}/hypotheses/${defectId}/defect`).send({ action: 'reopen', build: '2.5.2', actual: 'Still 200 for archived tasks' }).expect(200);
    const after = (await get(`${P}/retest-queue`).expect(200)).body as Queue;
    expect(after.rows.find((r) => r.id === defectId)).toMatchObject({ state: 'reopened', reopenCount: 1, actual: 'Still 200 for archived tasks' });
    const comments = (await get(`${P}/hypotheses/${defectId}/comments`).expect(200)).body as { text: string }[];
    expect(comments.map((c) => c.text)).toEqual(['Marked fixed in 2.5.0: ready for retest.', 'Retest passed on 2.5.1: verified fixed.', 'Reopened on 2.5.2: Still 200 for archived tasks.']);
    const rep = (await get(`${P}/report`).expect(200)).body as { markdown: string };
    expect(rep.markdown).toContain('- Status: Reopened (reopened 1×)');
    expect(rep.markdown).toContain('## Test cases');
    expect(rep.markdown).toMatch(/\| TC-1 \| Members cannot read another workspace \| .* \| smoke, auth \| Failed: 200 with the ws-102 task \|/);
    const csv = (await get(`${P}/report/defects.csv`).expect(200)).text;
    expect(csv).toContain('"Reopened","2.5.0","","1"');
  });

  it('checks a run against the release gate and records the sign-off', async () => {
    expect((await get(`${P}/release-gate`).expect(200)).body).toMatchObject({ blockAtOrAbove: 'high', maxRegressions: 0 });
    await send('put', `${P}/release-gate`).send({ blockAtOrAbove: 'urgent' }).expect(400);
    await send('put', `${P}/release-gate`).send({ blockAtOrAbove: 'high', maxRegressions: 0, maxBlocked: 0, suites: [{ tag: 'smoke', minRunPct: 100, minPassPct: 100 }] }).expect(200);
    const now = (await get(`${P}/release-gate/now?suite=smoke`).expect(200)).body as { result: { verdict: string; checks: { id: string; ok: boolean; detail: string }[] }; cases: number };
    expect(now.cases).toBe(2);
    expect(now.result.verdict).toBe('no-go');
    expect(now.result.checks.filter((c) => !c.ok).map((c) => c.id)).toEqual(['defects', 'suite:smoke']);

    await send('post', `${P}/test-runs`).send({ name: 'x', suite: 'nothing-tagged' }).expect(400);
    const run = (await send('post', `${P}/test-runs`).send({ name: '2.5.2 RC1', suite: 'smoke' }).expect(201)).body as { id: string; caseTotal: number; gate: { verdict: string } };
    runId = run.id;
    expect(run).toMatchObject({ caseTotal: 2, gate: { verdict: 'no-go' } });
    await send('post', `${P}/test-runs/${runId}/signoff`).send({ decision: 'ship' }).expect(400);
    await send('post', `${P}/test-runs/${runId}/signoff`).send({ decision: 'go', by: 'QA lead' }).expect(400);
    const s = (await send('post', `${P}/test-runs/${runId}/signoff`).send({ decision: 'go', by: 'QA lead', note: 'Archived tasks only; fix in 2.5.3' }).expect(201)).body as { decision: string; by: string };
    expect(s).toMatchObject({ decision: 'go', by: 'QA lead' });
    const [listed] = (await get(`${P}/test-runs`).expect(200)).body as { suite: string; caseCounts: Record<string, number>; signoff: { decision: string; note: string } }[];
    expect(listed).toMatchObject({ suite: 'smoke', caseCounts: { passed: 1, failed: 1 }, signoff: { decision: 'go', note: 'Archived tasks only; fix in 2.5.3' } });

    // The next build: the failing case passes; compared per case against the run.
    await send('put', `${P}/test-cases/${login.id}/result`).send({ result: 'passed' }).expect(200);
    const d = (await get(`${P}/test-runs/compare?a=${runId}&b=now`).expect(200)).body as { cases: { counts: Record<string, number>; rows: { key: string; change: string }[] } };
    expect(d.cases.counts.fixed).toBe(1);
    const x = (await get(`${P}/test-runs/${runId}/junit.xml`).expect(200)).text;
    expect(x).toContain('<testsuite name="Test cases (smoke)" tests="2" failures="1"');
    const md = ((await get(`${P}/report`).expect(200)).body as { markdown: string }).markdown;
    expect(md).toMatch(/\| 2\.5\.2 RC1 \| \d{4}-\d\d-\d\d \| .* \| 1 \| 1 \| 0 \| not met \| Go \(QA lead\) \|/);
  });

  it('exports report versions: full, summary for managers, retest; sections, cover, contents, and what changed since', async () => {
    const full = (await get(`${P}/report/markdown?version=full`).expect(200)).text;
    expect(full).toContain('- Confidence: ');
    expect(full).toContain('- Confidence: Firm');
    expect(full).toContain('## Results by suite');
    expect(full).toMatch(/\| smoke \| 2 \| 2 \| 0 \|/);
    const summary = (await get(`${P}/report/markdown?version=summary`).expect(200)).text;
    expect(summary).toMatch(/^# .*\(summary\)/);
    expect(summary).toContain('**Risk matrix**');
    expect(summary).toContain('| # | Title | Severity | Confidence | Status | Endpoint |');
    expect(summary).not.toContain('```http');
    expect(summary).not.toContain('## Coverage');
    expect(summary).toContain('## Since the last report');
    const retest = (await get(`${P}/report/markdown?version=retest`).expect(200)).text;
    expect(retest).toContain('## Retest status');
    expect(retest).toMatch(/\| Reopened \| 2\.5\.0 \| {2}\| 1× \|/);
    const only = (await get(`${P}/report/markdown?sections=scope,bogus`).expect(200)).text;
    expect(only.match(/^## .+$/gm)).toEqual(['## Scope and authorization']);

    // A change after the export shows up in the next one.
    await send('patch', `${P}/hypotheses/${defectId}/defect`).send({ action: 'fixed', build: '2.5.3' }).expect(200);
    const since = (await get(`${P}/report/markdown?version=retest`).expect(200)).text;
    expect(since).toMatch(/- Marked fixed \(1\): /);

    const exports = async () => {
      const audit = (await get('/api/audit?limit=500').expect(200)).body as { action: string }[] | { events: { action: string }[] };
      return (Array.isArray(audit) ? audit : audit.events).filter((e) => e.action === 'report.exported').length;
    };
    const before = await exports();
    const html = (await get(`${P}/report/html?version=summary&cover=1&contents=1&breaks=1&preview=1`).expect(200));
    expect(html.headers['content-disposition']).toMatch(/^inline;/);
    expect(html.text).toContain('<section class="cover">');
    expect(html.text).toContain('<nav class="toc">');
    expect(html.text).toContain('<main class="paged">');
    expect(html.text).toContain('counter(pages)');
    expect(html.text).not.toMatch(/<script/i);
    // A preview is not an export: the "since" date stays at the last real one.
    expect(await exports()).toBe(before);
  });

  it('proposes test cases from the traffic and adds the ones picked, once', async () => {
    type S = { endpoints: number; suggestions: { key: string; kind: string; title: string; expected: string; endpointId: string | null; exists: boolean }[] };
    const s = (await get(`${P}/test-cases/suggestions`).expect(200)).body as S;
    expect(s.endpoints).toBeGreaterThan(5);
    const task = s.suggestions.find((c) => c.kind === 'other-user' && c.title.includes('/tasks/{id}'))!;
    expect(task.expected).toMatch(/403 or 404/);
    expect(s.suggestions.some((c) => c.kind === 'signed-out')).toBe(true);
    const pick = s.suggestions.filter((c) => !c.exists).slice(0, 3).map((c) => c.key);
    const before = ((await get(`${P}/test-cases`).expect(200)).body as unknown[]).length;
    expect((await send('post', `${P}/test-cases/suggestions`).send({ keys: pick }).expect(201)).body).toEqual({ added: 3, skipped: 0 });
    expect(((await get(`${P}/test-cases`).expect(200)).body as unknown[]).length).toBe(before + 3);
    // Picked again: already there, nothing doubled. Only the keys count, not text from the browser.
    expect((await send('post', `${P}/test-cases/suggestions`).send({ keys: pick }).expect(201)).body).toEqual({ added: 0, skipped: 3 });
    const again = (await get(`${P}/test-cases/suggestions`).expect(200)).body as S;
    expect(again.suggestions.filter((c) => pick.includes(c.key)).every((c) => c.exists)).toBe(true);
    await send('post', `${P}/test-cases/suggestions`).send({}).expect(400);
  });

  it('sums up the day: cases run, defects logged and verified, what is open or waiting for a retest', async () => {
    const start = new Date(Date.now() - 3600_000).toISOString();
    const t = (await get(`${P}/today?since=${encodeURIComponent(start)}`).expect(200)).body as { since: string; requests: number; cases: Record<string, number>; defectsLogged: { title: string }[]; open: { total: number; top: { severity: string }[] }; waitingRetest: unknown[]; verified: number; reopenedToday: number };
    expect(t.since).toBe(start);
    expect(t.requests).toBeGreaterThan(0);
    expect(t.cases['failed']! + t.cases['passed']!).toBeGreaterThan(0);
    expect(t.defectsLogged.length).toBeGreaterThan(0);
    // The defect was verified, then reopened: a retest happened today either way.
    expect(t.verified + t.reopenedToday).toBeGreaterThan(0);
    expect(t.open.top.length).toBeLessThanOrEqual(5);
    await get(`${P}/today?since=yesterday-ish`).expect(400);
    // Far back is clamped to a week.
    const old = (await get(`${P}/today?since=2000-01-01T00:00:00Z`).expect(200)).body as { since: string };
    expect(Date.now() - new Date(old.since).getTime()).toBeLessThanOrEqual(7 * 24 * 3600_000 + 1000);
  });

  it('ticks the guided QA day from what was done: case, result, defect, retest, run, report', async () => {
    type Steps = { focus: string; steps: { id: string; done: boolean }[] };
    const library = await get(`${P}/test-cases/export.csv`).expect(200);
    expect(library.text).toContain('Title');
    await send('put', `${P}/focus`).send({ focus: 'qa' }).expect(200);
    const before = (await get(`${P}/coverage/first-steps`).expect(200)).body as Steps;
    expect(before.steps.map((s) => s.id)).toEqual(['traffic', 'case', 'result', 'defect', 'retest', 'run', 'report']);
    // Every step but the report is done by now; the test-case library export does not count as the report.
    const done = (s: Steps) => Object.fromEntries(s.steps.map((x) => [x.id, x.done]));
    expect(done(before)).toMatchObject({ traffic: true, case: true, result: true, defect: true, retest: true, run: true });
    await get(`${P}/report/markdown?version=summary`).expect(200);
    const after = (await get(`${P}/coverage/first-steps`).expect(200)).body as Steps;
    expect(done(after)['report']).toBe(true);
    await send('put', `${P}/focus`).send({ focus: 'security' }).expect(200);
  });

  it('keeps cases, runs and the gate through a backup, restore and merge', async () => {
    const file = (await send('post', `${P}/backup`).send({ passphrase: 'correct horse battery' }).buffer(true).parse(binary).expect(201)).body as Buffer;
    await send('post', '/api/programs/restore').attach('file', file, 'b.slbackup').field('passphrase', 'correct horse battery').field('newId', 'qa-copy').expect(201);
    const n = ((await get(`${P}/test-cases`).expect(200)).body as Case[]).length;
    const cases = (await get('/api/programs/qa-copy/test-cases').expect(200)).body as Case[];
    // Hand-written, imported and suggested cases alike.
    expect(cases).toHaveLength(n);
    expect(cases[0]!.defect).toBeTruthy();
    expect(cases[0]!.endpoint!.id).not.toBe(login.endpoint!.id);
    expect(((await get('/api/programs/qa-copy/release-gate').expect(200)).body as { maxBlocked: number }).maxBlocked).toBe(0);
    const [run] = (await get('/api/programs/qa-copy/test-runs').expect(200)).body as { id: string; signoff: { by: string } }[];
    expect(run!.signoff.by).toBe('QA lead');
    const d = (await get(`/api/programs/qa-copy/test-runs/compare?a=${run!.id}&b=now`).expect(200)).body as { cases: { counts: Record<string, number> } };
    expect(d.cases.counts.fixed).toBe(1);
    const merged = (await send('post', `${P}/merge`).attach('file', file, 'b.slbackup').field('passphrase', 'correct horse battery').expect(201)).body as { counts: Record<string, { added: number; kept: number }> };
    expect(merged.counts['testCase']).toEqual({ added: 0, kept: n });
    expect(merged.counts['releaseGate']).toEqual({ added: 0, kept: 1 });
  });

  it('assigns cases to testers and brings their results back with a merge', async () => {
    const all = (await get(`${P}/test-cases`).expect(200)).body as (Case & { assignee: string | null })[];
    const pick = all.filter((c) => c.result === 'not-run').slice(0, 2);
    expect(pick).toHaveLength(2);
    await send('put', `${P}/test-cases/assign`).send({ ids: [pick[0]!.id], assignee: 'bad<name>' }).expect(400);
    await send('put', `${P}/test-cases/assign`).send({ ids: [] , assignee: 'ana' }).expect(400);
    expect((await send('put', `${P}/test-cases/assign`).send({ ids: [...pick.map((c) => c.id), 'not-a-case'], assignee: ' ana ' }).expect(200)).body).toEqual({ updated: 2, assignee: 'ana' });
    // Unassigning one through an edit.
    expect(((await send('patch', `${P}/test-cases/${pick[1]!.id}`).send({ assignee: null }).expect(200)).body as { assignee: string | null }).assignee).toBeNull();
    const me = ((await get(`${P}/test-cases/me`).expect(200)).body as { name: string | null }).name;
    expect(me).toBeTruthy();
    // The manager shares the plan; the tester (a copy of the program) runs the case and shares back.
    const plan = (await send('post', `${P}/backup`).send({ passphrase: 'correct horse battery', author: 'lead' }).buffer(true).parse(binary).expect(201)).body as Buffer;
    await send('post', '/api/programs/restore').attach('file', plan, 'plan.slbackup').field('passphrase', 'correct horse battery').field('newId', 'qa-ana').expect(201);
    const theirs = ((await get('/api/programs/qa-ana/test-cases').expect(200)).body as (Case & { assignee: string | null; title: string })[]).find((c) => c.title === pick[0]!.title)!;
    expect(theirs.assignee).toBe('ana');
    await send('put', `/api/programs/qa-ana/test-cases/${theirs.id}/result`).send({ result: 'passed' }).expect(200);
    const back = (await send('post', '/api/programs/qa-ana/backup').send({ passphrase: 'correct horse battery', author: 'ana' }).buffer(true).parse(binary).expect(201)).body as Buffer;
    const merged = (await send('post', `${P}/merge`).attach('file', back, 'ana.slbackup').field('passphrase', 'correct horse battery').field('anyProgram', 'true').expect(201)).body as { counts: Record<string, { added: number; kept: number; updated?: number }> };
    expect(merged.counts['testCase']!.updated).toBe(1);
    const mine = ((await get(`${P}/test-cases`).expect(200)).body as (Case & { assignee: string | null; testedBy: string | null })[]).find((c) => c.id === pick[0]!.id)!;
    expect(mine.result).toBe('passed');
    expect(mine.assignee).toBe('ana');
    // The same file again changes nothing; a newer assignment here is not undone by the older file.
    await send('put', `${P}/test-cases/assign`).send({ ids: [pick[0]!.id], assignee: 'ben' }).expect(200);
    const again = (await send('post', `${P}/merge`).attach('file', back, 'ana.slbackup').field('passphrase', 'correct horse battery').field('anyProgram', 'true').expect(201)).body as { counts: Record<string, { added: number; kept: number; updated?: number }> };
    expect(again.counts['testCase']!.updated).toBeUndefined();
    expect(((await get(`${P}/test-cases`).expect(200)).body as (Case & { assignee: string | null })[]).find((c) => c.id === pick[0]!.id)!.assignee).toBe('ben');
    const csv = (await get(`${P}/test-cases/export.csv`).expect(200)).text;
    expect(csv).toContain('"Assigned to"');
  });

  it('assigns defects to team members, keeps the newest assignment in a merge, and says who tested an endpoint', async () => {
    const defects = ((await get(`${P}/hypotheses`).expect(200)).body as { id: string; title: string; assignee: string | null; endpointId: string }[]);
    expect(defects.length).toBeGreaterThan(0);
    const one = defects[0]!;
    await send('put', `${P}/hypotheses/assign`).send({ ids: [one.id], assignee: 'bad<name>' }).expect(400);
    expect((await send('put', `${P}/hypotheses/assign`).send({ ids: [one.id, 'not-a-finding'], assignee: ' ana ' }).expect(200)).body).toEqual({ updated: 1, assignee: 'ana' });
    // One at a time through its details; null leaves it to anyone.
    expect(((await send('patch', `${P}/hypotheses/${one.id}/details`).send({ assignee: 'ben' }).expect(200)).body as { assignee: string }).assignee).toBe('ben');
    // Marking an endpoint tested records who did it.
    const review = (await send('put', `${P}/endpoints/${one.endpointId}/review`).send({ status: 'tested' }).expect(200)).body as { reviewedBy: string | null };
    expect(review.reviewedBy).toBeTruthy();
    // A copy assigns it to ana later; merged back, the newer assignment wins, and an older file does not undo a newer one here.
    const plan = (await send('post', `${P}/backup`).send({ passphrase: 'correct horse battery', author: 'lead' }).buffer(true).parse(binary).expect(201)).body as Buffer;
    await send('post', '/api/programs/restore').attach('file', plan, 'plan.slbackup').field('passphrase', 'correct horse battery').field('newId', 'qa-defects').expect(201);
    const theirs = ((await get('/api/programs/qa-defects/hypotheses').expect(200)).body as { id: string; title: string }[]).find((h) => h.title === one.title)!;
    await send('put', '/api/programs/qa-defects/hypotheses/assign').send({ ids: [theirs.id], assignee: 'ana' }).expect(200);
    const back = (await send('post', '/api/programs/qa-defects/backup').send({ passphrase: 'correct horse battery', author: 'ana' }).buffer(true).parse(binary).expect(201)).body as Buffer;
    const merged = (await send('post', `${P}/merge`).attach('file', back, 'ana.slbackup').field('passphrase', 'correct horse battery').field('anyProgram', 'true').expect(201)).body as { counts: Record<string, { updated?: number }> };
    expect(merged.counts['hypothesis']!.updated).toBe(1);
    expect(((await get(`${P}/hypotheses`).expect(200)).body as { id: string; assignee: string | null }[]).find((h) => h.id === one.id)!.assignee).toBe('ana');
    await send('put', `${P}/hypotheses/assign`).send({ ids: [one.id], assignee: 'ben' }).expect(200);
    await send('post', `${P}/merge`).attach('file', back, 'ana.slbackup').field('passphrase', 'correct horse battery').field('anyProgram', 'true').expect(201);
    expect(((await get(`${P}/hypotheses`).expect(200)).body as { id: string; assignee: string | null }[]).find((h) => h.id === one.id)!.assignee).toBe('ben');
  });
});

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.factory';
import { loadConfig, type AppConfig } from '../src/config';
import { migrate, signIn } from './helpers';

/* Proof of concept: captured requests linked to a finding, rendered in the report. */

const P = '/api/programs/walletlab-demo';
let dir: string;
let config: AppConfig;
let app: INestApplication;
let cookie = '';
const host = () => `127.0.0.1:${config.port}`;
const get = (p: string) => request(app.getHttpServer()).get(p).set('Host', host()).set('Cookie', cookie);
const send = (m: 'post' | 'delete' | 'patch' | 'put', p: string) => request(app.getHttpServer())[m](p).set('Host', host()).set('X-ScopeLace-Client', '1').set('Cookie', cookie);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scopelace-poc-'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SCOPELACE_DATA_DIR: dir,
    DATABASE_URL: `file:${join(dir, 'poc.db')}`,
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

describe('proof of concept', () => {
  let findingId = '';
  let baselineId = '';
  let proofId = '';

  it('links captured requests to a finding as baseline and proof', async () => {
    const xs = (await get(`${P}/exchanges?take=200`).expect(200)).body as { id: string; endpointId: string; status: number }[];
    const ok = xs.filter((x) => x.status >= 200 && x.status < 300);
    expect(ok.length).toBeGreaterThan(1);
    const [a, b] = [ok[0]!, ok.find((x) => x.endpointId === ok[0]!.endpointId && x.id !== ok[0]!.id) ?? ok[1]!];
    baselineId = a.id;
    proofId = b.id;
    findingId = (await send('post', `${P}/hypotheses`).send({ endpointId: a.endpointId, title: 'Test finding', rationale: 'Shown by the two requests.', verify: ['Compare the two responses'] }).expect(201)).body.id;
    await send('post', `${P}/hypotheses/${findingId}/evidence`).send({ exchangeId: baselineId, role: 'baseline' }).expect(201);
    await send('post', `${P}/hypotheses/${findingId}/evidence`).send({ exchangeId: proofId, role: 'proof', caption: 'the second request' }).expect(201);
    const list = (await get(`${P}/hypotheses/${findingId}/evidence`).expect(200)).body;
    expect(list.map((e: { role: string }) => e.role)).toEqual(['baseline', 'proof']);
    expect(list[1].caption).toBe('the second request');
  });

  it('shows baseline and proof side by side, and as a sandboxed image', async () => {
    const r = (await get(`${P}/hypotheses/${findingId}/proof`).expect(200)).body as { proof: { title: string; comparison: { summary: string; request: { kind: string }[]; response: { kind: string }[]; proof: { caption: string } } } };
    expect(r.proof.title).toBe('Test finding');
    expect(r.proof.comparison.summary).toMatch(/got \d{3}/);
    expect(r.proof.comparison.proof.caption).toBe('the second request');
    expect(r.proof.comparison.request.length).toBeGreaterThan(0);
    const img = await get(`${P}/hypotheses/${findingId}/proof.svg`).buffer(true).parse((res, cb) => {
      let t = '';
      res.on('data', (c: Buffer) => (t += c.toString()));
      res.on('end', () => cb(null, t));
    }).expect(200);
    expect(img.headers['content-type']).toMatch(/^image\/svg\+xml/);
    expect(img.headers['content-security-policy']).toContain('sandbox');
    expect(img.headers['x-content-type-options']).toBe('nosniff');
    const svg = img.body as string;
    expect(svg).toMatch(/^<svg /);
    expect(svg).not.toMatch(/eyJhbGciOi|<script/);
  });

  it('has no proof view until both a baseline and a proof are linked', async () => {
    const xs = (await get(`${P}/exchanges?take=5`).expect(200)).body as { id: string; endpointId: string }[];
    const lone = (await send('post', `${P}/hypotheses`).send({ endpointId: xs[0]!.endpointId, title: 'Lone finding', rationale: 'Only one request is linked.', verify: ['Link a baseline'] }).expect(201)).body.id as string;
    await send('post', `${P}/hypotheses/${lone}/evidence`).send({ exchangeId: xs[0]!.id, role: 'proof' }).expect(201);
    expect((await get(`${P}/hypotheses/${lone}/proof`).expect(200)).body).toEqual({ proof: null });
    await get(`${P}/hypotheses/${lone}/proof.svg`).expect(404);
    await get(`${P}/hypotheses/nope/proof`).expect(404);
  });

  it('refuses unknown roles and requests from elsewhere', async () => {
    await send('post', `${P}/hypotheses/${findingId}/evidence`).send({ exchangeId: proofId, role: 'exploit' }).expect(400);
    await send('post', `${P}/hypotheses/${findingId}/evidence`).send({ exchangeId: 'nope', role: 'proof' }).expect(404);
  });

  it('puts the proof of concept in the report once the finding is confirmed, still redacted', async () => {
    await send('post', `/api/hypotheses/${findingId}/decision`).send({ status: 'confirmed', severity: 'high', notes: 'Reproduced with the two linked requests.' }).expect(201);
    const r = (await get(`${P}/report`).expect(200)).body;
    const f = r.findings.find((x: { title: string }) => x.title === 'Test finding');
    expect(f.poc.blocks).toHaveLength(2);
    expect(f.poc.blocks[0].request).toMatch(/^(GET|POST|PUT|PATCH|DELETE) \/\S* HTTP\/1\.1\nHost: /);
    expect(f.poc.comparison[0]).toMatch(/answered|Status/);
    expect(r.markdown).toContain('**Proof of concept**');
    expect(r.markdown).toContain('*2. Proof');
    expect(r.markdown).toContain('```sh\ncurl -i');
    expect(r.markdown).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}\.eyJ/);
  });

  it('labels the finding demonstrated and writes its steps from the captures', async () => {
    const r = (await get(`${P}/report`).expect(200)).body;
    const f = r.findings.find((x: { title: string }) => x.title === 'Test finding');
    expect(f.evidenceLevel).toBe('demonstrated');
    expect(f.stepsFrom).toBe('captures');
    expect(f.steps).toHaveLength(3);
    expect(f.steps[0]).toMatch(/^(Signed in as \S+, send|Send) (GET|POST|PUT|PATCH|DELETE) \//);
    expect(f.steps[2]).toMatch(/^Compare the two responses: /);
    expect(r.markdown).toContain('**Demonstrated**: captured requests below');
    expect(r.markdown).toContain('**Steps to reproduce** (as captured)');
  });

  it('lists an idea as a plausible risk only when asked, apart from the findings, and never a decided one', async () => {
    const lone = ((await get(`${P}/hypotheses`).expect(200)).body as { id: string; title: string }[]).find((h) => h.title === 'Lone finding')!;
    let r = (await get(`${P}/report`).expect(200)).body;
    expect(r.plausible).toEqual([]);
    expect(r.markdown).not.toContain('Plausible risks');
    await send('patch', `${P}/hypotheses/${lone.id}/details`).send({ plausible: 'yes' }).expect(400);
    await send('patch', `${P}/hypotheses/${lone.id}/details`).send({ plausible: true }).expect(200);
    r = (await get(`${P}/report`).expect(200)).body;
    expect(r.plausible).toEqual([expect.objectContaining({ title: 'Lone finding', why: 'Only one request is linked.' })]);
    expect(r.findings.map((f: { title: string }) => f.title)).not.toContain('Lone finding');
    expect(r.markdown).toContain('## Plausible risks (not demonstrated)');
    expect(r.markdown).toMatch(/Plausible risks, not demonstrated: 1/);
    // A confirmed finding cannot be a plausible risk; deciding an idea takes it off the list.
    await send('patch', `${P}/hypotheses/${findingId}/details`).send({ plausible: true }).expect(400);
    await send('post', `/api/hypotheses/${lone.id}/decision`).send({ status: 'refuted' }).expect(201);
    expect((await get(`${P}/report`).expect(200)).body.plausible).toEqual([]);
  });

  it('writes a confirmed finding up for a platform, and nothing else', async () => {
    const h1 = (await get(`${P}/report/submission/${findingId}?platform=hackerone`).expect(200)).body;
    expect(h1.markdown).toContain('**Title:** Test finding');
    expect(h1.markdown).toContain('## Supporting Material/References');
    expect(h1.markdown).toContain('```sh\ncurl -i');
    await get(`${P}/report/submission/${findingId}?platform=myspace`).expect(400);
    const other = (await send('post', `${P}/hypotheses`).send({ endpointId: (await get(`${P}/endpoints`).expect(200)).body[0].id, title: 'Unconfirmed', rationale: 'Not checked yet.', verify: ['Check it'] }).expect(201)).body;
    await get(`${P}/report/submission/${other.id}?platform=bugcrowd`).expect(404);
    const ywh = (await get(`${P}/report/submission/${findingId}?platform=yeswehack`).expect(200)).body;
    expect(ywh.markdown).toContain('## Exploitation');
    expect(ywh.fields.map((f: { label: string }) => f.label)).toEqual(expect.arrayContaining(['Title', 'Scope', 'Bug type', 'Severity']));
  });

  it('exports the report as one self-contained HTML file', async () => {
    const res = await get(`${P}/report/html`).buffer(true).parse((r, cb) => { let t = ''; r.on('data', (c: Buffer) => (t += c.toString())); r.on('end', () => cb(null, t)); }).expect(200);
    expect(res.headers['content-type']).toMatch(/^text\/html/);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="walletlab-local-report-\d{4}-\d{2}-\d{2}\.html"|attachment; filename=".*-report-.*\.html"/);
    expect(res.headers['content-security-policy']).toContain('sandbox');
    const html = res.body as string;
    expect(html).toMatch(/^<!doctype html>/);
    expect(html).toContain('<h1>Security assessment: ');
    expect(html).toContain('Test finding');
    expect(html).not.toMatch(/<script|eyJ[A-Za-z0-9_-]{10,}\.eyJ/);
  });

  it('gives the editor the pieces of a finding to insert, and keeps earlier versions of a draft', async () => {
    const sn = (await get(`${P}/report/snippets/${findingId}`).expect(200)).body as Record<string, string>;
    expect(sn.section).toMatch(/^## Test finding/);
    expect(sn.section).toContain('### Steps to reproduce');
    expect(sn.steps).toMatch(/^1\. /);
    expect(sn.request).toContain('```http');
    expect(sn.cvss).toMatch(/^\*\*Severity:\*\* high/);
    expect(sn.evidence).toBe('Demonstrated with captured requests.');
    await get(`${P}/report/snippets/nope`).expect(404);

    await send('put', `${P}/report/drafts/report?platform=report`).send({ title: 'Report', body: 'first version' }).expect(200);
    await send('put', `${P}/report/drafts/report?platform=report`).send({ title: 'Report', body: 'second version' }).expect(200);
    await send('put', `${P}/report/drafts/report?platform=report`).send({ title: 'Report', body: 'third version' }).expect(200);
    const v = (await get(`${P}/report/drafts/report/versions?platform=report`).expect(200)).body as { body: string }[];
    expect(v.map((x) => x.body).slice(0, 2)).toEqual(['second version', 'first version']);
    await send('delete', `${P}/report/drafts/report?platform=report`).expect(200);
    const after = (await get(`${P}/report/drafts/report/versions?platform=report`).expect(200)).body as { body: string }[];
    expect(after[0]!.body).toBe('third version'); // a reset keeps what it removed
  });

  it('writes a developer ticket (GitHub/GitLab or Jira) with how to check the fix', async () => {
    const gh = (await get(`${P}/report/submission/${findingId}?platform=github`).expect(200)).body as { markdown: string; fields: { label: string }[] };
    expect(gh.markdown).toContain('## How to check the fix');
    expect(gh.markdown).toMatch(/Before the fix it answered \d{3}/);
    expect(gh.fields.map((x) => x.label)).toContain('Labels');
    const jira = (await get(`${P}/report/submission/${findingId}?platform=jira`).expect(200)).body as { markdown: string };
    expect(jira.markdown).toMatch(/^h1\. /);
    expect(jira.markdown).toContain('{code');
    expect(jira.markdown).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}\.eyJ/);
  });

  it('edits a submission and the whole report in place, keeps them redacted, resets them', async () => {
    const d = (await get(`${P}/report/drafts/${findingId}?platform=intigriti`).expect(200)).body;
    expect(d).toMatchObject({ edited: false, platform: 'intigriti' });
    expect(d.checks.some((c: { level: string }) => c.level === 'block')).toBe(true); // the impact placeholder
    const body = d.body.replace(/_\(Write what an attacker could do[^)]*\)_/, 'Any user can read every other user\u2019s orders. Token used: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJGQUtFLUVYQU1QTEUifQ.FAKE-sig-EXAMPLE');
    const saved = (await send('put', `${P}/report/drafts/${findingId}?platform=intigriti`).send({ title: 'IDOR on orders', body }).expect(200)).body;
    expect(saved).toMatchObject({ edited: true, title: 'IDOR on orders' });
    expect(saved.body).toContain('Any user can read');
    expect(saved.body).not.toContain('eyJzdWIiOiJGQUtFLUVYQU1QTEUifQ');
    expect(saved.checks.some((c: { level: string }) => c.level === 'block')).toBe(false);
    expect(saved.fields.find((f: { label: string }) => f.label === 'Title').value).toBe('IDOR on orders');
    // Another platform keeps its own text.
    expect((await get(`${P}/report/drafts/${findingId}?platform=hackerone`).expect(200)).body.edited).toBe(false);
    expect((await send('delete', `${P}/report/drafts/${findingId}?platform=intigriti`).expect(200)).body.edited).toBe(false);
    const rep = (await send('put', `${P}/report/drafts/report`).send({ title: 'Assessment', body: '# Assessment\n\nEdited.' }).expect(200)).body;
    expect(rep).toMatchObject({ platform: 'report', edited: true, body: '# Assessment\n\nEdited.' });
    await send('put', `${P}/report/drafts/${findingId}?platform=intigriti`).send({ title: 1 }).expect(400);
  });

  it('moves findings between board stages, and leaves decisions to the decision', async () => {
    const eps = (await get(`${P}/endpoints`).expect(200)).body;
    const idea = (await send('post', `${P}/hypotheses`).send({ endpointId: eps[0].id, title: 'Board idea', rationale: 'To check.', verify: ['Check it'] }).expect(201)).body;
    expect((await send('patch', `${P}/hypotheses/${idea.id}/stage`).send({ stage: 'checking' }).expect(200)).body.checkingAt).toBeTruthy();
    await send('patch', `${P}/hypotheses/${idea.id}/stage`).send({ stage: 'reported' }).expect(400);
    expect((await send('patch', `${P}/hypotheses/${findingId}/stage`).send({ stage: 'reported' }).expect(200)).body.reportedAt).toBeTruthy();
    await send('patch', `${P}/hypotheses/${findingId}/stage`).send({ stage: 'checking' }).expect(400);
    await send('patch', `${P}/hypotheses/${findingId}/stage`).send({ stage: 'shipped' }).expect(400);
    // A decision ends "checking".
    const refuted = (await send('post', `/api/hypotheses/${idea.id}/decision`).send({ status: 'refuted', notes: 'Could not reproduce it.' }).expect(201)).body;
    expect(refuted.checkingAt).toBeNull();
  });

  it('keeps a masked work journal, per program and per endpoint, and puts it in the report', async () => {
    const ep = (await get(`${P}/endpoints`).expect(200)).body[0].id as string;
    const token = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIyIn0', 'FAKE-signature-EXAMPLE'].join('.');
    await send('post', `${P}/journal`).send({ text: 'Started with the wallet flows.' }).expect(201);
    const n = (await send('post', `${P}/journal`).send({ text: `Tried with token ${token}`, endpointId: ep }).expect(201)).body;
    expect(n.text).not.toContain(token);
    expect(n.text).toContain('[REDACTED:');
    await send('post', `${P}/journal`).send({ text: '' }).expect(400);
    await send('post', `${P}/journal`).send({ text: 'x', endpointId: 'nope' }).expect(404);
    expect((await get(`${P}/journal`).expect(200)).body).toHaveLength(2);
    expect((await get(`${P}/journal?endpointId=${ep}`).expect(200)).body).toHaveLength(1);
    const r = (await get(`${P}/report`).expect(200)).body;
    expect(r.journal.map((j: { text: string }) => j.text)[0]).toBe('Started with the wallet flows.');
    expect(r.markdown).toContain('## Work log');
  });

  it('keeps impact stories in the researcher\'s order and labels each step by its evidence', async () => {
    const xs = (await get(`${P}/exchanges?take=5`).expect(200)).body as { endpointId: string }[];
    const idea = (await send('post', `${P}/hypotheses`).send({ endpointId: xs[0]!.endpointId, title: 'Next step idea', rationale: 'Not tried yet.', verify: ['Try it by hand'] }).expect(201)).body.id as string;
    const lone = ((await get(`${P}/hypotheses`).expect(200)).body as { id: string; title: string }[]).find((h) => h.title === 'Lone finding')!;
    // Refuted, unknown, repeated or missing steps are refused.
    await send('post', `${P}/stories`).send({ title: 'Bad', steps: [{ hypothesisId: lone.id }] }).expect(400);
    await send('post', `${P}/stories`).send({ title: 'Bad', steps: [{ hypothesisId: 'nope' }] }).expect(404);
    await send('post', `${P}/stories`).send({ title: 'Bad', steps: [{ hypothesisId: findingId }, { hypothesisId: findingId }] }).expect(400);
    await send('post', `${P}/stories`).send({ title: 'Bad', steps: [] }).expect(400);
    const story = (await send('post', `${P}/stories`).send({ title: 'Read then reuse', summary: 'How the two combine.', steps: [{ hypothesisId: findingId, note: 'gives the data' }, { hypothesisId: idea }] }).expect(201)).body;
    expect(story.steps.map((x: { evidence: string }) => x.evidence)).toEqual(['demonstrated', 'plausible']);
    expect(story.verdict.level).toBe('partly');
    const r = (await get(`${P}/report`).expect(200)).body;
    expect(r.stories).toHaveLength(1);
    expect(r.stories[0].steps[0].findingNumber).toBe(1);
    expect(r.markdown).toContain('## Impact stories');
    expect(r.markdown).toContain('**[Demonstrated]** Test finding (finding 1)');
    expect(r.markdown).toContain('**[Plausible, not demonstrated]** Next step idea');
    // Reordered by the researcher; the labels follow the findings.
    const again = (await send('put', `${P}/stories/${story.id}`).send({ title: 'Read then reuse', steps: [{ hypothesisId: idea }, { hypothesisId: findingId }] }).expect(200)).body;
    expect(again.steps.map((x: { title: string }) => x.title)).toEqual(['Next step idea', 'Test finding']);
    expect((await get(`${P}/stories`).expect(200)).body).toHaveLength(1);
  });

  it('survives an encrypted backup and restore, pointing at the restored requests', async () => {
    const res = await send('post', `${P}/backup`).send({ passphrase: 'correct horse battery' }).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(201);
    await send('post', '/api/programs/restore').attach('file', res.body as Buffer, 'b.slbackup').field('passphrase', 'correct horse battery').field('newId', 'walletlab-copy').expect(201);
    const copy = ((await get('/api/programs/walletlab-copy/hypotheses').expect(200)).body as { id: string; title: string }[]).find((h) => h.title === 'Test finding')!;
    const ev = (await get(`/api/programs/walletlab-copy/hypotheses/${copy.id}/evidence`).expect(200)).body as { exchange: { id: string } }[];
    expect(ev).toHaveLength(2);
    expect(ev.map((e) => e.exchange.id)).not.toContain(proofId);
    await get(`/api/programs/walletlab-copy/exchanges/${ev[1]!.exchange.id}`).expect(200);
    expect((await get('/api/programs/walletlab-copy/journal').expect(200)).body).toHaveLength(2);
    const stories = (await get('/api/programs/walletlab-copy/stories').expect(200)).body as { steps: { hypothesisId: string; title: string }[] }[];
    expect(stories).toHaveLength(1);
    expect(stories[0]!.steps.map((x) => x.title)).toEqual(['Next step idea', 'Test finding']);
    expect(stories[0]!.steps[1]!.hypothesisId).toBe(copy.id);
  });

  it('removes evidence', async () => {
    const list = (await get(`${P}/hypotheses/${findingId}/evidence`).expect(200)).body;
    await send('delete', `${P}/evidence/${list[0].id}`).expect(200);
    expect((await get(`${P}/hypotheses/${findingId}/evidence`).expect(200)).body).toHaveLength(1);
  });
});

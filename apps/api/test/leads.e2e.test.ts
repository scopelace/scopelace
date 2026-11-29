import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.factory';
import { loadConfig, type AppConfig } from '../src/config';
import { migrate, signIn } from './helpers';

/* Leads from the newer tool readers, and the coverage checklist, end to end. */

const root = resolve(__dirname, '..', '..', '..');
const scope = JSON.parse(readFileSync(join(root, 'examples/scopes/shoplab.scope.json'), 'utf8')) as Record<string, unknown>;
const toolDir = join(root, 'examples/tool-results');

let dir: string;
let config: AppConfig;
let app: INestApplication;
let cookie = '';

const host = () => `127.0.0.1:${config.port}`;
const get = (p: string) => request(app.getHttpServer()).get(p).set('Host', host()).set('Cookie', cookie);
const send = (m: 'post' | 'put' | 'patch', p: string) => request(app.getHttpServer())[m](p).set('Host', host()).set('X-ScopeLace-Client', '1').set('Cookie', cookie);
const upload = (file: string, dryRun = false) =>
  send('post', `/api/programs/shoplab-local/imports${dryRun ? '?dryRun=true' : ''}`).attach('file', join(toolDir, file), file).expect(201);

interface Lead { id: string; tool: string; kind: string; title: string; severity: string; location: string; host: string | null; evidence: string[]; status: string; seen: number }
const leads = async (q = '') => (await get(`/api/programs/shoplab-local/leads${q}`).expect(200)).body as { leads: Lead[]; counts: { open: number; total: number; byKind: Record<string, { open: number; total: number }> } };

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scopelace-leads-test-'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SCOPELACE_DATA_DIR: dir,
    DATABASE_URL: `file:${join(dir, 'leads.db')}`,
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
});

afterAll(async () => {
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('leads', () => {
  it('a dry run stores nothing', async () => {
    const res = await upload('shoplab-subfinder.jsonl', true);
    expect(res.body.leads).toMatchObject({ total: 4, added: 2, outOfScope: 2 });
    expect((await leads()).counts.total).toBe(0);
  });

  it('keeps only in-scope hosts from subfinder, and counts the rest', async () => {
    const res = await upload('shoplab-subfinder.jsonl');
    expect(res.body).toMatchObject({ adapter: 'subfinder', leads: { total: 4, added: 2, outOfScope: 2, byKind: { host: 2 } } });
    expect(res.body.findings).toBeUndefined();
    const l = await leads('?kind=host');
    expect(l.leads.map((x) => x.host).sort()).toEqual(['api.shoplab.test', 'shop.shoplab.test']);
    expect(JSON.stringify(l)).not.toContain('staging.shoplab.test');
    expect(JSON.stringify(l)).not.toContain('admin.shoplab.test');
    // Importing again bumps "seen" instead of duplicating.
    const again = await upload('shoplab-subfinder.jsonl');
    expect(again.body.leads).toMatchObject({ added: 0, repeats: 2 });
    expect((await leads('?kind=host')).leads.every((x) => x.seen === 2)).toBe(true);
  });

  it('stores secrets only as fingerprints', async () => {
    const g = await upload('shoplab-gitleaks.json');
    expect(g.body.leads).toMatchObject({ added: 1 });
    const t = await upload('shoplab-trufflehog.jsonl');
    expect(t.body.leads).toMatchObject({ added: 1 });
    const s = await leads('?kind=secret');
    expect(s.leads).toHaveLength(2);
    const raw = JSON.stringify(s);
    expect(raw).not.toContain('FAKE-EXAMPLE-0123456789abcdef');
    expect(raw).not.toContain('AKIAFAKEEXAMPLE00000');
    expect(s.leads.every((x) => /^value: \[REDACTED:secret-[a-z0-9-]+:[0-9a-f]{8}\]$/.test(x.evidence[0]!))).toBe(true);
  });

  it('reads SARIF, nmap, testssl, Arjun and GraphQL into leads', async () => {
    expect((await upload('shoplab-code-scan.sarif')).body.leads).toMatchObject({ added: 2, byKind: { code: 2 } });
    // nmap found 443 and 8443 on shop.shoplab.test; the scope allows HTTPS on 443 only, so 8443 is out of scope.
    expect((await upload('shoplab-nmap.xml')).body.leads).toMatchObject({ added: 1, outOfScope: 1, byKind: { service: 1 } });
    expect((await upload('shoplab-testssl.json')).body.leads).toMatchObject({ added: 2, byKind: { tls: 2 } });
    expect((await upload('shoplab-arjun.json')).body.leads).toMatchObject({ added: 1, byKind: { parameter: 1 } });
    expect((await upload('shoplab-graphql.json')).body.leads).toMatchObject({ added: 4, byKind: { route: 4 } });
    const all = await leads();
    expect(all.counts.byKind).toMatchObject({ code: { total: 2 }, service: { total: 1 }, tls: { total: 2 }, parameter: { total: 1 }, route: { total: 4 } });
    // Most severe first.
    expect(all.leads[0]!.severity).toBe('critical');
    expect(JSON.stringify(all)).not.toContain('session=FAKE-EXAMPLE');
  });

  it('dalfox and Nikto add traffic and unverified findings', async () => {
    const d = await upload('shoplab-dalfox.json');
    expect(d.body).toMatchObject({ adapter: 'dalfox', kept: 1, findings: { added: 1 } });
    const n = await upload('shoplab-nikto.json');
    expect(n.body.findings).toMatchObject({ added: 2 });
  });

  it('URL lists become declared surface, scope-checked', async () => {
    const res = await upload('shoplab-gau.txt');
    expect(res.body.adapter).toBe('url-list');
    const diff = (await get('/api/programs/shoplab-local/surface-diff').expect(200)).body as { declared: number };
    expect(diff.declared).toBe(3);
  });

  it('a lead can be marked reviewed, with a note; bad values are refused', async () => {
    const [first] = (await leads('?kind=tls')).leads;
    await send('patch', `/api/programs/shoplab-local/leads/${first!.id}`).send({ status: 'nope' }).expect(400);
    const r = await send('patch', `/api/programs/shoplab-local/leads/${first!.id}`).send({ status: 'done', note: 'Reported with the TLS finding' }).expect(200);
    expect(r.body).toMatchObject({ status: 'done', note: 'Reported with the TLS finding' });
    expect((await leads('?kind=tls')).counts.byKind['tls']).toEqual({ open: 1, total: 2 });
    await send('patch', '/api/programs/shoplab-local/leads/missing').send({ status: 'done' }).expect(404);
  });
});

describe('coverage checklist', () => {
  interface Item { id: string; phase: string; status: string; note: string | null; ref: string | null; asvs: string[]; signal: { met: boolean; text: string } }
  const coverage = async () => (await get('/api/programs/shoplab-local/coverage').expect(200)).body as { items: Item[]; progress: { done: number; total: number; percent: number }; currentPhase: string };

  it('derives signals from what was imported', async () => {
    const c = await coverage();
    const byId = Object.fromEntries(c.items.map((i) => [i.id, i]));
    expect(byId['subdomains']!.signal).toMatchObject({ met: true, text: 'Imported: subfinder' });
    expect(byId['tls']!.signal.met).toBe(true);
    expect(byId['xss']!.signal.met).toBe(true);
    expect(byId['authn']!.signal.met).toBe(false);
    expect(byId['leads-reviewed']!.signal.text).toMatch(/still open/);
    // OWASP references: WSTG for how to test, ASVS 5.0 chapters for what it gives evidence for.
    expect(byId['authz']).toMatchObject({ ref: 'WSTG-ATHZ', asvs: ['V8'] });
    expect(byId['report']).toMatchObject({ asvs: [] });
    expect(c.progress.done).toBe(0);
    expect(c.currentPhase).toBe('Prepare');
  });

  it('saves status and notes; signals never mark items done by themselves', async () => {
    await send('put', '/api/programs/shoplab-local/coverage/scope').send({ status: 'done' }).expect(200);
    await send('put', '/api/programs/shoplab-local/coverage/lab').send({ status: 'na', note: 'Lab app on this machine' }).expect(200);
    await send('put', '/api/programs/shoplab-local/coverage/scope').send({ status: 'finished' }).expect(400);
    await send('put', '/api/programs/shoplab-local/coverage/nope').send({ status: 'done' }).expect(404);
    const c = await coverage();
    expect(c.progress).toMatchObject({ done: 1, total: c.items.length - 1 });
    expect(c.items.find((i) => i.id === 'lab')).toMatchObject({ status: 'na', note: 'Lab app on this machine' });
    expect(c.currentPhase).toBe('Recon');
  });

  it('follows who is testing: a QA checklist for QA, both lists for both', async () => {
    const P = '/api/programs/shoplab-local';
    await send('put', `${P}/focus`).send({ focus: 'qa' }).expect(200);
    const qa = (await get(`${P}/coverage`).expect(200)).body as { focus: string; phases: string[]; items: Item[]; currentPhase: string };
    expect(qa.focus).toBe('qa');
    expect(qa.phases).toEqual(['Prepare', 'Map', 'Functional', 'Contract and regression', 'Performance', 'Review and report']);
    const byId = Object.fromEntries(qa.items.map((i) => [i.id, i]));
    expect(byId['subdomains']).toBeUndefined();
    expect(byId['qa-happy']!.signal.text).toMatch(/5xx|No 5xx/);
    expect(byId['qa-errors']!.signal).toMatchObject({ met: false, text: /QA checks pack/ });
    expect(byId['qa-tested']!.signal.text).toMatch(/of \d+ marked/);
    // QA items keep their own status, and the same API takes them.
    await send('put', `${P}/coverage/qa-scope`).send({ status: 'done' }).expect(200);
    expect(((await get(`${P}/coverage`).expect(200)).body as { items: Item[] }).items.find((i) => i.id === 'qa-scope')!.status).toBe('done');

    await send('put', `${P}/focus`).send({ focus: 'both' }).expect(200);
    const both = (await get(`${P}/coverage`).expect(200)).body as { phases: string[]; items: Item[] };
    expect(both.phases).toContain('Functional');
    expect(both.phases.at(-1)).toBe('Review and report');
    expect(both.items.some((i) => i.id === 'subdomains') && both.items.some((i) => i.id === 'qa-slow')).toBe(true);
    expect(both.items.some((i) => i.id === 'qa-scope')).toBe(false);

    await send('put', `${P}/focus`).send({ focus: 'security' }).expect(200);
    const sec = (await get(`${P}/coverage`).expect(200)).body as { items: Item[] };
    expect(sec.items.some((i) => i.id.startsWith('qa-'))).toBe(false);
  });
});

describe('scope suggestions and report', () => {
  it('lists refused hosts from traffic and leads, never excluded or in-scope ones', async () => {
    const list = (await get('/api/programs/shoplab-local/scope-suggestions').expect(200)).body as { host: string; refused: number; sources: string[] }[];
    const hosts = list.map((h) => h.host);
    expect(hosts).toContain('staging.shoplab.test');
    expect(hosts).not.toContain('admin.shoplab.test');
    expect(hosts).not.toContain('api.shoplab.test');
    expect(list.find((h) => h.host === 'staging.shoplab.test')!.sources).toContain('subfinder');
  });

  it('builds a redacted report of confirmed findings with coverage notes', async () => {
    const hyps = (await get('/api/programs/shoplab-local/hypotheses').expect(200)).body as { id: string; model: string }[];
    const xss = hyps.find((h) => h.model === 'dalfox:xss-v')!;
    await send('post', `/api/hypotheses/${xss.id}/decision`).send({ status: 'confirmed', severity: 'high', notes: 'Alert fired; session cookie Bearer abcdefghijklmnop1234 seen in the request' }).expect(201);
    await send('put', '/api/programs/shoplab-local/coverage/xss').send({ status: 'done', note: 'dalfox candidate confirmed by hand' }).expect(200);
    const r = (await get('/api/programs/shoplab-local/report').expect(200)).body as { summary: { confirmed: number; bySeverity: Record<string, number> }; findings: { title: string; evidence: string }[]; markdown: string; leads: { total: number } };
    expect(r.summary).toMatchObject({ confirmed: 1, bySeverity: { high: 1 } });
    expect(r.findings[0]!.evidence).toMatch(/\[REDACTED:token:[0-9a-f]{8}\]/);
    expect(r.markdown).toContain('# Security assessment: ShopLab');
    expect(r.markdown).toContain('| Input handling | Cross-site scripting | done | WSTG-INPV-01 · ASVS V1, V3 | dalfox candidate confirmed by hand |');
    // Per ASVS chapter, as evidence of where testing looked, never as a compliance claim.
    expect(r.markdown).toContain('### OWASP ASVS 5.0 chapters');
    expect(r.markdown).toContain('| V8 Authorization | 0 of 1 |');
    expect(r.markdown).toMatch(/\| V3 Web Frontend Security \| 1 of \d+ \|/);
    expect(r.markdown).toContain('not that the application meets the standard');
    expect(r.markdown).not.toContain('abcdefghijklmnop1234');
    expect(r.leads.total).toBeGreaterThan(0);
    await send('post', '/api/programs/shoplab-local/report/exported?format=print').expect(201);
    const audit = (await get('/api/audit?limit=5').expect(200)).body as { action: string }[];
    expect(audit.map((a) => a.action)).toContain('report.exported');
  });
});


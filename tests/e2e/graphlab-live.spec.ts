import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { signIn } from './auth';
// @ts-expect-error plain ESM helper without types
import { recordGraphLab } from '../../labs/graphlab/record.mjs';

const root = join(import.meta.dirname, '..', '..');
const shots = join(root, 'docs/screenshots');
const P = '/api/programs/graphlab-live';
const headers = { 'X-ScopeLace-Client': '1' };

test.beforeEach(async ({ page }) => signIn(page));

test('GraphLab: one /graphql URL becomes one endpoint per operation; schema becomes leads', async ({ browser, page }) => {
  const out = mkdtempSync(join(tmpdir(), 'scopelace-graphlab-'));
  const files = (await recordGraphLab(browser, 'http://127.0.0.1:4399', out)) as Record<string, string>;
  const scope = JSON.parse(readFileSync(join(root, 'examples/scopes/graphlab-live.scope.json'), 'utf8'));
  scope.rules[0].ports = [4399];
  expect((await page.request.post('/api/programs', { data: scope, headers })).ok()).toBe(true);

  const seen = new Set<string>();
  for (const who of ['alice', 'bob']) {
    const up = await page.request.post(`${P}/imports`, { headers, multipart: { file: { name: `${who}.har`, mimeType: 'application/json', buffer: readFileSync(files[who]!) } } });
    expect(up.ok()).toBe(true);
    const creds = (await (await page.request.get(`${P}/credentials`)).json()) as { fingerprint: string }[];
    const mine = creds.map((c) => c.fingerprint).filter((f) => !seen.has(f));
    mine.forEach((f) => seen.add(f));
    await page.request.post(`${P}/identities`, { headers, data: { label: who === 'alice' ? 'Alice' : 'Bob', fingerprints: mine } });
  }
  const schema = await page.request.post(`${P}/imports`, { headers, multipart: { file: { name: 'graphlab-schema.json', mimeType: 'application/json', buffer: readFileSync(files.schema!) } } });
  expect(schema.ok()).toBe(true);
  expect((await schema.json()).leads.added).toBeGreaterThanOrEqual(10);

  const eps = ((await (await page.request.get(`${P}/endpoints`)).json()) as { method: string; pathTemplate: string }[]).map((e) => `${e.method} ${e.pathTemplate}`);
  for (const k of ['POST /graphql#query.invoice', 'POST /graphql#mutation.login', 'POST /graphql#mutation.updatePost', 'POST /graphql#query.introspection']) expect(eps).toContain(k);
  expect(eps).not.toContain('POST /graphql');

  const m = (await (await page.request.get(`${P}/auth-matrix`)).json()) as { rows: { endpoint: { pathTemplate: string }; flags: string[] }[] };
  expect(m.rows.find((r) => r.endpoint.pathTemplate === '/graphql#query.invoice')?.flags).toContain('shared-object'); // GL-2

  const leads = (await (await page.request.get(`${P}/leads?kind=route`)).json()) as { leads: { title: string; severity: string }[] };
  expect(leads.leads.find((l) => l.title.startsWith('mutation setUserRole'))?.severity).toBe('low'); // GL-4: never called by the app

  await page.goto('/p/graphlab-live/map');
  await expect(page.getByRole('list', { name: 'API map' }).getByText(/invoice/).first()).toBeVisible();
  await page.waitForTimeout(900);
  await page.screenshot({ path: join(shots, '27-graphlab-api-map.png') });

  await page.goto('/p/graphlab-live/scorecard');
  await page.getByLabel('Answer key file').setInputFiles(join(root, 'labs/graphlab/answer-key.json'));
  await expect(page.getByRole('group', { name: 'Endpoints reached' })).toContainText(/\d+\/6/);
});

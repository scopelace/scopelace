import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { signIn } from './auth';
// @ts-expect-error plain ESM helper without types
import { recordTeamBoard } from '../../labs/teamboard/record.mjs';

const root = join(import.meta.dirname, '..', '..');
const shots = join(root, 'docs/screenshots');
const P = '/api/programs/teamboard-live';
const headers = { 'X-ScopeLace-Client': '1' };

test.beforeEach(async ({ page }) => signIn(page));

test('TeamBoard: four real users, named by fingerprint, the matrix points at the planted bugs', async ({ browser, page }) => {
  const out = mkdtempSync(join(tmpdir(), 'scopelace-teamboard-'));
  const files = (await recordTeamBoard(browser, 'http://127.0.0.1:4299', out)) as Record<string, string>;

  const scope = JSON.parse(readFileSync(join(root, 'examples/scopes/teamboard-live.scope.json'), 'utf8'));
  scope.rules[0].ports = [4299];
  expect((await page.request.post('/api/programs', { data: scope, headers })).ok()).toBe(true);

  // Import one user at a time; the credential that appears is that user's.
  const seen = new Set<string>();
  for (const [who, file] of Object.entries(files)) {
    const up = await page.request.post(`${P}/imports`, { headers, multipart: { file: { name: `${who}.har`, mimeType: 'application/json', buffer: readFileSync(file) } } });
    expect(up.ok()).toBe(true);
    const creds = (await (await page.request.get(`${P}/credentials`)).json()) as { fingerprint: string; kind: string }[];
    const mine = creds.filter((c) => !seen.has(c.fingerprint)).map((c) => c.fingerprint);
    mine.forEach((f) => seen.add(f));
    expect(mine.length).toBeGreaterThan(0);
    const label = who[0]!.toUpperCase() + who.slice(1);
    expect((await page.request.post(`${P}/identities`, { headers, data: { label, fingerprints: mine } })).ok()).toBe(true);
  }

  // Prefixed IDs (ws-101, u-201) group into one endpoint each.
  const eps = (await (await page.request.get(`${P}/endpoints`)).json()) as { method: string; pathTemplate: string }[];
  const keys = eps.map((e) => `${e.method} ${e.pathTemplate}`);
  expect(keys).toContain('GET /api/workspaces/{id}/tasks/{id}');
  expect(keys).toContain('GET /api/users/{id}');

  const m = (await (await page.request.get(`${P}/auth-matrix`)).json()) as { rows: { endpoint: { method: string; pathTemplate: string }; flags: string[] }[] };
  const flags = (k: string) => m.rows.find((r) => `${r.endpoint.method} ${r.endpoint.pathTemplate}` === k)?.flags ?? [];
  expect(flags('GET /api/workspaces/{id}/tasks/{id}')).toContain('shared-object'); // TB-1
  expect(flags('GET /api/users/{id}')).toContain('shared-object'); // TB-5
  expect(flags('PATCH /api/tasks/{id}')).toContain('one-user-only'); // TB-3: replay as Dave

  await page.goto('/p/teamboard-live/access');
  await expect(page.getByRole('columnheader', { name: 'Dave' })).toBeVisible();
  await expect(page.getByText('several users on object route').first()).toBeVisible();
  await page.screenshot({ path: join(shots, '25-teamboard-access-matrix.png'), fullPage: true });

  await page.goto('/p/teamboard-live/map');
  // Each row shows a dot per test user that called it.
  await expect(page.getByRole('list', { name: 'API map' }).getByLabel(/^Called by /).first()).toBeVisible();
  await page.waitForTimeout(900);
  await page.screenshot({ path: join(shots, '26-teamboard-api-map-roles.png') });

  await page.goto('/p/teamboard-live/scorecard');
  await page.getByLabel('Answer key file').setInputFiles(join(root, 'labs/teamboard/answer-key.json'));
  await expect(page.getByRole('group', { name: 'Endpoints reached' })).toContainText(/\d+\/6/);
});

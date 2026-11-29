import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { navTo, signIn } from './auth';
// @ts-expect-error plain ESM helper without types
import { recordShopLab } from '../../labs/shoplab/record.mjs';

const root = join(import.meta.dirname, '..', '..');
const shots = join(root, 'docs/screenshots');

test.beforeEach(async ({ page }) => signIn(page));

test('live lab: record two users in a real browser, import, triage, score', async ({ browser, page }) => {
  const out = mkdtempSync(join(tmpdir(), 'scopelace-shoplab-'));
  const files = (await recordShopLab(browser, 'http://127.0.0.1:4199', out)) as { alice: string; bob: string };

  const scope = JSON.parse(readFileSync(join(root, 'examples/scopes/shoplab-live.scope.json'), 'utf8'));
  scope.rules[0].ports = [4199];
  await page.request.post('/api/programs', { data: scope, headers: { 'X-ScopeLace-Client': '1' } });

  const nav = (name: string) => ({ click: () => navTo(page, name) });
  await page.goto('/p/shoplab-live/import');
  for (const f of [files.alice, files.bob]) {
    await page.getByLabel('Traffic file').setInputFiles(f);
    await page.getByRole('button', { name: /^Import \d+ requests$/ }).click();
    await expect(page.getByRole('group', { name: 'Kept' })).toBeVisible();
  }
  await nav('Overview').click();
  await expect(page.getByText('Not in any include rule').or(page.getByText('Excluded by a rule')).first()).toBeVisible();

  await nav('AI Operations').click();
  await page.getByRole('button', { name: 'Triage all endpoints' }).click();
  await expect(page.getByText(/Queued \d+ jobs on qwen3:8b/)).toBeVisible();
  await expect
    .poll(async () => {
      const jobs = (await (await page.request.get('/api/programs/shoplab-live/ai/jobs')).json()) as { status: string }[];
      return jobs.length > 0 && jobs.every((j) => j.status === 'done');
    }, { timeout: 90_000 })
    .toBe(true);

  await nav('Scorecard').click();
  await page.getByLabel('Answer key file').setInputFiles(join(root, 'labs/shoplab/answer-key.json'));
  await expect(page.getByRole('group', { name: 'Endpoints reached' })).toContainText('4/4');
  await expect(page.getByRole('row', { name: /SL-1/ }).getByLabel('Detected: yes')).toBeVisible();
  await page.screenshot({ path: join(shots, '12-scorecard-hidden.png'), fullPage: true });
  await page.getByRole('button', { name: 'Reveal answers' }).click();
  await expect(page.getByText('IDOR: any user can read any order')).toBeVisible();
});

test('operations: authorization matrix on two real identities, explain mode', async ({ page }) => {
  const nav = (name: string) => ({ click: () => navTo(page, name) });
  await page.goto('/p/shoplab-live/overview');
  await nav('Operations').click();
  await page.getByLabel('Operation name').fill('Lab week 1');
  await page.getByLabel('Objective').fill('Passive review of Alice and Bob sessions');
  await page.getByRole('button', { name: 'Create' }).click();
  await page.getByRole('link', { name: /Lab week 1/ }).click();

  await page.getByRole('article', { name: 'Module Authorization matrix' }).getByRole('button', { name: 'Run' }).click();
  const matrix = page.getByRole('table', { name: 'auth-matrix table' });
  await expect(matrix).toBeVisible();
  await expect(matrix.getByRole('columnheader')).toHaveCount(4);
  await expect(page.getByText('Several identities read GET /api/orders/{id}')).toBeVisible();
  await page.screenshot({ path: join(shots, '13-auth-matrix.png'), fullPage: true });
  const obs = page.getByRole('listitem').filter({ hasText: 'Several identities read GET /api/orders/{id}' });
  await obs.getByRole('button', { name: 'Add as hypothesis' }).click();
  await expect(page.getByText('Added to Findings as an unverified hypothesis.')).toBeVisible();

  await page.getByRole('article', { name: 'Module Cookie flags' }).getByRole('button', { name: 'Run' }).click();
  await expect(page.getByText('Cookie "session" may be sent over HTTP (no Secure)').or(page.getByText(/All cookies seen carry/)).first()).toBeVisible();

  await nav('Traffic Explorer').click();
  await page.getByRole('row', { name: /\/api\/login/ }).first().click();
  await page.getByLabel('Explain this request').check();
  await expect(page.getByText(/The server asks the browser to store a cookie/)).toBeVisible();
  await page.screenshot({ path: join(shots, '14-explain-mode.png'), fullPage: true });
});

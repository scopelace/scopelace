import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { signIn } from './auth';
// @ts-expect-error plain ESM helper without types
import { recordWalletLab } from '../../labs/walletlab/record.mjs';

const root = join(import.meta.dirname, '..', '..');
const shots = join(root, 'docs/screenshots');
const headers = { 'X-ScopeLace-Client': '1' };

test.beforeEach(async ({ page }) => signIn(page));

test('WalletLab: live recording imports, and Test Next ranks the money-moving endpoints', async ({ browser, page }) => {
  const out = mkdtempSync(join(tmpdir(), 'scopelace-walletlab-'));
  const files = (await recordWalletLab(browser, 'http://127.0.0.1:4499', out)) as Record<string, string>;
  const scope = JSON.parse(readFileSync(join(root, 'examples/scopes/walletlab-live.scope.json'), 'utf8'));
  scope.rules[0].ports = [4499];
  expect((await page.request.post('/api/programs', { data: scope, headers })).ok()).toBe(true);
  for (const f of [files.alice!, files.bob!]) {
    const up = await page.request.post('/api/programs/walletlab-live/imports', { headers, multipart: { file: { name: 'w.har', mimeType: 'application/json', buffer: readFileSync(f) } } });
    expect(up.ok()).toBe(true);
  }
  const eps = ((await (await page.request.get('/api/programs/walletlab-live/endpoints')).json()) as { method: string; pathTemplate: string }[]).map((e) => `${e.method} ${e.pathTemplate}`);
  for (const k of ['POST /api/transfers', 'POST /api/withdrawals', 'POST /api/exchange', 'POST /api/subscriptions', 'GET /api/transactions/{id}']) expect(eps).toContain(k);
  const q = (await (await page.request.get('/api/programs/walletlab-live/test-next')).json()) as { queue: { method: string; pathTemplate: string; reasons: string[] }[] };
  const sub = q.queue.find((e) => e.pathTemplate === '/api/subscriptions');
  expect(sub?.reasons).toEqual(expect.arrayContaining(['POST changes state']));
});

test('pre-recorded labs: one click to a ready program', async ({ page }) => {
  await page.goto('/new');
  const card = page.locator('li').filter({ hasText: 'WalletLab' });
  await expect(card).toBeVisible();
  await page.screenshot({ path: join(shots, '28-welcome-labs.png'), fullPage: true });
  await card.getByRole('button', { name: 'Load WalletLab' }).click();
  await expect(page).toHaveURL(/\/p\/walletlab-demo\/access/);
  await expect(page.getByRole('columnheader', { name: 'Alice' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Bob' })).toBeVisible();
  await page.goto('/new');
  await expect(page.locator('li').filter({ hasText: 'WalletLab' }).getByRole('button', { name: 'Open' })).toBeVisible();
});

test('watch rules: the local model drafts a rule, it is tested, saved and runs', async ({ page }) => {
  const r = await page.request.post('/api/labs/walletlab/load', { headers: { 'X-ScopeLace-Client': '1' } });
  expect([201, 409]).toContain(r.status());
  await page.goto('/p/walletlab-demo/rules');
  await page.getByLabel('Describe a rule').fill('Requests where the client sends a price');
  await page.getByRole('button', { name: 'Draft with local AI' }).click();
  await expect(page.getByLabel('Rule name')).toHaveValue('Client sends the price');
  await expect(page.getByText(/Tested on \d+ stored items: 1 match/)).toBeVisible();
  await page.getByRole('button', { name: 'Save and watch' }).click();
  await expect(page.getByRole('switch', { name: 'Rule Client sends the price on' })).toBeChecked();
  await expect(page.getByText('/api/subscriptions').first()).toBeVisible();
  await page.getByRole('button', { name: 'SQL errors' }).or(page.getByRole('button', { name: /Stack trace/ })).first().click();
  await expect(page.getByLabel('Rule name')).toHaveValue(/Stack trace/);
  await page.getByRole('button', { name: 'Test on stored traffic' }).click();
  await expect(page.getByText(/Tested on \d+ stored/)).toBeVisible();
  await page.screenshot({ path: join(shots, '29-watch-rules.png'), fullPage: true });
});

test('interface: appearance, cockpit, collapsible sidebar, docked graph details', async ({ page }) => {
  const r = await page.request.post('/api/labs/teamboard/load', { headers: { 'X-ScopeLace-Client': '1' } });
  expect([201, 409]).toContain(r.status());
  await page.goto('/p/teamboard-demo/settings');
  await page.getByRole('radio', { name: 'Violet' }).click();
  const accent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--color-accent').trim());
  expect(accent).toBe('#a78bfa');
  await page.getByRole('radio', { name: 'Midnight' }).click();
  await page.screenshot({ path: join(shots, '30-appearance.png'), fullPage: true });
  await page.getByRole('radio', { name: 'Compact' }).click();
  expect(await page.evaluate(() => document.documentElement.dataset.density)).toBe('compact');
  await page.getByRole('button', { name: 'Default' }).click();

  await page.goto('/p/teamboard-demo/overview');
  const next = page.getByRole('region', { name: 'Next up' });
  await expect(next.getByRole('link', { name: /Access-matrix hints/ })).toBeVisible();
  await expect(next.locator('ol li').first()).toBeVisible();
  await page.screenshot({ path: join(shots, '31-overview-cockpit.png'), fullPage: true });

  const nav = page.getByRole('navigation', { name: 'Workspaces' });
  await nav.getByRole('button', { name: 'Deliver' }).click();
  await expect(nav.getByRole('link', { name: 'Findings', exact: true })).toHaveCount(0);
  await nav.getByRole('button', { name: 'Deliver' }).click();
  await expect(page.getByLabel('Background work')).toContainText('inbox');

  await page.goto('/p/teamboard-demo/map');
  // A row of a resource card selects its endpoint; its details sit beside the cards, not over them.
  const cards = page.getByRole('list', { name: 'API map' });
  await cards.locator('li button[aria-pressed]').first().click();
  const details = page.getByRole('region', { name: 'Selected endpoint', exact: true });
  await expect(details).toBeVisible();
  const g = (await cards.boundingBox())!;
  const d = (await details.boundingBox())!;
  expect(d.x).toBeGreaterThanOrEqual(g.x + g.width - 2);
  await page.screenshot({ path: join(shots, '32-map-docked-details.png') });
});

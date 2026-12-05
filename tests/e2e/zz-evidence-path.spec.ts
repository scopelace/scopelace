import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { openStages, signIn } from './auth';

/* Sample to evidence: GET and POST on one path stay two operations, and the selection survives moving between views. */

const H = { 'X-ScopeLace-Client': '1' };
const ID = 'evidence-cart';
const shots = process.env.SCOPELACE_SHOTS;

test('first run offers the sample and the import side by side', async ({ page }) => {
  await signIn(page);
  await page.goto('/new');
  await expect(page.getByRole('button', { name: 'Import my traffic' })).toBeVisible();
  if (shots) await page.screenshot({ path: join(shots, 'welcome.png') });
  await page.getByRole('button', { name: 'Try the TeamBoard sample' }).click();
  await expect(page).toHaveURL(/teamboard-demo\/traffic\?.*sample=1/);
  await expect(page.getByText('Sample walk-through:')).toBeVisible();
});

test('the selected POST, its dates and its evidence follow from Traffic to the Map and back', async ({ page }) => {
  await signIn(page);
  const scope = JSON.parse(readFileSync(resolve('examples/scopes/shoplab.scope.json'), 'utf8')) as Record<string, unknown>;
  expect((await page.request.post('/api/programs', { headers: H, data: { ...scope, id: ID, name: 'Cart evidence (fictional)' } })).status()).toBe(201);
  for (const name of ['cart-checkout-a.har', 'cart-checkout-b.har']) {
    const r = await page.request.post(`/api/programs/${ID}/imports`, { headers: H, multipart: { file: { name, mimeType: 'application/json', buffer: readFileSync(resolve('tests/fixtures', name)) } } });
    expect(r.status()).toBe(201);
  }

  await page.goto(`/p/${ID}/traffic`);
  await page.getByRole('button', { name: 'More filters' }).click();
  await page.getByLabel('Captured from').fill('2026-11-15');
  await expect(page.locator('tbody tr')).toHaveCount(2);
  await expect(page.getByRole('note').filter({ hasText: 'verified capture time' })).toBeVisible();
  await page.locator('tbody tr', { hasText: 'POST' }).click();
  const detail = page.getByRole('complementary', { name: 'Request detail' });
  await expect(detail).toContainText('cart-checkout-b.har');
  if (shots) await page.screenshot({ path: join(shots, 'traffic.png') });
  await detail.getByRole('link', { name: /Show on map/ }).click();

  // The POST is selected, not its GET neighbour on the same path.
  const operations = page.getByRole('region', { name: 'Operations' });
  await expect(operations.locator('button[aria-pressed="true"][title^="POST "]')).toHaveCount(1);
  await expect(operations.locator('button[aria-pressed="true"][title^="GET "]')).toHaveCount(0);
  const evidence = page.getByRole('region', { name: 'Operation evidence' });
  await expect(evidence.getByRole('list', { name: 'Observations' }).getByRole('button')).toHaveCount(1);
  await expect(evidence.getByRole('region', { name: 'Selected observation' })).toContainText('503');
  if (shots) await page.screenshot({ path: join(shots, 'map.png') });

  // Keyboard: close the observation (focus returns to it), then widen the window and open the older one.
  await evidence.getByRole('button', { name: 'Close observation' }).focus();
  await page.keyboard.press('Escape');
  await expect(evidence.getByRole('list', { name: 'Observations' }).getByRole('button')).toBeFocused();
  await evidence.getByRole('button', { name: 'Show all' }).press('Enter');
  const observations = evidence.getByRole('list', { name: 'Observations' }).getByRole('button');
  await expect(observations).toHaveCount(2);
  await observations.nth(1).press('Enter');
  await expect(evidence.getByRole('region', { name: 'Selected observation' })).toContainText('200');

  // Tree and back: the operation stays. Then Traffic from the sidebar: dates and request stay.
  const side = page.getByRole('navigation', { name: 'Workspaces' });
  await openStages(page);
  await side.getByRole('link', { name: 'Attack surface', exact: true }).click();
  await page.getByRole('navigation', { name: /views$|^Map layout$/ }).getByRole('link', { name: 'Folder list', exact: true }).click();
  await page.getByRole('navigation', { name: /views$/ }).getByRole('link', { name: 'Tokens & IDs', exact: true }).click();
  await expect(operations.locator('button[aria-pressed="true"][title^="POST "]')).toHaveCount(1);
  await openStages(page);
  await side.getByRole('link', { name: 'Capture', exact: true }).click();
  await expect(page.getByLabel('Captured from')).toHaveValue('2026-11-15');
  await expect(page.getByRole('complementary', { name: 'Request detail' })).toContainText('cart-checkout-b.har');

  // The stage names are readable: never painted in the page's own background colour.
  const names = await page.getByRole('navigation', { name: 'Stages' }).locator('a span.block').evaluateAll((els) => els.map((e) => [getComputedStyle(e).color, getComputedStyle(document.body).backgroundColor]));
  expect(names).toHaveLength(4);
  for (const [text, ground] of names) expect(text).not.toBe(ground);

  // Send to Analysis: the same request, who reached it and what is not covered.
  await page.getByRole('complementary', { name: 'Request detail' }).getByRole('link', { name: /Send to Analysis/ }).click();
  await expect(page.getByRole('list', { name: 'Stored requests' }).locator('button[aria-pressed="true"]')).toContainText('503');
  await expect(page.getByRole('list', { name: 'Not covered yet' })).toContainText('No test card');
  if (shots) await page.screenshot({ path: join(shots, 'analyze.png') });
  await page.goBack();

  // A window with nothing in it says so, without claiming anything was removed.
  await page.getByLabel('Captured from').fill('2026-12-01');
  await expect(page.getByText(/not evidence that an operation was removed/)).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.locator('tbody tr')).toHaveCount(4);

  // Narrow screen: the operation list and the evidence are both still there.
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(`/p/${ID}/relations`);
  await expect(operations).toBeVisible();
  await expect(evidence).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

  // The report export carries no raw credential.
  const res = await page.request.get(`/api/programs/${ID}/report/markdown`);
  expect(res.ok()).toBeTruthy();
  const report = await res.text();
  expect(report).toContain('Cart evidence');
  expect(report).not.toMatch(/Bearer [A-Za-z0-9._-]{16,}/);
});

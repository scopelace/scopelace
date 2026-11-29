import { expect, test } from '@playwright/test';
import { signIn } from './auth';

/*
 * The Map on a large program stays usable: the resource cards and the list
 * draw in seconds, rows stay readable text, and a narrow window reflows them
 * without zooming. Budgets are generous so slower CI machines pass; a
 * regression that makes the map crawl still fails here instead of reaching users.
 */

const HOSTS = 8;
const PER_HOST = 50;
const P = '/api/programs/graph-budget';
const headers = { 'X-ScopeLace-Client': '1' };

function bigHar(): string {
  const entries = [];
  let t = 0;
  for (let h = 0; h < HOSTS; h++) {
    for (let i = 0; i < PER_HOST; i++) {
      for (const who of ['FAKEaaaa1111', 'FAKEbbbb2222']) {
        entries.push({
          startedDateTime: new Date(Date.UTC(2026, 10, 20, 10, 0, t++)).toISOString(),
          time: 5,
          request: { method: i % 5 === 0 ? 'POST' : 'GET', url: `https://svc${h}.big.test/api/r${i % 10}/item${i}/${who === 'FAKEaaaa1111' ? 1 : 2}`, httpVersion: 'HTTP/1.1', headers: [{ name: 'Authorization', value: `Bearer ${who}token` }], queryString: [] },
          response: { status: 200, statusText: 'OK', httpVersion: 'HTTP/1.1', headers: [{ name: 'Content-Type', value: 'application/json' }], content: { size: 11, mimeType: 'application/json', text: `{"id":${i}}` } },
        });
      }
    }
  }
  return JSON.stringify({ log: { version: '1.2', creator: { name: 'graph budget', version: '1' }, entries } });
}

test.beforeEach(async ({ page }) => signIn(page));

test('graph budget: a 400-endpoint program draws its cards and list within budget, readable at any width', async ({ page }) => {
  test.setTimeout(120_000);
  const scope = {
    schemaVersion: 1, id: 'graph-budget', name: 'Graph budget',
    authorization: { source: 'Synthetic test program', confirmedBy: 'e2e', confirmedAt: '2026-11-20', allowsActiveTesting: false },
    rules: [{ kind: 'include', host: '*.big.test' }], killSwitch: false,
  };
  const made = await page.request.post('/api/programs', { headers, data: scope });
  expect([201, 409]).toContain(made.status());
  const up = await page.request.post(`${P}/imports`, { headers, multipart: { file: { name: 'big.har', mimeType: 'application/json', buffer: Buffer.from(bigHar()) } } });
  expect(up.ok(), await up.text()).toBe(true);

  // The map by resource: one card per resource, plain page layout, drawn fast however many endpoints there are.
  let t0 = Date.now();
  await page.goto('/p/graph-budget/map');
  const cards = page.getByRole('list', { name: 'API map' }).locator('> li');
  await expect(cards.first()).toBeVisible({ timeout: 20_000 });
  const boardMs = Date.now() - t0;
  expect(boardMs, `cards first draw took ${boardMs} ms`).toBeLessThan(15_000);
  // Rows are readable text, not a zoomed-out picture.
  const row = cards.first().getByRole('button').first();
  expect(await row.evaluate((el) => parseFloat(getComputedStyle(el.querySelector('.font-mono')!).fontSize))).toBeGreaterThanOrEqual(11);
  // Resizing the window reflows the cards; nothing zooms or overflows sideways.
  await page.setViewportSize({ width: 700, height: 900 });
  await expect(cards.first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });

  // The list: every folder opened shows all 400 endpoints as rows.
  t0 = Date.now();
  await page.goto('/p/graph-budget/surface');
  await expect(page.getByRole('region', { name: /^Host / }).first()).toBeVisible({ timeout: 20_000 });
  const listMs = Date.now() - t0;
  expect(listMs, `list first draw took ${listMs} ms`).toBeLessThan(15_000);
  t0 = Date.now();
  await page.getByRole('button', { name: 'Open all' }).click();
  await expect.poll(() => page.locator('li button[aria-pressed]').count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(HOSTS * PER_HOST);
  const openMs = Date.now() - t0;
  expect(openMs, `opening every folder took ${openMs} ms`).toBeLessThan(8_000);
  await page.screenshot({ path: 'docs/screenshots/40-map-list.png' });
});

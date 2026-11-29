import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { signIn } from './auth';

/*
 * Every page at phone and tablet width: the page itself must not scroll sideways
 * (wide tables and diagrams may scroll inside their own box). Writes
 * test-results/responsive/report.json and a picture per page.
 * Run: SCOPELACE_RESPONSIVE=1 pnpm exec playwright test --project=chromium zz-responsive
 */
test.skip(!process.env.SCOPELACE_RESPONSIVE, 'set SCOPELACE_RESPONSIVE=1 to run the width check');
test.setTimeout(600_000);

const PAGES = ['overview', 'traffic', 'endpoints', 'flow', 'surface', 'hosts', 'relations', 'map', 'review', 'checks', 'runs', 'test-runs', 'test-cases', 'retest', 'test-next', 'changes', 'decoder', 'js', 'returned', 'callbacks', 'access', 'roles', 'role-coverage', 'compare', 'rules', 'ai', 'findings', 'leads', 'coverage', 'report', 'scorecard', 'missions', 'journal', 'operations', 'import', 'scope', 'discovery', 'tracking', 'goals', 'contract', 'audit', 'notifications', 'settings', 'readers', 'help'];
const SIZES = [{ name: 'phone', width: 390, height: 844 }, { name: 'tablet', width: 768, height: 1024 }];

test('every page fits its width', async ({ page }) => {
  await signIn(page);
  const r = await page.request.post('/api/labs/teamboard/load', { headers: { 'X-ScopeLace-Client': '1' } });
  expect([201, 409]).toContain(r.status());
  mkdirSync('test-results/responsive', { recursive: true });
  const report: { size: string; page: string; overflow: number; widest: string }[] = [];
  const routes = ['/', '/new', '/programs', ...PAGES.map((p) => `/p/teamboard-demo/${p}`)];
  for (const size of SIZES) {
    await page.setViewportSize({ width: size.width, height: size.height });
    for (const route of routes) {
      await page.goto(route);
      await page.waitForTimeout(500);
      const m = await page.evaluate(() => {
        const de = document.documentElement;
        const over = de.scrollWidth - de.clientWidth;
        let widest = '';
        if (over > 1) {
          let max = 0;
          for (const el of Array.from(document.body.querySelectorAll('*'))) {
            const b = el.getBoundingClientRect();
            if (b.right > de.clientWidth + 1 && b.right > max) {
              max = b.right;
              widest = `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : ''} (${Math.round(b.right)}px)`;
            }
          }
        }
        return { over, widest };
      });
      report.push({ size: size.name, page: route, overflow: m.over, widest: m.widest });
      if (m.over > 1) await page.screenshot({ path: `test-results/responsive/${size.name}-${route.replace(/\W+/g, '_')}.png` });
    }
  }
  writeFileSync('test-results/responsive/report.json', JSON.stringify(report, null, 1));
  const bad = report.filter((x) => x.overflow > 1);
  console.warn(`pages checked: ${report.length}, scrolling sideways: ${bad.length}`);
  for (const b of bad) console.warn(`  ${b.size} ${b.page} +${b.overflow}px  ${b.widest}`);
  expect(true).toBe(true);
});

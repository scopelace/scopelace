import { expect, test } from '@playwright/test';
import { signIn } from './auth';

/*
 * Every control on every page has a name a screen reader can say: buttons,
 * links, inputs, selects and text areas. Icons alone are not names.
 */

const PAGES = ['overview', 'scope', 'discovery', 'import', 'traffic', 'endpoints', 'contract', 'js', 'hosts', 'treemap', 'map', 'relations', 'flow', 'surface', 'review', 'checks', 'checks?role=qa', 'test-next', 'changes', 'access', 'roles', 'role-coverage', 'timeline', 'returned', 'runs', 'compare', 'decoder', 'callbacks', 'rules', 'operations', 'ai', 'findings', 'leads', 'goals', 'tracking', 'retest', 'cards', 'workflows', 'test-cases', 'report', 'test-runs', 'journal', 'coverage', 'missions', 'scorecard', 'notifications', 'settings', 'readers', 'audit', 'help'];

test.beforeEach(async ({ page }) => signIn(page));

test('accessibility: every control on every page has a name', async ({ page }) => {
  test.setTimeout(180_000);
  const problems: string[] = [];
  for (const p of PAGES) {
    await page.goto(`/p/shoplab-local/${p}`);
    await page.waitForLoadState('networkidle');
    const found = await page.evaluate(() => {
      const name = (el: Element): string => {
        const h = el as HTMLElement;
        const aria = h.getAttribute('aria-label') ?? '';
        const by = (h.getAttribute('aria-labelledby') ?? '').split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
        const title = h.getAttribute('title') ?? '';
        const text = h.textContent ?? '';
        const labels = 'labels' in h ? [...((h as HTMLInputElement).labels ?? [])].map((l) => l.textContent ?? '').join(' ') : '';
        const ph = h.getAttribute('placeholder') ?? '';
        const alt = [...h.querySelectorAll('img[alt]')].map((i) => i.getAttribute('alt')).join(' ');
        return `${aria} ${by} ${title} ${text} ${labels} ${ph} ${alt}`.trim();
      };
      const out: string[] = [];
      for (const el of document.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=radio]')) {
        const h = el as HTMLElement;
        if (h.closest('[aria-hidden=true], .react-flow__minimap, .react-flow__attribution') || h.offsetParent === null) continue;
        if (!name(el)) out.push(`${el.tagName.toLowerCase()}${h.className ? `.${String(h.className).split(' ').slice(0, 3).join('.')}` : ''}`);
      }
      return [...new Set(out)];
    });
    for (const f of found) problems.push(`${p}: ${f}`);
  }
  expect(problems, problems.join('\n')).toEqual([]);
});

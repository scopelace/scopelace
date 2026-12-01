import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { signIn } from './auth';

/*
 * Clean screenshots for the README front page, in the launch look (cyan on the
 * black "Carbon" surface), from the built-in practice labs. No captions, no
 * real data. Run: pnpm demo:stills   (writes docs/screenshots/launch/*.png)
 */

test.skip(!process.env.SCOPELACE_STILLS, 'set SCOPELACE_STILLS=1 (pnpm demo:stills) to take the README screenshots');
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
test.setTimeout(240_000);
test.beforeEach(async ({ page }) => {
  page.setDefaultTimeout(8000);
  await page.addInitScript(() => {
    try {
      localStorage.setItem('scopelace.appearance', JSON.stringify({ accent: 'signal', custom: '#ff7a59', surface: 'carbon', density: 'comfortable', motion: 'reduced', palette: 'standard', scale: 'normal' }));
    } catch { /* storage unavailable */ }
  });
});

const OUT = resolve('docs/screenshots/launch');
const H = { 'X-ScopeLace-Client': '1' };
const samples = (f: string) => resolve('examples/tool-results', f);
const settle = (page: Page, ms = 1800) => page.waitForTimeout(ms);
const shot = async (page: Page, name: string) => {
  mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: join(OUT, `${name}.png`) });
};
const loadLab = async (page: Page, lab: string) => {
  const r = await page.request.post(`/api/labs/${lab}/load`, { headers: H });
  expect([201, 409]).toContain(r.status());
};
async function drop(program: string, files: string[]) {
  const dir = join(process.env.E2E_DATA_DIR ?? '', 'inbox', program);
  mkdirSync(dir, { recursive: true });
  for (const f of files) writeFileSync(join(dir, f.split('/').pop()!), readFileSync(samples(f)));
}
async function waitForLeads(page: Page, program: string, query: string, atLeast: number) {
  await expect.poll(async () => {
    const r = await page.request.get(`/api/programs/${program}/leads${query}`);
    const body = (await r.json()) as { leads?: unknown[] } | unknown[];
    return Array.isArray(body) ? body.length : (body.leads?.length ?? 0);
  }, { timeout: 60_000, intervals: [1000] }).toBeGreaterThanOrEqual(atLeast);
}

test('README screenshots', async ({ page }) => {
  await signIn(page);
  await loadLab(page, 'teamboard');
  await loadLab(page, 'shoplab');
  const P = '/p/teamboard-demo';
  const A = '/api/programs/teamboard-demo';

  // 1. Every endpoint as a flow.
  await page.goto(`${P}/flow`);
  await settle(page, 2500);
  await shot(page, '01-flow');

  // 2. Tokens and IDs, full screen.
  await page.goto(`${P}/relations`);
  await settle(page);
  try { await page.getByRole('button', { name: 'Full screen' }).click(); await settle(page, 2000); } catch { /* the page differs a little */ }
  await shot(page, '02-tokens-and-ids');
  try { await page.keyboard.press('Escape'); } catch { /* nothing to close */ }

  // 3. Access Matrix.
  await page.goto(`${P}/access`);
  await settle(page, 2200);
  await shot(page, '03-access-matrix');

  // 4. A finding with its proof.
  const eps = (await (await page.request.get(`${A}/endpoints`)).json()) as { id: string }[];
  let findingId = '';
  for (const e of eps) {
    const pairs = (await (await page.request.get(`${A}/endpoints/${e.id}/user-pairs`)).json()) as { baseline: { id: string }; other: { id: string; status: number } }[];
    const p = pairs.find((x) => x.other.status < 300);
    if (!p) continue;
    const f = await page.request.post(`${A}/endpoints/${e.id}/user-pairs/finding`, { headers: H, data: { baselineId: p.baseline.id, proofId: p.other.id } });
    if (!f.ok()) continue;
    findingId = ((await f.json()) as { id: string }).id;
    await page.request.post(`/api/hypotheses/${findingId}/decision`, { headers: H, data: { status: 'confirmed', severity: 'high', notes: 'Reproduced with two test accounts from different workspaces.' } });
    break;
  }
  if (findingId) {
    await page.goto(`${P}/findings?view=list&open=${findingId}`);
    await settle(page);
    try { await page.getByRole('region', { name: 'Proof view' }).scrollIntoViewIfNeeded(); } catch { /* stays at the top */ }
    await settle(page, 1200);
    await shot(page, '04-proof');
  }

  // 5. Tool results become leads.
  await drop('shoplab-demo', ['shoplab-trivy.json', 'shoplab-checkov.json', 'shoplab-tfsec.json', 'shoplab-prowler.ocsf.json', 'shoplab-scoutsuite.js', 'shoplab-kics.json']);
  await waitForLeads(page, 'shoplab-demo', '', 4);
  await page.goto('/p/shoplab-demo/leads');
  await settle(page, 2200);
  await shot(page, '05-leads');
  await waitForLeads(page, 'shoplab-demo', '?kind=cloud', 2);
  await page.goto('/p/shoplab-demo/leads?kind=cloud');
  await settle(page, 2200);
  await shot(page, '06-cloud-leads');

  // 8 to 10. Scope, what to test next, the report.
  await page.goto('/p/shoplab-demo/scope');
  await settle(page, 2200);
  await shot(page, '08-scope');
  await page.goto(`${P}/test-next`);
  await settle(page, 2200);
  await shot(page, '09-test-next');
  await page.goto(`${P}/report`);
  await settle(page, 2200);
  await shot(page, '10-report');

  // 7. QA mode: the same engine with a short menu and QA words.
  await page.request.put(`${A}/focus`, { headers: H, data: { focus: 'qa' } });
  try {
    await page.goto(`${P}/overview`);
    await settle(page, 2200);
    await shot(page, '07-qa-mode');
  } finally {
    await page.request.put(`${A}/focus`, { headers: H, data: { focus: 'security' } });
  }
});

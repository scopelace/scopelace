import { copyFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { E2E_USER, signIn } from './auth';

/*
 * The demo video (about 2½ minutes), recorded from the real app on the
 * built-in TeamBoard lab, scene by scene.
 * Run: pnpm demo:video (writes docs/demo/scopelace-demo.webm).
 */

test.skip(!process.env.SCOPELACE_DEMO, 'set SCOPELACE_DEMO=1 (pnpm demo:video) to record the demo');
test.use({ video: { mode: 'on', size: { width: 1440, height: 900 } }, viewport: { width: 1440, height: 900 } });
test.setTimeout(300_000);

const pause = (page: Page, ms = 1800) => page.waitForTimeout(ms);
/** With SCOPELACE_DEMO_FRAMES=<folder>, a still of each scene, to check a recording without video tools. */
const frame = async (page: Page, name: string) => {
  const dir = process.env.SCOPELACE_DEMO_FRAMES;
  if (dir) await page.screenshot({ path: join(dir, `${name}.png`) });
};
const H = { 'X-ScopeLace-Client': '1' };

test('demo video', async ({ page }) => {
  // Setup (not seen): the account, the TeamBoard lab, and one finding shown by two users' requests.
  await signIn(page);
  const r = await page.request.post('/api/labs/teamboard/load', { headers: H });
  expect([201, 409]).toContain(r.status());
  const P = '/p/teamboard-demo';
  const A = `/api/programs/teamboard-demo`;
  const eps = (await (await page.request.get(`${A}/endpoints`)).json()) as { id: string; method: string; pathTemplate: string }[];
  let findingId = '';
  for (const e of eps) {
    const pairs = (await (await page.request.get(`${A}/endpoints/${e.id}/user-pairs`)).json()) as { baseline: { id: string }; other: { id: string; status: number } }[];
    const p = pairs.find((x) => x.other.status < 300);
    if (!p) continue;
    const f = await page.request.post(`${A}/endpoints/${e.id}/user-pairs/finding`, { headers: H, data: { baselineId: p.baseline.id, proofId: p.other.id } });
    if (!f.ok()) continue;
    findingId = ((await f.json()) as { id: string }).id;
    await page.request.post(`/api/hypotheses/${findingId}/decision`, { headers: H, data: { status: 'confirmed', severity: 'high', notes: 'Reproduced with two test accounts from different companies.' } });
    break;
  }
  expect(findingId).not.toBe('');

  // 1. Sign-in.
  await page.request.post('/api/auth/logout', { headers: H });
  await page.context().clearCookies();
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'SIGN IN' })).toBeVisible();
  await pause(page, 2500);
  await page.getByLabel(/username/i).pressSequentially(E2E_USER.username, { delay: 60 });
  await page.getByLabel(/^password/i).first().pressSequentially(E2E_USER.password, { delay: 40 });
  await page.getByRole('button', { name: /sign in/i }).click();
  await pause(page, 2000);
  await signIn(page);

  // 2. Overview.
  await page.goto(`${P}/overview`);
  await pause(page, 3000);
  await frame(page, '02-overview');

  // 3. One Map, lenses: focus an endpoint, switch lens, the focus stays.
  await page.goto(`${P}/map`);
  await expect(page.locator('.react-flow__node').first()).toBeVisible();
  await pause(page);
  await page.getByRole('list', { name: 'API map' }).locator('li button[aria-pressed]').first().click();
  await pause(page, 2200);
  const lenses = page.getByRole('navigation', { name: 'Endpoints by resource views' });
  await lenses.getByRole('link', { name: 'Tokens & IDs' }).click();
  await pause(page, 2500);
  await lenses.getByRole('link', { name: 'Endpoints by resource' }).click();
  await page.getByRole('navigation', { name: 'Map layout' }).getByRole('link', { name: 'Folder list', exact: true }).click();
  await pause(page, 2500);
  await frame(page, '03-map-lens');

  // 4. Access Matrix: who can call what.
  await page.goto(`${P}/access`);
  await pause(page, 3000);
  await frame(page, '04-access');

  // 5. Three panes: the list, the endpoint, its context; j / k move.
  await page.goto(`${P}/endpoints`);
  await pause(page, 1500);
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('j');
    await pause(page, 900);
  }
  await pause(page, 1200);
  await frame(page, '05-three-panes');

  // 6. Traffic query language.
  await page.goto(`${P}/traffic`);
  const q = page.getByRole('textbox', { name: 'Query' });
  await q.pressSequentially('status:2xx and method=GET and resp.body:"email"', { delay: 45 });
  await q.press('Enter');
  await pause(page, 3000);
  await frame(page, '06-query');

  // 7. The proof view of the finding, saved as an image for the report.
  await page.goto(`${P}/findings?view=list&open=${findingId}`);
  await pause(page, 1200);
  const card = page.locator(`#finding-${findingId}`);
  // Opened by link, the finding already shows its details.
  const proof = card.getByRole('region', { name: 'Proof view' });
  await expect(proof).toBeVisible();
  await proof.scrollIntoViewIfNeeded();
  await pause(page, 3500);
  await frame(page, '07-proof');
  await card.getByRole('button', { name: /Save as image/ }).click();
  await pause(page, 1500);

  // 8. The report: demonstrated, steps as captured, impact story.
  await page.goto(`${P}/report`);
  await pause(page, 3000);
  await page.mouse.wheel(0, 700);
  await pause(page, 2500);
  await frame(page, '08-report');

  // 9. Retest after a fix, and what changed since the last import.
  await page.goto(`${P}/findings`);
  await pause(page, 2500);
  await frame(page, '09-retest');
  await page.goto(`${P}/changes`);
  await pause(page, 2000);

  // 10. Teams and CI: team folder, command line.
  await page.goto(`${P}/settings`);
  await page.getByRole('heading', { name: 'Team folder' }).or(page.getByText('Team folder', { exact: true })).first().scrollIntoViewIfNeeded();
  await pause(page, 3000);
  await page.getByText('Command line', { exact: true }).first().scrollIntoViewIfNeeded();
  await pause(page, 3000);
  await frame(page, '10-settings');

  const video = page.video();
  await page.close();
  if (video) {
    const out = resolve('docs/demo');
    mkdirSync(out, { recursive: true });
    copyFileSync(await video.path(), join(out, 'scopelace-demo.webm'));
  }
});

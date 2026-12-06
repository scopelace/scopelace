import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { signIn } from './auth';

/*
 * Every button on Watch rules, pressed once, with what each must do and how
 * it must look afterwards: packs (views, switch on, off, show rules, remove,
 * the suggested ones), a rule built by hand (conditions added and removed,
 * tested, saved, cancelled), a ready-made rule, the rule list (off, on, run,
 * delete), Run all now, the matches (filters, Reviewed, Dismiss), and sharing
 * and importing a pack file. A screenshot after each step goes to
 * test-results/watch-rules/ for a look by eye.
 */

const P = '/p/walletlab-demo/rules';
const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/watch-rules/${name}.png`, fullPage: true });

test.beforeEach(async ({ page }) => {
  await signIn(page);
  const r = await page.request.post('/api/labs/walletlab/load', { headers: { 'X-ScopeLace-Client': '1' } });
  expect([201, 409]).toContain(r.status());
});

test('watch rules, packs: every view, switch on, off, show rules, remove, suggested', async ({ page }) => {
  await page.goto(P);
  const views = page.getByRole('group', { name: 'Show packs' });
  for (const name of [/^All \d+$/, /^On \d+$/, /^With hits \d+$/]) {
    const b = views.getByRole('button', { name });
    await b.click();
    await expect(b).toHaveAttribute('aria-pressed', 'true');
    // Only one view is chosen at a time.
    await expect(views.locator('button[aria-pressed="true"]')).toHaveCount(1);
  }
  await shot(page, '01-pack-views');

  await views.getByRole('button', { name: /^All \d+$/ }).click();
  const card = page.locator('li', { has: page.getByText('Go services', { exact: true }) });
  // Every pack has the same switch; switching on one not added yet adds it.
  const sw = card.getByRole('switch', { name: 'Go services on' });
  await expect(sw).not.toBeChecked();
  await card.getByText('Off', { exact: true }).click();
  await expect(sw).toBeChecked();
  await expect(page.getByText(/^Added \d+ rules?\.$/)).toBeVisible();
  // While nothing is in progress, the pack's buttons are usable again (not left greyed out).
  await expect(card.getByRole('button', { name: 'Remove pack' })).toBeEnabled();
  await shot(page, '02-pack-on');

  await card.getByText('On', { exact: true }).click();
  await expect(sw).not.toBeChecked();
  await expect(card.getByText(/0 of 3 on/)).toBeVisible();
  await card.getByText('Off', { exact: true }).click();
  await expect(sw).toBeChecked();

  await card.getByRole('button', { name: 'Show rules' }).click();
  await expect(card.getByRole('button', { name: 'Hide rules' })).toBeVisible();
  await expect(card.locator('ul li').first()).toBeVisible();
  await shot(page, '03-pack-rules-shown');
  await card.getByRole('button', { name: 'Hide rules' }).click();
  await expect(card.getByRole('button', { name: 'Show rules' })).toBeVisible();

  await card.getByRole('button', { name: 'Remove pack' }).click();
  await expect(sw).not.toBeChecked();
  await expect(card.getByRole('button', { name: 'Remove pack' })).toHaveCount(0);
  await expect(page.getByText(/^Removed \d+ rules? and their matches\.$/)).toBeVisible();

  const suggested = page.getByRole('button', { name: 'Switch on the suggested packs' });
  if (await suggested.isVisible()) {
    await suggested.click();
    await expect(suggested).toBeHidden();
  }
  await shot(page, '04-packs-after');
});

test('watch rules, a rule by hand: conditions, test, save, cancel; a ready-made rule', async ({ page }) => {
  await page.goto(P);
  // An example sentence fills the box; drafting with the model is covered in walletlab-live.
  await page.getByRole('button', { name: /price/i }).first().click();
  await expect(page.getByLabel('Describe a rule')).not.toHaveValue('');

  await page.getByRole('button', { name: 'Build by hand' }).click();
  await expect(page.getByRole('button', { name: 'Save and watch' })).toBeDisabled();
  await page.getByLabel('Rule name').fill('Server errors on payments');
  await expect(page.getByRole('button', { name: 'Save and watch' })).toBeEnabled();
  await page.getByLabel('Severity').selectOption('high');
  await page.getByLabel('Path pattern').fill('/api/**');
  // It starts with one condition: add two, remove one.
  const add = page.getByRole('button', { name: 'condition', exact: true });
  await expect(page.getByRole('button', { name: 'Remove condition' })).toHaveCount(1);
  await add.first().click();
  await add.first().click();
  await expect(page.getByRole('button', { name: 'Remove condition' })).toHaveCount(3);
  await page.getByRole('button', { name: 'Remove condition' }).last().click();
  await page.getByRole('button', { name: 'Remove condition' }).last().click();
  await expect(page.getByRole('button', { name: 'Remove condition' })).toHaveCount(1);
  await page.getByLabel('Where').first().selectOption('response.status');
  await page.getByLabel('Test').first().selectOption('gt');
  await page.getByLabel('Value').first().fill('199');
  await page.getByRole('button', { name: 'Test on stored traffic' }).click();
  await expect(page.getByText(/Tested on \d+ stored/)).toBeVisible();
  await shot(page, '05-rule-tested');
  await page.getByRole('button', { name: 'Save and watch' }).click();
  await expect(page.getByRole('switch', { name: 'Rule Server errors on payments on' })).toBeChecked();

  // Cancel leaves without saving.
  await page.getByRole('button', { name: 'Build by hand' }).click();
  await page.getByLabel('Rule name').fill('Never saved');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByLabel('Rule name')).toHaveCount(0);
  await expect(page.getByText('Never saved')).toHaveCount(0);

  // A ready-made rule opens in the editor with its conditions filled in.
  const starter = page.getByRole('button', { name: /Stack trace|SQL errors/ }).first();
  const name = (await starter.textContent())!.trim();
  await starter.click();
  await expect(page.getByLabel('Rule name')).toHaveValue(name);
  await expect(page.getByRole('button', { name: 'Remove condition' }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Save and watch' }).click();
  await expect(page.getByRole('switch', { name: `Rule ${name} on` })).toBeChecked();
  // Once added, it is no longer offered as a ready-made rule.
  await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
  await shot(page, '06-rules-saved');
});

test('watch rules, the list and matches: off, on, run, run all, filters, reviewed, dismissed, delete, share and import', async ({ page }) => {
  await page.goto(P);
  // A rule that matches every stored request, so there are matches to work with.
  await page.getByRole('button', { name: 'Build by hand' }).click();
  await page.getByLabel('Rule name').fill('Any answer');
  await page.getByLabel('Where').first().selectOption('response.status');
  await page.getByLabel('Test').first().selectOption('gt');
  await page.getByLabel('Value').first().fill('0');
  await page.getByRole('button', { name: 'Save and watch' }).click();
  const on = page.getByRole('switch', { name: 'Rule Any answer on' });
  await expect(on).toBeChecked();
  const row = page.locator('li', { has: on });

  // The switch moves at once, before the server has answered.
  await row.getByTitle('Switch this rule off').click();
  await expect(on).not.toBeChecked();
  await expect(row).toHaveClass(/opacity-60/);
  await row.getByTitle('Switch this rule on').click();
  await expect(on).toBeChecked();

  await row.getByRole('button', { name: 'Run Any answer' }).click();
  await expect(row.getByText(/[1-9]\d* new · [1-9]\d* total/)).toBeVisible();
  await page.getByRole('button', { name: 'Run all now' }).click();
  await expect(page.getByRole('status').filter({ hasText: /^Ran \d+ rules? over all stored traffic: / })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Run all now' })).toBeEnabled();
  await shot(page, '07-rules-run');

  const filters = page.getByRole('group', { name: 'Show matches' });
  const matches = page.locator('li', { has: page.getByRole('button', { name: 'Dismiss' }) }).filter({ hasText: 'Any answer' });
  await expect(matches.first()).toBeVisible();
  await matches.first().getByRole('button', { name: 'Reviewed' }).click();
  // Another one: until the list is fetched again the first row is still the match just reviewed.
  await matches.nth(1).getByRole('button', { name: 'Dismiss' }).click();
  for (const f of ['reviewed', 'dismissed', 'all', 'new']) {
    const b = filters.getByRole('button', { name: f, exact: true });
    await b.click();
    await expect(b).toHaveAttribute('aria-pressed', 'true');
    await expect(filters.locator('button[aria-pressed="true"]')).toHaveCount(1);
  }
  await filters.getByRole('button', { name: 'reviewed', exact: true }).click();
  await expect(page.getByText('Any answer').nth(1)).toBeVisible();
  await shot(page, '08-matches-reviewed');
  await filters.getByRole('button', { name: 'dismissed', exact: true }).click();
  await expect(page.locator('li').filter({ hasText: 'Any answer' }).filter({ has: page.getByRole('button', { name: 'Reviewed' }) }).first()).toBeVisible();

  // Share my rules downloads a pack file; importing it back adds nothing twice.
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Share my rules' }).click();
  const file = await (await download).path();
  const pack = JSON.parse(readFileSync(file, 'utf8')) as { rules: { name: string }[] };
  expect(pack.rules.map((r) => r.name)).toContain('Any answer');
  await page.getByLabel('Import a pack file').setInputFiles({ name: 'pack.json', mimeType: 'application/json', buffer: readFileSync(file) });
  await expect(page.getByRole('status').filter({ hasText: /you already have/ })).toBeVisible();
  await page.getByLabel('Import a pack file').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('not json') });
  await expect(page.getByText('This file is not JSON')).toBeVisible();

  await row.getByRole('button', { name: 'Delete Any answer' }).click();
  await expect(on).toHaveCount(0);
  await shot(page, '09-rule-deleted');
});

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { E2E_USER, navTo, openStages, signIn } from './auth';

const root = join(import.meta.dirname, '..', '..');
const scopeFile = join(root, 'examples/scopes/shoplab.scope.json');
const harFile = join(root, 'examples/synthetic-traffic/shoplab-basic.har');
const shots = join(root, 'docs/screenshots');

// Every test but the first-run one starts signed in.
test.beforeEach(async ({ page }, info) => {
  if (info.title.startsWith('first run')) return;
  await signIn(page, { stepUp: !info.title.startsWith('step-up') });
});

test('first run: create the account, sign out, sign back in', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Create your account' })).toBeVisible();
  await page.waitForTimeout(2200);
  await page.screenshot({ path: join(shots, '00-first-run.png') });
  // No data is reachable before signing in.
  expect((await page.request.get('/api/programs')).status()).toBe(401);

  await page.getByLabel('Username').fill(E2E_USER.username);
  await page.getByLabel('Password', { exact: true }).fill(E2E_USER.password);
  await page.getByLabel('Confirm password').fill('something-else-entirely');
  await page.getByRole('button', { name: 'CREATE ACCOUNT' }).click();
  await expect(page.getByRole('alert')).toContainText('do not match');
  await page.getByLabel('Confirm password').fill(E2E_USER.password);
  await page.getByRole('button', { name: 'CREATE ACCOUNT' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome to ScopeLace' })).toBeVisible();

  // The session cookie is HttpOnly: page scripts cannot read it.
  expect(await page.evaluate(() => document.cookie)).not.toContain('sl_session');
  const cookie = (await page.context().cookies()).find((c) => c.name === 'sl_session')!;
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Strict' });

  await page.request.post('/api/auth/logout', { headers: { 'X-ScopeLace-Client': '1' } });
  await page.reload();
  await expect(page.getByRole('region', { name: 'SIGN IN' })).toBeVisible();
  // Let the emblem assemble (crosshair, brackets, blades) before the picture.
  await page.waitForTimeout(2200);
  await page.screenshot({ path: join(shots, '00-sign-in.png') });
  await page.getByLabel('Username').fill(E2E_USER.username);
  await page.getByLabel('Password', { exact: true }).fill('not-the-password-FAKE');
  await page.getByRole('button', { name: 'SIGN IN' }).click();
  await expect(page.getByRole('alert')).toContainText('Wrong username or password');
  await page.getByLabel('Password', { exact: true }).fill(E2E_USER.password);
  await page.getByRole('button', { name: 'SIGN IN' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome to ScopeLace' })).toBeVisible();
});

test('v0.1 walkthrough: program, preview, import, explore, kill switch', async ({ page }) => {
  const nav = (name: string) => ({ click: () => navTo(page, name) });
  const problems: string[] = [];
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  page.on('pageerror', (e) => problems.push(e.message));

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Welcome to ScopeLace' })).toBeVisible();
  await page.getByText('Or load a scope file you already have').click();
  await page.locator('input[type=file][accept=".json,application/json"]').setInputFiles(scopeFile);
  await page.getByRole('button', { name: 'Create program' }).click();
  await expect(page).toHaveURL(/\/p\/shoplab-local\/overview$/);
  await expect(page.getByText('Live', { exact: true })).toBeVisible();

  await nav('Import').click();
  await page.getByLabel('Traffic file').setInputFiles(harFile);
  await expect(page.getByRole('group', { name: 'Would be kept' })).toContainText('6');
  await expect(page.getByRole('group', { name: 'Refused (out of scope)' })).toContainText('3');
  await page.screenshot({ path: join(shots, '01-import-preview.png'), fullPage: true });
  await page.getByRole('button', { name: 'Import 6 requests' }).click();
  await expect(page.getByRole('group', { name: 'Kept' })).toContainText('6');

  await nav('Overview').click();
  await expect(page.getByRole('group', { name: 'Requests stored' })).toContainText('6');
  await expect(page.getByRole('group', { name: 'Endpoints' })).toContainText('5');
  await expect(page.getByRole('group', { name: 'Refused' })).toContainText('3');
  // The import shows once, in the team's activity, not in a separate event list.
  await page.getByText(/More about this program/).click();
  await expect(page.getByRole('list', { name: 'Team activity' })).toContainText(/imported .*: 6 kept, 3 refused/);
  await page.screenshot({ path: join(shots, '02-overview.png'), fullPage: true });

  await nav('Traffic Explorer').click();
  await expect(page.locator('tbody tr')).toHaveCount(6);
  await page.getByRole('row', { name: /\/api\/orders\/1001/ }).click();
  const detail = page.getByRole('complementary', { name: 'Request detail' });
  // Your own view shows the real values; Hide puts the masks back, for screen sharing.
  await expect(detail.getByRole('status').filter({ hasText: /real values? shown/ })).toBeVisible();
  await expect(detail).toContainText('FAKE');
  await detail.getByRole('button', { name: 'Hide', exact: true }).click();
  await expect(detail.getByTitle(/Masked jwt/)).toBeVisible();
  await page.screenshot({ path: join(shots, '03-traffic-detail.png'), fullPage: true });
  await expect(page.locator('body')).not.toContainText('FAKE');
  await expect(page.locator('body')).not.toContainText('alice@example.com');
  await detail.getByRole('button', { name: 'Close' }).click();

  await nav('Endpoints').click();
  await expect(page.getByRole('list', { name: 'Endpoints' }).getByText('/api/orders/{id}')).toBeVisible();
  await page.screenshot({ path: join(shots, '04-endpoints.png'), fullPage: true });

  await nav('Scope & Targets').click();
  await page.getByRole('button', { name: 'Stop everything' }).click();
  await expect(page.getByText('Kill switch ON')).toBeVisible();
  await page.screenshot({ path: join(shots, '05-scope-kill-switch.png'), fullPage: true });
  await nav('Import').click();
  await page.getByLabel('Traffic file').setInputFiles(harFile);
  await expect(page.getByRole('alert')).toContainText('kill switch');

  await nav('Audit Log').click();
  await expect(page.getByText('program.kill-switch-on')).toBeVisible();
  await expect(page.getByText('import.completed')).toBeVisible();

  expect(problems.filter((p) => !/409|Conflict/.test(p))).toEqual([]);
});

test('the dashboard is served with a strict content security policy', async ({ request }) => {
  const res = await request.get('/');
  expect(res.headers()['content-security-policy']).toContain("script-src 'self'");
  expect(res.headers()['x-frame-options']).toBe('DENY');
});

test('graphs: attack surface, case file, relationships and flows', async ({ page }) => {
  const nav = (name: string) => ({ click: () => navTo(page, name) });
  await page.goto('/p/shoplab-local/overview');

  await nav('Attack Surface').click();
  // The Map as a folding list: one section per host, folders with a tested bar.
  await expect(page.getByRole('region', { name: 'Host api.shoplab.test' })).toBeVisible();
  // Only what this program covers, unless asked: refused hosts appear with the Out of scope switch.
  await expect(page.getByText('admin.shoplab.test')).toHaveCount(0);
  await page.getByRole('button', { name: /^Out of scope \(\d+\)$/ }).click();
  await expect(page.getByRole('region', { name: 'Out of scope hosts' })).toContainText('admin.shoplab.test');
  await page.screenshot({ path: join(shots, '06-attack-surface.png'), fullPage: true });

  // A click focuses the endpoint (kept across the Map's views); Open endpoint goes to its page.
  await page.locator('li button').filter({ has: page.locator('[title$="/api/orders/{id}"]') }).first().click();
  await expect(page).toHaveURL(/[?&]focus=/);
  await page.getByRole('region', { name: 'Focused endpoint' }).getByRole('link', { name: /Open endpoint/ }).click();
  await expect(page).toHaveURL(/\/endpoints\/[a-z0-9]+$/);
  // The page opens on its requests; connections are one tab away.
  await page.getByRole('tab', { name: 'Connections & notes' }).click();
  const kase = page.getByRole('region', { name: 'Connections' });
  await expect(kase.getByRole('heading', { name: 'Token from' })).toBeVisible();
  await kase.getByRole('button', { name: /\/api\/login/ }).click();
  await expect(page.getByRole('complementary', { name: 'Connection evidence' })).toContainText('Its credential is used here');
  // The same links as a table, and a filter that narrows cards and table alike.
  await kase.getByRole('button', { name: 'Show links as a table' }).click();
  await expect(kase.getByRole('table', { name: 'Connections table' })).toContainText('/api/login');
  await kase.getByLabel('Filter linked endpoints').fill('no-such-path');
  await expect(kase.getByText('Nothing matches the filter.')).toBeVisible();
  await kase.getByLabel('Filter linked endpoints').fill('');
  await kase.getByRole('button', { name: 'Show links as cards' }).click();
  await page.screenshot({ path: join(shots, '07-case-file.png'), fullPage: true });
  // The endpoint page's tabs: captured requests ready to copy into a proxy, and who called it.
  await page.getByRole('tab', { name: /^Requests/ }).click();
  await expect(page.getByRole('region', { name: 'Answers over time' })).toContainText('2xx success');
  await expect(page.getByRole('button', { name: 'Copy for Caido Replay' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy as curl' })).toBeVisible();
  // The kill switch (left on by the walkthrough) also stops "Open in Burp Repeater".
  await page.getByRole('button', { name: 'Open in Burp Repeater' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'The kill switch is on for this program' })).toBeVisible();
  await page.getByRole('tab', { name: 'Who can call it' }).click();
  await expect(page.getByRole('cell', { name: 'No credentials' }).or(page.getByText('No test users named yet')).first()).toBeVisible();

  // Next to test: one list of what is waiting, filterable by kind.
  await nav('Next to test').click();
  await expect(page.getByRole('heading', { name: 'Next to test' })).toBeVisible();
  await page.getByRole('button', { name: /^Endpoints \(\d+\)$/ }).click();
  await expect(page.getByRole('list', { name: 'Waiting for review' }).getByRole('button', { name: /\/api\// }).first()).toBeVisible();
  await page.getByRole('list', { name: 'Waiting for review' }).getByRole('button', { name: /\/api\// }).first().click();
  await expect(page.getByRole('complementary', { name: 'Context' })).toBeVisible();
  // Checks: what the traffic says is worth a look, for research and for QA.
  await page.goto('/p/shoplab-local/checks');
  await expect(page.getByRole('heading', { name: 'Checks' })).toBeVisible();
  await expect(page.getByRole('tab', { name: /Security research/ })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: /^QA/ }).click();
  await expect(page.getByRole('button', { name: /Draft assertions/ })).toBeVisible();
  await page.screenshot({ path: join(shots, '53-checks.png'), fullPage: true });
  await page.goto('/p/shoplab-local/runs');
  await expect(page.getByRole('heading', { name: 'Run results' })).toBeVisible();

  await nav('Relationships').click();
  // Focus first: the most connected endpoint and what links to it, with the evidence beside it.
  await expect(page.getByRole('region', { name: 'Focused neighbourhood' })).toContainText('/api/login');
  await page.getByRole('region', { name: 'Focused neighbourhood' }).getByRole('button', { name: /\/api\// }).first().click();
  await expect(page.getByRole('region', { name: 'Link details' })).toBeVisible();
  await page.screenshot({ path: join(shots, '08b-relationships-focus.png'), fullPage: true });
  // A path between two endpoints reads as numbered steps.
  await page.getByRole('radiogroup', { name: 'Show', exact: true }).getByRole('radio', { name: 'Paths and flows' }).click();
  const pick = async (label: string, text: string) => {
    const sel = page.getByLabel(label);
    const name = (await sel.locator('option', { hasText: text }).first().textContent())!;
    await sel.selectOption({ label: name });
  };
  await pick('Path from', '/api/login');
  await pick('Path to', '/api/cart/coupon');
  const steps = page.getByRole('list', { name: 'Path steps' }).locator('> li');
  await expect(steps.first()).toContainText('/api/login');
  await expect(steps.last()).toContainText('/api/cart/coupon');
  const flow = page.getByRole('list', { name: /^Flow of jwt/ });
  await expect(flow.getByRole('listitem')).toHaveCount(3);
  await expect(flow.getByRole('listitem').first()).toContainText('/api/login');
  await expect(flow.getByRole('listitem').last()).toContainText('/api/cart/coupon');
  await page.screenshot({ path: join(shots, '08-relationships.png'), fullPage: true });

  // API map: one card per resource of the main host, each row an endpoint.
  await nav('API Map').click();
  const map = page.getByRole('list', { name: 'API map' });
  await expect(page.getByRole('toolbar', { name: 'Map options' })).toContainText('api.shoplab.test');
  await expect(map.getByRole('listitem', { name: 'Resource /orders' })).toBeVisible();
  await expect(map.getByRole('listitem', { name: 'Resource /orders' })).toContainText(/\d+ of \d+ tested/);
  const row = (text: string) => map.locator('li button[aria-pressed]').filter({ hasText: text });
  await row('/coupon').click();
  await expect(row('/coupon')).toHaveAttribute('aria-pressed', 'true');
  const selected = page.getByRole('region', { name: 'Selected endpoint', exact: true });
  await expect(selected).toContainText('/api/cart/coupon');
  await expect(page.getByRole('region', { name: 'Links of the selected endpoint' })).toContainText('/api/login');
  await page.screenshot({ path: join(shots, '15-api-map.png'), fullPage: true });

  // "With links only" hides endpoints nobody links to (/products here).
  await page.getByRole('button', { name: 'With links only' }).click();
  await expect(row('/products')).toHaveCount(0);
});

test('AI: triage, verify a hypothesis, report draft, Claude handoff', async ({ page, browserName }) => {
  const nav = (name: string) => ({ click: () => navTo(page, name) });
  page.on('dialog', (d) => void d.accept());
  await page.goto('/p/shoplab-local/scope');
  await page.getByRole('button', { name: 'Turn off' }).click();
  await expect(page.getByText('Kill switch ON')).toHaveCount(0);

  await nav('AI Operations').click();
  await expect(page.getByRole('group', { name: 'Ollama' })).toContainText('Online');
  // Your own model server: test it before saving, models per job.
  await expect(page.getByText(/In use and reachable at http:\/\/127\.0\.0\.1/)).toBeVisible();
  await page.getByRole('button', { name: 'Test connection' }).click();
  await expect(page.getByText(/Reachable: \d+ models? offered/)).toBeVisible();
  await expect(page.getByLabel('Model for Quick look')).toHaveValue('qwen3:8b');
  await page.getByLabel('Model server', { exact: true }).selectOption('lmstudio');
  await expect(page.getByLabel('Model server address')).toHaveValue('http://127.0.0.1:1234');
  await page.screenshot({ path: join(shots, '54-model-server.png') });
  await page.reload();
  await page.getByRole('button', { name: 'Triage all endpoints' }).click();
  await expect(page.getByText(/Queued 5 jobs on qwen3:8b/)).toBeVisible();
  await expect(page.getByRole('group', { name: 'Done' })).toContainText('5', { timeout: 30_000 });
  await page.screenshot({ path: join(shots, '09-ai-operations.png'), fullPage: true });

  await nav('Findings').click();
  // The board opens first: five AI ideas, drawn as ideas to check.
  await expect(page.getByRole('region', { name: 'Ideas' })).toContainText('5');
  await page.screenshot({ path: join(shots, '10b-findings-board.png'), fullPage: true });
  await page.getByRole('button', { name: 'list', exact: true }).click();
  await expect(page.getByRole('tab', { name: /Hypotheses to verify/ })).toContainText('5');
  const card = page.getByRole('article').first();
  await expect(card).toContainText('Unverified hypothesis');
  await card.getByRole('group', { name: 'Check by hand' }).getByRole('checkbox').check();
  await expect(card.getByRole('button', { name: 'Confirm finding' })).toBeDisabled();
  await card.getByLabel('Evidence notes').fill('Reproduced with a second test account on the local lab.');
  await card.getByLabel('Severity').selectOption('high');
  await card.getByRole('button', { name: 'Confirm finding' }).click();
  await page.getByRole('tab', { name: /Confirmed findings/ }).click();
  await expect(page.getByRole('article')).toHaveCount(1);
  await expect(page.getByRole('article')).toContainText('Confirmed finding');
  await page.screenshot({ path: join(shots, '10-findings.png'), fullPage: true });
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /Report draft/ }).click();
  expect((await download).suggestedFilename()).toBe('shoplab-local-findings-draft.md');

  await nav('Endpoints').click();
  await page.getByRole('list', { name: 'Endpoints' }).getByRole('button', { name: /\/api\/orders\/\{id\}/ }).click();
  await page.getByRole('tab', { name: /^Ideas & findings/ }).click();
  await page.getByRole('button', { name: 'Escalate to Claude' }).click();
  const dialog = page.getByRole('dialog', { name: 'Escalate to Claude' });
  await dialog.getByRole('tab', { name: 'Copy and paste myself' }).click();
  await expect(dialog).toContainText('[REDACTED:jwt:');
  await expect(dialog).not.toContainText('FAKE');
  await page.screenshot({ path: join(shots, '11-claude-handoff.png') });
  await dialog.getByRole('button', { name: /I reviewed it: copy/ }).click();
  await expect(dialog.getByText('Copied and recorded.')).toBeVisible();
  // Only Chromium lets a test read the clipboard.
  if (browserName === 'chromium') expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('# ScopeLace handoff');
});

test('notifications inbox and settings & logs', async ({ page }) => {
  const nav = (name: string) => ({ click: () => navTo(page, name) });
  await page.goto('/p/shoplab-local/overview');
  // The bell carries the unread count; its list shows the latest, the full inbox is a click away.
  await page.getByRole('button', { name: /^Notifications, \d+ unread/ }).click();
  const bell = page.getByRole('dialog', { name: 'Notifications' });
  await expect(bell.getByRole('listitem').first()).toBeVisible();
  await page.screenshot({ path: join(shots, '16a-notification-bell.png'), fullPage: false });
  await bell.getByRole('link', { name: 'All notifications' }).click();
  const inbox = page.getByRole('list', { name: 'Notifications' });
  await expect(inbox.getByText(/^Import finished: 6 requests kept, 3 refused$/).first()).toBeVisible();
  await expect(inbox.getByText(/Kill switch turned ON/)).toBeVisible();
  await page.screenshot({ path: join(shots, '16-notifications.png'), fullPage: true });
  await page.getByRole('button', { name: 'Mark all read' }).click();
  await expect(page.getByRole('button', { name: 'Mark all read' })).toBeDisabled();

  await nav('Settings & Logs').click();
  const section = (name: string) => page.getByRole('radiogroup', { name: 'Settings section' }).getByRole('radio', { name }).click();
  await section('Connections');
  await expect(page.getByText('AI analysis worker')).toBeVisible();
  await expect(page.getByText('fully offline')).toBeVisible();
  await section('Account and about');
  await expect(page.getByText(/Signed in as/)).toContainText('e2e-owner');
  await section('This program');
  // Who is testing, changeable here without a password.
  const who = page.getByRole('radiogroup', { name: 'Who is testing' });
  await who.getByRole('radio', { name: /^Both/ }).click();
  await expect(who.getByRole('radio', { name: /^Both/ })).toHaveAttribute('aria-checked', 'true');
  // Coverage follows it: the QA phases join the assessment.
  await page.goto('/p/shoplab-local/coverage');
  await expect(page.getByText('Contract and regression').first()).toBeVisible();
  await expect(page.getByText('Slow answers looked at')).toBeVisible();
  await page.screenshot({ path: join(shots, '55-qa-coverage.png') });
  await nav('Settings & Logs').click();
  await who.getByRole('radio', { name: /Security research/ }).click();
  await expect(who.getByRole('radio', { name: /Security research/ })).toHaveAttribute('aria-checked', 'true');
  // The read-only MCP server for the AI client you already use.
  await section('Connections');
  await page.getByText('Use it from your AI client (MCP)').click();
  await expect(page.getByLabel('MCP client configuration')).toContainText('scopelace-mcp.mjs');
  await expect(page.getByLabel('MCP client configuration')).toContainText('SCOPELACE_KEY');
});

test('step-up: sensitive actions ask for the password first', async ({ page }) => {
  page.on('dialog', (d) => void d.accept());
  await page.goto('/p/shoplab-local/scope');
  // Stopping needs no password; resuming does.
  await page.getByRole('button', { name: 'Stop everything' }).click();
  await expect(page.getByText('ON: everything stopped')).toBeVisible();
  await page.getByRole('button', { name: 'Turn off' }).click();
  const dialog = page.getByRole('dialog', { name: 'Confirm your password' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('turn the kill switch off');
  await page.screenshot({ path: join(shots, '18-step-up.png') });
  await dialog.getByLabel('Password').fill('wrong-FAKE-EXAMPLE');
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Wrong password');
  await dialog.getByLabel('Password').fill(E2E_USER.password);
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('ON: everything stopped')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Stop everything' })).toBeVisible();
});

test('drop folder panel and Claude escalation dialog', async ({ page }) => {
  await page.goto('/p/shoplab-local/import');
  await expect(page.getByText('Drop folder (tool results)')).toBeVisible();
  // The formats are listed once, folded until you open them.
  await page.getByText(/^Recognised formats \(\d+\)/).click();
  await expect(page.getByText('nuclei', { exact: true })).toBeVisible();
  await expect(page.getByText(/inbox[\\/]shoplab-local$/).first()).toBeVisible();
  await page.screenshot({ path: join(shots, '19-drop-folder.png'), fullPage: true });

  await page.goto('/p/shoplab-local/endpoints');
  await page.getByRole('list', { name: 'Endpoints' }).getByRole('button', { name: /\/api\/orders\/\{id\}/ }).click();
  await page.getByRole('tab', { name: /^Ideas & findings/ }).click();
  await page.getByRole('button', { name: 'Escalate to Claude' }).click();
  const dlg = page.getByRole('dialog', { name: 'Escalate to Claude' });
  await expect(dlg.getByLabel('Exactly what will be shared')).toContainText('/api/orders/{id}');
  await expect(dlg.getByLabel('Exactly what will be shared')).not.toContainText(/eyJ[A-Za-z0-9_-]{10,}/);
  await page.screenshot({ path: join(shots, '20-escalate-to-claude.png') });
  await dlg.getByRole('button', { name: 'Close' }).click();
});

test('leads, coverage and help', async ({ page }) => {
  const tools = join(root, 'examples/tool-results');
  for (const file of ['shoplab-subfinder.jsonl', 'shoplab-gitleaks.json', 'shoplab-testssl.json']) {
    await page.goto('/p/shoplab-local/import');
    await page.getByLabel('Traffic file').setInputFiles(join(tools, file));
    await expect(page.getByText(/Leads: \d+ would be added/)).toBeVisible();
    await page.getByRole('button', { name: /^Import \d+ leads$/ }).click();
    await expect(page.getByText(/Leads: \d+ new/)).toBeVisible();
  }

  await navTo(page, 'Leads');
  const list = page.getByRole('list', { name: 'Leads' });
  await expect(list.getByRole('listitem')).toHaveCount(5);
  await expect(list).not.toContainText('FAKE-EXAMPLE-0123456789abcdef');
  await list.getByRole('button', { name: /HSTS: not offered/ }).click();
  await list.getByLabel('Note').fill('Reported together with TLS1');
  await list.getByRole('button', { name: 'Done' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(4);
  await page.screenshot({ path: join(shots, '21-leads.png'), fullPage: true });

  await navTo(page, 'Coverage');
  await expect(page.getByText('Current phase')).toBeVisible();
  await expect(page.getByText('Imported: subfinder')).toBeVisible();
  await page.getByRole('group', { name: 'Status of Scope, authorization and end date set' }).getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText(/1 of \d+ done/)).toBeVisible();
  await page.screenshot({ path: join(shots, '22-coverage.png'), fullPage: true });

  await page.getByRole('link', { name: 'Help for this page' }).click();
  await expect(page).toHaveURL(/\/help#coverage$/);
  await expect(page.getByRole('heading', { name: 'Coverage', exact: true })).toBeVisible();
  await page.getByLabel('Search help').fill('nuclei');
  await expect(page.getByRole('heading', { name: 'Tools ScopeLace reads' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Kill switch' })).toHaveCount(0);
  await page.getByLabel('Search help').fill('');
  await page.screenshot({ path: join(shots, '23-help.png') });
});

test('report and scope suggestions', async ({ page }) => {
  await page.goto('/p/shoplab-local/scope');
  await expect(page.getByRole('region', { name: 'Hosts seen outside the scope' }).or(page.locator('section', { hasText: 'Hosts seen outside the scope' })).first()).toBeVisible();
  await page.getByRole('link', { name: 'Open Discovery →' }).click();
  const shop = page.getByRole('region', { name: 'shoplab.test' });
  await expect(shop.getByText('staging.shoplab.test')).toBeVisible();
  await expect(shop.getByText('admin.shoplab.test', { exact: true })).toHaveCount(0); // excluded: never suggested
  await shop.getByRole('button', { name: 'Add staging.shoplab.test to scope' }).click();
  await expect(page.getByText('The program covers it?')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();

  await openStages(page);
  await page.getByRole('link', { name: 'Report', exact: true }).click();
  const report = page.getByRole('article', { name: 'Report' });
  await expect(report.getByRole('heading', { name: /Security assessment: ShopLab/ })).toBeVisible();
  await expect(report).toContainText('Coverage');
  await expect(report).not.toContainText('FAKE-EXAMPLE');
  await page.screenshot({ path: join(shots, '24-report.png'), fullPage: true });
  // One Export panel: pick who it is for, preview, download.
  await page.getByRole('button', { name: 'Export…' }).click();
  const exp = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Export the report' }) });
  await exp.getByRole('radio', { name: /^Summary/ }).click();
  await exp.getByRole('button', { name: 'Preview' }).click();
  const preview = page.frameLocator('iframe[title="Report preview"]');
  await expect(preview.locator('section.cover')).toContainText('Summary for managers and clients');
  await expect(preview.locator('nav.toc')).toContainText('Summary');
  await expect(preview.locator('pre')).toHaveCount(0); // no captured traffic in a summary
  const download = page.waitForEvent('download');
  await exp.getByRole('link', { name: 'Markdown' }).click();
  expect((await download).suggestedFilename()).toMatch(/^shoplab-local-report-summary-\d{4}-\d{2}-\d{2}\.md$/);
  await page.getByRole('button', { name: 'Close export' }).click();

  // Edit the report in place, with a live preview; it is saved and can be reset.
  await page.getByRole('button', { name: 'Edit the report' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit the report' });
  const text = editor.getByLabel('Submission text');
  await expect(text).toHaveValue(/Security assessment/);
  await text.fill('# Assessment\n\nEdited **in ScopeLace**.');
  await expect(editor.getByLabel('Preview')).toContainText('Edited in ScopeLace.');
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(editor.getByText(/^Edited \d/)).toBeVisible();
  await page.screenshot({ path: join(shots, '24b-report-editor.png'), fullPage: false });
  await editor.getByRole('button', { name: 'Reset' }).click();
  await expect(text).toHaveValue(/Security assessment/);
  await editor.getByRole('button', { name: 'Close the editor' }).click();
});

test('graph insight: link details, path, test state on the map', async ({ page }) => {
  await page.goto('/p/shoplab-local/relations');
  // A linked endpoint in a card opens the evidence panel with the next steps.
  await page.getByRole('region', { name: 'Focused neighbourhood' }).getByRole('button', { name: /\/api\// }).first().click();
  const panel = page.getByRole('region', { name: 'Link details' });
  await expect(panel).toBeVisible();
  await expect(panel.getByText(/in (request|response)/).first()).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Compare requests' })).toBeEnabled();
  await panel.getByRole('button', { name: 'Compare requests' }).click();
  await expect(page).toHaveURL(/\/compare\?a=.+&b=.+/);
  await expect(page.getByRole('heading', { name: 'Compare Requests' })).toBeVisible();
  await expect(page.getByText(/Identical|lines? differ/).first()).toBeVisible();

  await page.goto('/p/shoplab-local/relations?show=paths');
  const from = page.getByLabel('Path from');
  await expect.poll(() => from.locator('option').count()).toBeGreaterThan(2);
  const opts = await from.locator('option').allTextContents();
  await from.selectOption({ index: 1 });
  await page.getByLabel('Path to').selectOption({ index: opts.length - 1 });
  await expect(page.getByText(/\d+ hops?|no path/)).toBeVisible();

  // Every row on the map says its test state.
  await page.goto('/p/shoplab-local/map');
  await expect(page.getByRole('list', { name: 'API map' }).getByLabel(/^(Tested|In progress|Not tested yet|Skipped)$/).first()).toBeVisible();
});

test('access matrix, test next, search palette, finding details, backup', async ({ page }) => {
  await page.goto('/p/shoplab-local/access');
  await page.getByLabel('New test user').fill('User A');
  await page.getByRole('button', { name: 'Add' }).click();
  const owner = page.getByLabel(/^Owner of /).first();
  await expect(owner).toBeEnabled();
  await owner.selectOption({ label: 'User A' });
  await expect(page.getByRole('columnheader', { name: 'User A' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'No credentials' })).toBeVisible();
  await page.screenshot({ path: join(shots, 'access-matrix.png') });

  await page.goto('/p/shoplab-local/test-next');
  await expect(page.getByText(/of \d+ endpoints tested/)).toContainText('0 of');
  await page.getByRole('group', { name: /^Review / }).first().getByRole('button', { name: 'Tested' }).click();
  await expect(page.getByText(/of \d+ endpoints tested/)).toContainText('1 of');

  await page.keyboard.press('ControlOrMeta+k');
  const box = page.getByRole('dialog', { name: 'Search everything' });
  await expect(box).toBeVisible();
  await box.getByRole('textbox').fill('orders');
  await expect(box.getByText('Endpoints')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/endpoints\//);
  await expect(page.getByRole('radiogroup', { name: 'Test status' })).toBeVisible();

  await page.goto('/p/shoplab-local/findings?view=list');
  const tab = page.getByRole('tab', { name: /Confirmed findings/ });
  await tab.click();
  const card = page.locator('article').first();
  await card.getByRole('button', { name: /Same weakness elsewhere, proof, CVSS/ }).click();
  await card.getByRole('button', { name: 'Score it' }).click();
  await expect(card.getByText(/CVSS 6\.5/)).toBeVisible();
  await expect(card.getByText('Same weakness elsewhere')).toBeVisible();

  await page.goto('/p/shoplab-local/settings');
  await page.getByLabel('Backup passphrase', { exact: true }).fill('correct horse battery');
  await page.getByLabel('Repeat backup passphrase').fill('correct horse battery');
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download backup' }).click();
  expect((await dl).suggestedFilename()).toMatch(/^shoplab-local-.*\.slbackup$/);
});

test('setup wizard: a program from authorization, targets and rules, in four steps', async ({ page }) => {
  await page.goto('/new');
  await expect(page.getByRole('heading', { name: 'Welcome to ScopeLace' })).toBeVisible();
  // Who is testing comes first; QA has no bug bounty platform to import from.
  const who = page.getByRole('radiogroup', { name: 'Who is testing' });
  await expect(who.getByRole('radio', { name: /Security research/ })).toHaveAttribute('aria-checked', 'true');
  await who.getByRole('radio', { name: /^QA/ }).click();
  await expect(page.getByLabel('Platform scope export')).toHaveCount(0);
  await page.screenshot({ path: 'docs/screenshots/53-who-is-testing.png' });
  await who.getByRole('radio', { name: /Security research/ }).click();
  // Scope straight from a platform export (HackerOne CSV), read without a model.
  await page.getByLabel('Platform scope export').fill('identifier,asset_type,eligible_for_submission\n*.example.test,WILDCARD,true\ncom.example.app,GOOGLE_PLAY_APP_ID,true\nstatus.example.test,URL,false');
  await page.getByRole('button', { name: 'Read the export' }).click();
  await expect(page.getByText(/From hackerone: 1 in scope, 1 out of scope, 1 non-web/)).toBeVisible();
  await page.getByLabel('Program name').fill('Wizard App (local)');
  await page.getByLabel('Where the permission comes from').fill('Own app on this machine');
  await page.getByLabel('Confirmed by').fill('e2e');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('textbox', { name: 'In scope', exact: true }).fill('127.0.0.1:3999\nnot a host');
  await expect(page.getByText('"not a host" is not a host or URL')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next' })).toBeDisabled();
  await page.getByRole('textbox', { name: 'In scope', exact: true }).fill('127.0.0.1:3999');
  await expect(page.getByLabel('Never (exclusions win)')).toHaveValue('status.example.test');
  await page.getByLabel('Never (exclusions win)').fill('');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Add header' }).click();
  await page.getByLabel('Header 1 name').fill('X-Bug-Bounty');
  await page.getByLabel('Header 1 value').fill('e2e');
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByText('"maxRequestsPerSecond"')).toHaveCount(0);
  await expect(page.locator('pre')).toContainText('"X-Bug-Bounty"');
  await page.getByRole('button', { name: 'Create this program' }).click();
  await expect(page).toHaveURL(/\/p\/wizard-app-local\/import$/);
  const scope = (await (await page.request.get('/api/programs/wizard-app-local')).json()).scope;
  expect(scope.rules).toEqual([{ kind: 'include', host: '127.0.0.1', ports: [3999], schemes: ['http', 'https'] }]);
  expect(scope.capture).toEqual({ skip: ['static', 'telemetry'] });
  expect(scope.testing.requiredHeaders).toEqual([{ name: 'X-Bug-Bounty', value: 'e2e' }]);

  // A try-out program can be removed again from Scope & Targets.
  await page.goto('/p/wizard-app-local/scope');
  const removeBtn = page.getByRole('button', { name: 'Remove program' });
  await expect(removeBtn).toBeDisabled();
  await page.getByLabel('Type the program id to confirm removal').fill('wizard-app-local');
  await removeBtn.click();
  await expect(page).toHaveURL(/\/programs$/);
  await expect(page.getByRole('heading', { name: 'Your programs' })).toBeVisible();
  await expect(page.getByText('wizard-app-local', { exact: true })).toHaveCount(0);
  expect((await page.request.get('/api/programs/wizard-app-local')).status()).toBe(404);
});

test('missions: a lab\'s bugs as goals, hints one at a time, no spoiler up front', async ({ page }) => {
  const key = JSON.parse(readFileSync(join(process.cwd(), 'labs/shoplab/answer-key.json'), 'utf8'));
  expect((await page.request.put('/api/programs/shoplab-local/answer-key', { data: key, headers: { 'X-ScopeLace-Client': '1' } })).ok()).toBe(true);
  await page.goto('/p/shoplab-local/missions');
  await expect(page.getByRole('heading', { name: 'Missions' })).toBeVisible();
  const first = page.getByRole('listitem').filter({ hasText: 'Mission 1' });
  await expect(first).toBeVisible();
  await expect(first).not.toContainText('Answer:');
  await first.getByRole('button', { name: 'Where to look' }).click();
  await expect(first).toContainText('Where to look:');
  await first.getByRole('button', { name: 'A nudge' }).click();
  await first.getByRole('button', { name: 'The answer' }).click();
  await expect(first).toContainText('Answer:');
  await page.reload();
  await expect(page.getByRole('listitem').filter({ hasText: 'Mission 1' })).toContainText('Answer:');
});

test('endpoints: three panes (list, endpoint, context), j / k to move, the table on request', async ({ page }) => {
  await page.goto('/p/shoplab-local/endpoints');
  await expect(page.locator('[data-layout="three-pane"]')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open full page →' })).toBeVisible();
  const context = page.getByRole('complementary', { name: 'Context' });
  // One context card; "Findings here" shows only when there are some.
  await expect(context.getByRole('region', { name: 'Who is testing it' })).toBeVisible();
  await page.keyboard.press('j');
  await expect(page).toHaveURL(/[?&]ep=/);
  const second = new URL(page.url()).searchParams.get('ep');
  await page.keyboard.press('k');
  await expect.poll(() => new URL(page.url()).searchParams.get('ep')).not.toBe(second);
  await page.screenshot({ path: join(shots, '05b-endpoints-side-by-side.png'), fullPage: false });
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await expect(page.locator('[data-layout="three-pane"]')).toHaveCount(0);
  await expect(page.getByRole('table')).toBeVisible();
});

test('map cards follow the shared filter with a saved view; flows list a credential in order', async ({ page }) => {
  await page.goto('/p/shoplab-local/map');
  const map = page.getByRole('list', { name: 'API map' });
  const rows = map.locator('li button[aria-pressed]');
  await expect(rows.first()).toBeVisible();
  const all = await rows.count();

  // The filter is shared: narrowing it here narrows Endpoints too.
  await page.getByLabel('Filter text').fill('orders');
  await expect.poll(() => rows.count()).toBeLessThan(all);
  await page.getByRole('button', { name: 'Save view' }).click();
  await page.getByLabel('View name').fill('orders only');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.goto('/p/shoplab-local/endpoints');
  await expect(page.getByLabel('Filter text')).toHaveValue('orders');
  await page.getByRole('button', { name: 'Clear' }).click();
  await page.getByLabel('Saved views').selectOption('orders only');
  await expect(page.getByLabel('Filter text')).toHaveValue('orders');
  await page.getByRole('button', { name: 'Clear' }).click();

  // The shared filter narrows the map's cards: the map has no second search of its own.
  await page.goto('/p/shoplab-local/map');
  await expect(rows.first()).toBeVisible();
  await page.getByLabel('Filter text').fill('orders');
  await expect.poll(() => rows.count()).toBeLessThan(all);
  await expect(map.getByRole('listitem', { name: 'Resource /orders' })).toBeVisible();

  // A credential's calls, in order, on Relationships.
  await page.goto('/p/shoplab-local/relations?show=paths');
  await expect(page.getByRole('list', { name: /^Flow of / }).first().getByRole('listitem').first()).toBeVisible();
});

test('hosts and domains: grouped by domain and subdomain', async ({ page }) => {
  // Each root domain is a card; its hosts nest under their parent subdomain.
  await page.goto('/p/shoplab-local/hosts');
  await expect(page.getByRole('heading', { name: 'Hosts & subdomains' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Hosts view' }).getByRole('button', { name: 'grouped' })).toHaveAttribute('aria-pressed', 'true');
  const cards = page.getByRole('list', { name: 'Hosts by domain' });
  const shop = cards.getByRole('listitem', { name: 'Domain shoplab.test' });
  await expect(shop).toContainText('in scope');
  // Out-of-scope names are hidden until asked for.
  await expect(page.getByText('staging.shoplab.test').first()).toBeHidden();
  await page.getByRole('button', { name: /out-of-scope hosts? hidden/ }).click();
  await expect(shop.getByRole('button', { name: /staging/ })).toContainText('out of scope');
  // Find narrows the cards to matching hosts.
  await page.getByLabel('Find a host').fill('api.');
  await expect(shop.getByRole('button', { name: /staging/ })).toBeHidden();
  await page.getByLabel('Find a host').fill('');
  // A host's panel sits beside the cards and opens its endpoints.
  await shop.getByRole('button', { name: /^api/ }).first().click();
  const side = page.getByRole('region', { name: 'Host api.shoplab.test' });
  await expect(side).toContainText('answers HTTP');
  await expect(side.getByText('/api/orders/{id}')).toBeVisible();
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(shots, '16c-hosts-domains.png'), fullPage: false });
  // The table keeps the scope buttons: add a host the program confirmed, then take it out again.
  await page.getByRole('group', { name: 'Hosts view' }).getByRole('button', { name: 'table' }).click();
  await expect(page.getByRole('cell', { name: /api\.shoplab\.test/ }).first()).toBeVisible();
  const staging = page.getByRole('row', { name: /staging\.shoplab\.test/ });
  await staging.getByRole('button', { name: 'Add to scope…' }).click();
  await staging.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(staging).toContainText('in scope');
  await staging.getByRole('button', { name: 'Remove from scope' }).click();
  await staging.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(staging).toContainText('out');
  await page.goto('/p/shoplab-local/hosts');
  await page.getByRole('list', { name: 'Hosts by domain' }).getByRole('button', { name: /^api/ }).first().click();
  await page.getByRole('region', { name: 'Host api.shoplab.test' }).getByRole('link', { name: /Open all 4 in Endpoints/ }).click();
  await expect(page).toHaveURL(/\/endpoints\?q=api\.shoplab\.test/);
});

test('decoder, back from proxy, and how alive each host is', async ({ page }) => {
  await page.goto('/p/shoplab-local/decoder');
  await expect(page.getByRole('heading', { name: 'Decoder' })).toBeVisible();
  await page.getByLabel('Value to decode').fill(Buffer.from('user:1002').toString('base64'));
  await page.getByRole('button', { name: 'Decode' }).first().click();
  await expect(page.getByText('Looks like an ID:')).toBeVisible();
  await expect(page.getByRole('cell', { name: 'user:1001' })).toBeVisible();
  await page.screenshot({ path: join(shots, '33-decoder.png'), fullPage: false });

  await page.goto('/p/shoplab-local/returned');
  await expect(page.getByRole('heading', { name: 'Back from Proxy' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'ID / path' })).toBeVisible();
  await page.screenshot({ path: join(shots, '34-back-from-proxy.png'), fullPage: false });

  await page.goto('/p/shoplab-local/hosts');
  await expect(page.getByLabel('How alive the in-scope hosts are')).toContainText('answers HTTP');
  await expect(page.getByRole('button', { name: 'Alive only' })).toBeVisible();

  // WebSockets: frames from a browser HAR show under the upgrade request, masked.
  const wsHar = { log: { version: '1.2', creator: { name: 'e2e', version: '1' }, entries: [{
    startedDateTime: '2026-11-22T10:00:00.000Z', time: 1,
    request: { method: 'GET', url: 'wss://api.shoplab.test/api/live', httpVersion: 'HTTP/1.1', headers: [], queryString: [], cookies: [], headersSize: -1, bodySize: 0 },
    response: { status: 101, statusText: 'Switching Protocols', httpVersion: 'HTTP/1.1', headers: [], cookies: [], content: { size: 0, mimeType: '' }, redirectURL: '', headersSize: -1, bodySize: 0 },
    cache: {}, timings: { send: 0, wait: 1, receive: 0 },
    _webSocketMessages: [{ type: 'send', time: 1763805600, opcode: 1, data: '{"type":"subscribe","token":"FAKE-ws-EXAMPLE-123456"}' }, { type: 'receive', time: 1763805600.4, opcode: 1, data: '{"order":1001,"status":"paid"}' }],
  }] } };
  const up = await page.request.post('/api/programs/shoplab-local/imports', { headers: { 'X-ScopeLace-Client': '1' }, multipart: { file: { name: 'ws.har', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(wsHar)) } } });
  expect(up.status()).toBe(201);
  await page.goto('/p/shoplab-local/traffic?ws=1');
  await page.locator('tbody tr').first().click();
  const frames = page.getByRole('list', { name: 'WebSocket frames' });
  await expect(frames).toContainText('"paid"');
  await expect(frames).not.toContainText('FAKE-ws-EXAMPLE');

  // Traffic: the request opens beside the list, with copy and edit actions.
  await page.goto('/p/shoplab-local/traffic');
  await page.locator('tbody tr').first().click();
  await expect(page.getByRole('button', { name: 'Copy as curl' })).toBeVisible();
  await page.keyboard.press('j');
  await expect(page.locator('tbody tr[aria-selected="true"]')).toHaveCount(1);
  await page.screenshot({ path: join(shots, '03-traffic-detail.png'), fullPage: false });
});

test('rule packs: switch a pack on, off and out; suggested packs; live sync tabs', async ({ page }) => {
  await page.goto('/p/shoplab-local/rules');
  // It opens on the packs that are on, else all; every pack is one click away.
  await page.getByRole('button', { name: /^All \d+$/ }).click();
  const card = page.locator('li', { has: page.getByText('Go services', { exact: true }) });
  // Every pack has the same switch; switching on one not added yet adds it.
  const sw = card.getByRole('switch', { name: 'Go services on' });
  await expect(sw).not.toBeChecked();
  await card.getByText('Off', { exact: true }).click();
  await expect(sw).toBeChecked();
  await card.getByText('On', { exact: true }).click();
  await expect(card.getByText(/0 of 3 on/)).toBeVisible();
  await expect(sw).not.toBeChecked();
  await card.getByRole('button', { name: 'Remove pack' }).click();
  await expect(sw).not.toBeChecked();
  await expect(card.getByRole('button', { name: 'Remove pack' })).toHaveCount(0);
  await expect(page.getByText(/^Suggested: seen /).first()).toBeVisible();
  await page.screenshot({ path: join(shots, '29b-rule-packs.png'), fullPage: false });

  await page.goto('/p/shoplab-local/import');
  await page.getByRole('tab', { name: /OWASP ZAP/ }).click();
  await expect(page.getByLabel('ZAP API key')).toBeVisible();
  await page.getByRole('tab', { name: /Burp Suite/ }).click();
  await expect(page.getByRole('button', { name: 'Create a key for Burp' })).toBeVisible();
  await page.getByRole('tab', { name: /Caido/ }).click();

  await page.goto('/p/shoplab-local/js');
  await expect(page.getByRole('heading', { name: 'Routes in JavaScript' })).toBeVisible();
  await expect(page.getByText('Scripts read')).toBeVisible();
});

test('tool readers: build a reader for an unknown tool from a sample, try it, save it', async ({ page }) => {
  await page.goto('/p/shoplab-local/readers');
  await expect(page.getByRole('heading', { name: 'Tool readers' })).toBeVisible();
  await page.getByRole('button', { name: 'New reader' }).click();
  await page.getByLabel('Reader name').fill('Acme scanner');
  await page.getByLabel('Sample output').fill('{"check":"missing-auth","target":{"url":"https://api.shoplab.test/api/orders/1"},"risk":"P2"}');
  await expect(page.getByText('3 fields found in the sample')).toBeVisible();
  await page.getByLabel('Required fields').fill('check, target.url');
  await page.getByLabel('Field for URL').fill('target.url');
  await page.getByLabel('Field for Title').fill('check');
  await page.getByLabel('Field for Severity').fill('risk');
  await page.getByPlaceholder('P1=critical, P2=high, warn=medium').fill('P2=high');
  await page.getByRole('button', { name: 'Try on the sample' }).click();
  const result = page.getByLabel('Sample result');
  await expect(result).toContainText('Recognised');
  await expect(result).toContainText('high missing-auth');
  await page.screenshot({ path: join(shots, '35-tool-reader-builder.png'), fullPage: false });
  await page.getByRole('button', { name: 'Save reader' }).click();
  await expect(page.getByText('custom:acme-scanner')).toBeVisible();
  await page.getByRole('button', { name: 'Delete Acme scanner' }).click();
  await expect(page.getByText('custom:acme-scanner')).toHaveCount(0);
});

test('first-run tour: from Help, spotlight by spotlight, Esc ends it', async ({ page }) => {
  await page.goto('/p/shoplab-local/help');
  await page.getByRole('button', { name: 'Take the tour' }).click();
  const tour = page.getByRole('dialog', { name: 'Tour' });
  await expect(tour.getByRole('heading', { name: 'Welcome to ScopeLace' })).toBeVisible();
  await tour.getByRole('button', { name: /Next/ }).click();
  await expect(tour.getByRole('heading', { name: 'One program per authorization' })).toBeVisible();
  await tour.getByRole('button', { name: /Next/ }).click();
  await expect(tour.getByRole('heading', { name: 'Get traffic in' })).toBeVisible();
  await page.waitForTimeout(700);
  await page.screenshot({ path: join(shots, '37-tour.png'), fullPage: false });
  await page.keyboard.press('Escape');
  await expect(tour).toHaveCount(0);
});

test('callbacks (OAST): tagged payloads, an interactsh log, a callback linked to its endpoint', async ({ page }) => {
  await page.goto('/p/shoplab-local/callbacks');
  await page.getByLabel('Callback domain').fill('abc123.oast.example');
  const select = page.getByLabel('Endpoint for payloads');
  const value = await select.locator('option', { hasText: '/api/orders/{id}' }).first().getAttribute('value');
  await select.selectOption(value!);
  const row = page.getByRole('row', { name: /\(path\)/ });
  await expect(row).toContainText('abc123.oast.example');
  const tag = (await row.locator('div', { hasText: /^tag sl/ }).first().innerText()).replace('tag ', '');
  const log = JSON.stringify({ protocol: 'http', 'unique-id': 'cnq2v0ae2e0000000000000000000000', 'full-id': `${tag}.cnq2v0ae2e0000000000000000000000`, 'remote-address': '192.0.2.20', timestamp: '2026-11-22T10:00:00Z' });
  const up = await page.request.post('/api/programs/shoplab-local/imports', { headers: { 'X-ScopeLace-Client': '1' }, multipart: { file: { name: 'callbacks.json', mimeType: 'application/json', buffer: Buffer.from(log) } } });
  expect(up.status()).toBe(201);
  await page.reload();
  await expect(page.getByText('Points back to')).toBeVisible();
  await page.screenshot({ path: join(shots, '38-callbacks.png'), fullPage: false });
});

test('team work: share and merge panel, contributors', async ({ page }) => {
  await page.goto('/p/shoplab-local/settings');
  // One team panel: the shared folder first, sharing once by file folded under it.
  await page.getByText(/Share once by file/).click();
  await expect(page.getByText(/team and class work/)).toBeVisible();
  await expect(page.getByText('You (this computer)')).toBeVisible();
  await page.getByLabel('Your handle').fill('e2e-alice');
  await page.getByLabel('Share passphrase').fill('correct horse battery staple');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download file for teammates' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^shoplab-local-e2e-alice-\d{4}-\d{2}-\d{2}\.slbackup$/);
  await page.getByLabel('Teammate file').setInputFiles(await file.path());
  await page.getByLabel('Merge passphrase').fill('correct horse battery staple');
  await page.getByRole('button', { name: 'Merge into this program' }).click();
  await expect(page.getByText('Nothing new: everything in the file was already here.')).toBeVisible();
});

test('sidebar: one layout for everyone, related pages as tabs, the Lab group only in a lab', async ({ page }) => {
  await page.goto('/p/shoplab-local/overview');
  const side = page.getByRole('navigation', { name: 'Workspaces' });
  await expect(page.getByRole('radiogroup', { name: 'Sidebar' })).toHaveCount(0);
  // ShopLab is a lab: the Lab group shows.
  await expect(side.getByRole('link', { name: 'Missions', exact: true })).toBeVisible();
  // Twelve jobs, plus the two lab pages; no entry repeats its group's name.
  await expect(side.getByRole('link')).toHaveText(['Overview', 'Capture', 'Attack surface', 'Access & roles', 'Test cards', 'Workflows', 'Results', /^Test queue\d*$/, 'Findings', 'Report', 'Missions', 'Scorecard', /^Rules & tools\d*$/, 'Settings', 'Help']);
  await page.screenshot({ path: join(shots, '39-sidebar.png'), fullPage: false });
  // Pages folded into an entry are its tabs; the entry stays lit.
  await expect(side.getByRole('link', { name: 'Endpoints', exact: true })).toHaveCount(0);
  await side.getByRole('link', { name: 'Capture', exact: true }).click();
  await page.getByRole('navigation', { name: 'Traffic views' }).getByRole('link', { name: 'Endpoints' }).click();
  await expect(page).toHaveURL(/\/endpoints$/);
  await expect(side.getByRole('link', { name: 'Capture', exact: true })).toHaveClass(/bg-accent/);
  // Inside a stage the other stages are folded until asked for.
  await expect(side.getByRole('link', { name: 'Report', exact: true })).toHaveCount(0);
  await openStages(page);
  await side.getByRole('link', { name: /^Test queue( \d+ new)?$/ }).click();
  await expect(page.getByRole('navigation', { name: 'Next to test views' }).getByRole('link')).toHaveText(['Next to test', 'Endpoint queue', 'Checks']);
  await openStages(page);
  await side.getByRole('link', { name: 'Access & roles', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Access Matrix views' }).getByRole('link')).toHaveText(['Access Matrix', 'Roles side by side', 'Coverage by role', 'Compare Requests']);
  await openStages(page);
  await side.getByRole('link', { name: 'Results', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Back from Proxy views' }).getByRole('link')).toHaveText(['Back from Proxy', 'Run results']);
  await openStages(page);
  await side.getByRole('link', { name: 'Rules & tools', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Watch rules views' }).getByRole('link')).toHaveText(['Watch rules', 'Operations', 'AI models', 'Decoder', 'Callbacks (OAST)']);
  // The breadcrumb names the job, then the page.
  await expect(page.getByText('Rules & tools', { exact: true }).first()).toBeVisible();
  // Any other program has no Lab group.
  const plain = { schemaVersion: 1, id: 'no-lab', name: 'Not a lab', authorization: { source: 'Synthetic test program', confirmedBy: 'e2e', confirmedAt: '2026-11-20', allowsActiveTesting: false }, rules: [{ kind: 'include', host: 'app.plain.test' }], killSwitch: false };
  expect([201, 409]).toContain((await page.request.post('/api/programs', { headers: { 'X-ScopeLace-Client': '1' }, data: plain })).status());
  await page.goto('/p/no-lab/overview');
  await expect(side.getByRole('link', { name: 'Overview', exact: true })).toBeVisible();
  await expect(side.getByRole('link', { name: 'Missions', exact: true })).toHaveCount(0);
});

test('traffic query: a query finds matching requests, a mistake is pointed at, queries can be saved', async ({ page }) => {
  await page.goto('/p/shoplab-local/traffic');
  await page.getByRole('button', { name: 'More filters' }).click();
  const box = page.getByRole('textbox', { name: 'Query' });
  await box.fill('status:2xx and method=GET');
  await box.press('Enter');
  await expect(page).toHaveURL(/query=status%3A2xx/);
  await expect(page.getByText(/\d+ match(es)? in \d+ of \d+ requests/)).toBeVisible();
  await expect(page.locator('tbody tr').first()).toBeVisible();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByLabel('Saved queries').getByRole('button', { name: 'status:2xx and method=GET', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Fields' }).click();
  await page.screenshot({ path: join(shots, '42-traffic-query.png'), fullPage: false });
  await box.fill('status:2xx and');
  await box.press('Enter');
  await expect(page.getByLabel('Where the query is wrong')).toContainText('^ The query ends too early');
});

test('map: one Map with lenses; the focused endpoint stays when you switch lens', async ({ page }) => {
  await page.goto('/p/shoplab-local/map');
  const lenses = page.getByRole('navigation', { name: 'Endpoints by resource views' });
  // The page tabs: two map views first, then the other ways to understand the target. By resource and List are under "Show as".
  await expect(lenses.getByRole('link')).toHaveText(['Endpoints by resource', 'Tokens & IDs', 'Hosts & subdomains', 'Routes in JavaScript', 'Spec vs traffic', 'New since last import']);
  await expect(page.getByRole('navigation', { name: 'Map layout' }).getByRole('link')).toHaveText(['Cards', 'Flow', 'Folder list']);
  await page.getByRole('list', { name: 'API map' }).locator('li button[aria-pressed]').first().click();
  await expect(page).toHaveURL(/[?&]focus=/);
  const focus = new URL(page.url()).searchParams.get('focus')!;
  for (const go of [() => lenses.getByRole('link', { name: 'Tokens & IDs' }).click(), () => lenses.getByRole('link', { name: 'Endpoints by resource' }).click().then(() => page.getByRole('navigation', { name: 'Map layout' }).getByRole('link', { name: 'Folder list', exact: true }).click())]) {
    await go();
    await expect(page).toHaveURL(new RegExp(`focus=${focus}`));
    await expect(page.getByRole('region', { name: 'Focused endpoint' })).toBeVisible();
  }
  await page.screenshot({ path: join(shots, '43-map-lenses.png'), fullPage: false });
  await page.getByRole('region', { name: 'Focused endpoint' }).getByRole('link', { name: /Open endpoint/ }).click();
  await expect(page).toHaveURL(new RegExp(`/endpoints/${focus}$`));
});

test('light theme: the main pages, for the docs and a look at contrast', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('scopelace.theme', 'light'));
  for (const [path, name] of [['overview', '60-light-overview'], ['endpoints', '61-light-endpoints'], ['findings?view=list', '62-light-findings'], ['map', '63-light-map']] as const) {
    await page.goto(`/p/shoplab-local/${path}`);
    await expect(page.locator('html')).toHaveClass(/light/);
    await expect(page.getByRole('heading', { level: 1 }).or(page.locator('.react-flow__node').first()).first()).toBeVisible();
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(shots, `${name}.png`), fullPage: false });
  }
});

test('test accounts: paste a session once, open a request as that user', async ({ page }) => {
  await page.goto('/p/shoplab-local/endpoints');
  await page.getByRole('list', { name: 'Endpoints' }).getByRole('button').filter({ hasText: '/api/orders/{id}' }).click();
  await page.getByRole('link', { name: 'Open full page →' }).click();
  await page.getByRole('tab', { name: /Requests/ }).click();
  await page.getByRole('button', { name: /Add a test account|Test accounts/ }).click();
  const box = page.getByRole('region', { name: 'Test accounts' });
  await box.getByPlaceholder('alice, admin, viewer').fill('alice');
  await box.getByLabel('Session to paste').fill('GET / HTTP/1.1\nHost: api.shoplab.test\nCookie: sid=example-alice-session\nAuthorization: Bearer example-alice-token\n\n');
  await box.getByRole('button', { name: 'Add account' }).click();
  await expect(box.getByText('Cookie (1 cookie, 25 chars)')).toBeVisible();
  // The value itself is never shown.
  await expect(page.getByText('example-alice-session')).toHaveCount(0);
  await expect(page.getByRole('radio', { name: 'alice' })).toBeVisible();
  await page.getByRole('radio', { name: 'alice' }).click();
  await page.getByRole('region', { name: 'Test accounts' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, '44-test-accounts.png') });
  await box.getByRole('button', { name: 'Remove alice' }).click();
  await expect(page.getByRole('radio', { name: 'alice' })).toHaveCount(0);
});

test('discovery: start with no scope, see the hosts, add one, finish', async ({ page }) => {
  await page.goto('/new');
  await page.getByLabel('Program name').fill('Disco App');
  await page.getByLabel('Where the permission comes from').fill('Own app on this machine');
  await page.getByLabel('Confirmed by').fill('e2e');
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('button', { name: 'Next' })).toBeDisabled();
  await page.getByLabel(/Not sure yet: start in/).check();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Create this program' }).click();
  await expect(page).toHaveURL(/\/p\/disco-app\/discovery$/);
  await expect(page.getByText('Nothing in scope yet: no traffic is stored')).toBeVisible();
  // Traffic from a file: nothing is stored, the hosts are listed.
  await navTo(page, 'Import');
  await page.getByLabel('Traffic file').setInputFiles(harFile);
  await page.getByRole('button', { name: /Only list the \d+ hosts for Discovery/ }).click();
  await navTo(page, 'Overview');
  await expect(page.getByRole('region', { name: 'Discovery' })).toContainText('nothing is in scope yet');
  await page.getByRole('link', { name: 'Pick your hosts →' }).click();
  const shop = page.getByRole('region', { name: 'shoplab.test' });
  await expect(shop.getByText('api.shoplab.test')).toBeVisible();
  await page.screenshot({ path: join(shots, '45-discovery.png'), fullPage: true });
  await shop.getByRole('button', { name: 'Add api.shoplab.test to scope' }).click();
  await shop.getByRole('button', { name: 'Yes, add' }).click();
  await expect(shop.getByText('api.shoplab.test')).toHaveCount(0);
  await expect(page.getByText(/1 host in scope: their traffic is kept/)).toBeVisible();
  await page.getByRole('button', { name: 'Finish discovery' }).click();
  await expect(page.getByRole('button', { name: 'Back to discovery' })).toBeVisible();
  const scope = (await (await page.request.get('/api/programs/disco-app')).json()).scope;
  expect(scope.discovery).toBe(false);
  expect(scope.rules).toEqual([expect.objectContaining({ kind: 'include', host: 'api.shoplab.test' })]);
});

test('traffic at a glance, bounty tracker and the programs dashboard', async ({ page }) => {
  // Traffic: charts above the table; a click on a status class filters it.
  await page.goto('/p/shoplab-local/traffic');
  await page.getByRole('region', { name: 'Traffic summary' }).getByRole('button', { name: 'Charts' }).click();
  const glance = page.getByRole('region', { name: 'Traffic at a glance' });
  await expect(glance.getByText('How the app answered')).toBeVisible();
  // One time chart: live ranges, and all captured for imported files.
  const time = glance.getByRole('region', { name: 'Requests over time' });
  await time.getByRole('radio', { name: 'All captured' }).click();
  await expect(time).toContainText(/\d+ in all captured/);
  await page.screenshot({ path: join(shots, '46-traffic-glance.png') });
  await glance.getByRole('button', { name: /2xx success/ }).click();
  await expect(page).toHaveURL(/status=2xx/);
  await expect(page.getByLabel('Status', { exact: true })).toHaveValue('2xx');

  // A confirmed finding: track its submission to paid.
  await page.goto('/p/shoplab-local/findings?view=list');
  await page.getByRole('tab', { name: /Confirmed findings/ }).click();
  const card = page.getByRole('article').first();
  await card.getByRole('button', { name: 'Track where it was reported' }).click();
  await card.getByPlaceholder('#123456, PROJ-42 or a link').fill('#2048');
  await card.getByRole('button', { name: 'Save' }).click();
  const sub = card.getByRole('region', { name: 'Submission' });
  await expect(sub).toContainText('HackerOne');
  await sub.getByLabel('State where it was reported').selectOption('triaged');
  await sub.getByLabel('Payout').fill('500');
  await sub.getByLabel('Payout').blur();
  await sub.getByLabel('State where it was reported').selectOption('paid');
  await expect(sub).toContainText('$500 paid');

  await navTo(page, 'Tracking');
  await expect(page).toHaveURL(/\/tracking$/);
  await expect(page.getByRole('region', { name: 'Totals' })).toContainText('$500');
  await page.screenshot({ path: join(shots, '47-tracking.png'), fullPage: true });

  await page.goto('/programs');
  const shop = page.getByRole('listitem', { name: /ShopLab/ }).first();
  await expect(shop.getByText('Endpoints tested')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Reported findings, all programs' })).toContainText('$500');
  await page.screenshot({ path: join(shots, '48-programs-dashboard.png'), fullPage: true });
});

test('overview for a lead: vitals, where the work stands, team activity', async ({ page }) => {
  await page.goto('/p/shoplab-local');
  // Charts sit under Traffic and trends, one click away.
  await page.getByText(/^Traffic and trends/).click();
  const vitals = page.getByRole('region', { name: 'Vitals' });
  await expect(vitals.getByRole('radio', { name: /Requests stored/ })).toBeVisible();
  await vitals.getByRole('radio', { name: /Sign-in failures/ }).click();
  await expect(vitals).toContainText('A sudden climb usually means a test session expired');
  await vitals.getByRole('radio', { name: '30 days' }).click();
  await expect(vitals).toContainText('previous 30 days');
  await vitals.getByRole('radio', { name: /Requests stored/ }).click();
  await page.getByText(/More about this program/).click();
  await expect(page.getByRole('heading', { name: 'Investigation flow' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Findings pipeline' })).toContainText('Confirmed');
  await expect(page.getByRole('list', { name: 'Team activity' })).toBeVisible();
  await page.screenshot({ path: join(shots, '49-overview-lead.png'), fullPage: true });
  await vitals.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, '50-overview-vitals.png') });
  await page.getByRole('list', { name: 'Team activity' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, '51-overview-team.png') });
});

test('goal map: your goal, the endpoints and findings you link, how far it got', async ({ page }) => {
  await page.goto('/p/shoplab-local/goals');
  await expect(page.getByRole('heading', { name: 'Goal map' })).toBeVisible();
  await page.getByLabel('New goal').fill("Read another customer's order");
  await page.getByLabel('Why it matters').fill('Orders hold addresses and payment details.');
  await page.getByRole('button', { name: 'Add goal' }).click();
  const goals = page.getByRole('list', { name: 'Goals' });
  await expect(goals).toContainText("Read another customer's order");
  const pick = goals.getByLabel('Link an endpoint');
  const value = await pick.locator('option', { hasText: '/api/orders/{id}' }).first().getAttribute('value');
  await pick.selectOption(value!);
  await expect(goals).toContainText('/api/orders/{id}');
  const finding = goals.getByLabel('Link an idea or finding');
  await finding.selectOption({ index: 1 });
  await expect(goals).toContainText(/idea to check|confirmed|ruled out/);
  const map = page.getByRole('figure', { name: 'Goal map' }).or(page.getByLabel('Goal map')).first();
  await expect(map.getByText("Read another customer's order").first()).toBeVisible();
  await goals.getByRole('radio', { name: 'Met' }).click();
  await expect(goals.getByRole('radio', { name: 'Met' })).toHaveAttribute('aria-checked', 'true');
  // Cards say what they are and where they stand; lines are named in the legend.
  await expect(page.getByLabel('Legend')).toContainText('proves');
  await expect(map.getByText('Goal · met').first()).toBeVisible();
  await expect(map.getByText('checks').first()).toBeVisible();
  await page.screenshot({ path: join(shots, '56-goal-map.png') });
});

import { expect, test } from '@playwright/test';
import { E2E_USER, signIn } from './auth';

/* The Access Matrix hints, hiding checks, the analysis switches, the QA report and the phone menu, on the TeamBoard lab. */

const P = '/p/teamboard-demo';
const headers = { 'X-ScopeLace-Client': '1' };

test.beforeEach(async ({ page }) => {
  await signIn(page);
  const r = await page.request.post('/api/labs/teamboard/load', { headers });
  expect([201, 409]).toContain(r.status());
});

test('access matrix: the same object for several users, sizes, untried cells and a filter', async ({ page }) => {
  await page.goto(`${P}/access`);
  const table = page.getByRole('table').last();
  const row = table.getByRole('row').filter({ hasText: '/api/workspaces/{id}/tasks' }).filter({ hasText: 'same object, several users' }).first();
  await expect(row).toBeVisible();
  await expect(row.getByRole('link', { name: /ws-101\/tasks · compare/ })).toHaveAttribute('href', /\/compare\?a=.+&b=.+/);
  await expect(row).toContainText(/\d+× · [\d.]+ (B|kB)/);
  await page.getByRole('textbox', { name: 'Filter the matrix' }).fill('members');
  await expect(table.getByRole('row').filter({ hasText: '/tasks' })).toHaveCount(0);
  await expect(table.getByRole('row').filter({ hasText: '/members' }).first()).toBeVisible();
});

test('checks: hide one, find it under Hidden, show it again', async ({ page }) => {
  await page.goto(`${P}/checks?role=research`);
  const first = page.getByRole('article').first();
  await expect(first).toBeVisible();
  const title = (await first.getByRole('heading', { level: 3 }).textContent())!.trim();
  const before = await page.getByRole('article').count();
  await first.getByRole('button', { name: `Hide: ${title}` }).click();
  const form = page.getByRole('form', { name: 'Hide this check' });
  await form.getByRole('combobox', { name: 'Why' }).selectOption('expected');
  await form.getByRole('textbox', { name: 'Note' }).fill('by design for the lab');
  await form.getByRole('button', { name: 'Hide', exact: true }).click();
  await expect(page.getByRole('article')).toHaveCount(before - 1);
  await page.getByText(/^Hidden \(\d+\)$/).click();
  const hidden = page.getByRole('listitem').filter({ hasText: title });
  await expect(hidden).toContainText('Expected behaviour · this check · by design for the lab');
  await hidden.getByRole('button', { name: 'Show again' }).click();
  await expect(page.getByRole('article')).toHaveCount(before);
});

test('settings: switch automatic model analysis per program', async ({ page }) => {
  await page.goto(`${P}/settings`);
  const panel = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Automatic model analysis' }) });
  const events = panel.getByRole('checkbox', { name: /When something new happens/ });
  await expect(events).toBeChecked();
  await events.uncheck();
  await page.reload();
  await expect(panel.getByRole('checkbox', { name: /When something new happens/ })).not.toBeChecked();
  await panel.getByRole('checkbox', { name: /When something new happens/ }).check();
  await expect(panel.getByRole('checkbox', { name: /When something new happens/ })).toBeChecked();
});

test('report: worded for QA, with test results and a JUnit export', async ({ page }) => {
  await page.request.put('/api/programs/teamboard-demo/focus', { headers, data: { focus: 'qa' } });
  try {
    await page.goto(`${P}/report`);
    await expect(page.getByRole('heading', { name: /^QA test report: / })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'On this page' }).getByRole('link', { name: 'Test results' })).toBeVisible();
    const results = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Test results', exact: true }) });
    await expect(results.getByRole('group', { name: 'Filter by result' }).getByRole('button', { name: /Not run \d+/ })).toBeVisible();
    await page.getByRole('button', { name: 'Export…' }).click();
    await expect(page.getByRole('link', { name: 'JUnit XML', exact: true })).toHaveAttribute('href', '/api/programs/teamboard-demo/report/junit.xml');
  } finally {
    await page.request.put('/api/programs/teamboard-demo/focus', { headers, data: { focus: 'security' } });
  }
});

test('phone: the sidebar is a menu that opens, goes and closes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${P}/overview`);
  const side = page.getByRole('navigation', { name: 'Workspaces' });
  await expect(side).not.toBeInViewport();
  await page.getByRole('button', { name: 'Open the menu' }).click();
  await expect(side).toBeInViewport();
  await side.getByRole('link', { name: 'Findings', exact: true }).click();
  await expect(page).toHaveURL(/\/findings$/);
  await expect(side).not.toBeInViewport();
});

test('defects with expected and actual, and test runs saved per build and compared', async ({ page }) => {
  const api = '/api/programs/teamboard-demo';
  const eps = (await (await page.request.get(`${api}/endpoints`)).json()) as { id: string; pathTemplate: string }[];
  const ep = eps.find((e) => e.pathTemplate.includes('/members'))!;
  const made = (await (await page.request.post(`${api}/hypotheses`, { headers, data: { endpointId: ep.id, title: 'Members list shows removed users', rationale: 'Seen in the list.', verify: ['Open the members list'] } })).json()) as { id: string };
  await page.request.put('/api/programs/teamboard-demo/focus', { headers, data: { focus: 'qa' } });
  try {
    // Expected and actual, written in the finding's details and saved on leaving the field.
    await page.goto(`${P}/findings?open=${made.id}`);
    const expected = page.getByRole('textbox', { name: 'Expected result' });
    await expected.fill('Removed users are not listed');
    await page.getByRole('textbox', { name: 'Actual result' }).click();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await page.getByRole('textbox', { name: 'Actual result' }).fill('Two removed users are listed');
    await expected.click();
    await expect.poll(async () => ((await (await page.request.get(`${api}/hypotheses`)).json()) as { id: string; actual: string | null }[]).find((h) => h.id === made.id)?.actual).toBe('Two removed users are listed');
    expect((await page.request.post(`/api/hypotheses/${made.id}/decision`, { headers, data: { status: 'confirmed', severity: 'medium', notes: 'Seen with two accounts.' } })).status()).toBe(201);

    await page.goto(`${P}/report`);
    const card = page.locator('li[id^="finding-"]').filter({ hasText: 'Members list shows removed users' }).first();
    await expect(card.getByText('Removed users are not listed')).toBeVisible();
    await expect(card.getByText('Two removed users are listed')).toBeVisible();
    await page.getByRole('button', { name: 'Export…' }).click();
    await expect(page.getByRole('link', { name: 'Defects (CSV)' })).toHaveAttribute('href', `${api}/report/defects.csv`);

    // Two runs: the first passes the endpoint, the second fails it.
    await page.goto(`${P}/test-runs`);
    await expect(page.getByRole('heading', { name: 'Test runs', level: 1 })).toBeVisible();
    await page.request.put(`${api}/endpoints/${eps.find((e) => e.id !== ep.id)!.id}/review`, { headers, data: { status: 'tested' } });
    await page.getByRole('textbox', { name: 'Build or release' }).fill('1.0 (build 7)');
    await page.getByRole('button', { name: 'Save run' }).click();
    await expect(page.getByRole('status')).toContainText('Saved “1.0 (build 7)”');
    await page.getByRole('textbox', { name: 'Build or release' }).fill('1.1');
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Save and start the next run' }).click();
    await expect(page.getByRole('status')).toContainText(/Saved “1\.1”, \d+ endpoints and cases set back to not tested/);
    const runs = page.locator('section').filter({ has: page.getByRole('heading', { name: /^Saved runs \(\d+\)$/ }) });
    await expect(runs.getByText('1.0 (build 7)')).toBeVisible();
    await expect(runs.getByRole('link', { name: 'JUnit' }).first()).toHaveAttribute('href', /\/test-runs\/.+\/junit\.xml$/);

    // Compare: 1.1 against now shows the endpoint set back to not tested.
    const cmp = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Compare two runs' }) });
    await cmp.getByRole('combobox', { name: 'From' }).selectOption({ label: `1.1 · ${new Date().toISOString().slice(0, 10)}` });
    await cmp.getByRole('combobox', { name: 'To' }).selectOption('now');
    await expect(cmp.getByRole('group', { name: 'Filter by change' }).getByRole('button', { name: /Not run now [1-9]/ })).toBeVisible();
    await expect(cmp.getByRole('table', { name: 'Changes between the runs' }).getByText('Not run now').first()).toBeVisible();

    // The report lists the runs as a trend.
    await page.goto(`${P}/report`);
    await expect(page.getByRole('table', { name: 'Test runs' }).getByText('1.0 (build 7)')).toBeVisible();
  } finally {
    await page.request.put('/api/programs/teamboard-demo/focus', { headers, data: { focus: 'security' } });
  }
});

test('QA day: write a case, fail it, log the defect, retest it, and sign off a run against the gate', async ({ page }) => {
  const api = '/api/programs/teamboard-demo';
  const eps = (await (await page.request.get(`${api}/endpoints`)).json()) as { id: string; method: string; host: string; pathTemplate: string }[];
  const ep = eps.find((e) => e.pathTemplate.includes('/tasks'))!;
  await page.request.put(`${api}/focus`, { headers, data: { focus: 'qa' } });
  try {
    // Write a test case.
    await page.goto(`${P}/test-cases`);
    await page.getByRole('button', { name: 'New test case' }).click();
    const form = page.getByRole('form', { name: 'New test case' });
    await form.getByRole('textbox', { name: 'Title' }).fill('Archived tasks stay hidden');
    await form.getByRole('combobox', { name: /^Endpoint/ }).fill(`${ep.method} ${ep.host}${ep.pathTemplate}`);
    await form.getByRole('textbox', { name: /^Steps/ }).fill('Archive a task\nOpen the list');
    await form.getByRole('textbox', { name: 'Expected result' }).fill('The archived task is not listed');
    await form.getByRole('textbox', { name: /^Suites/ }).fill('smoke');
    await form.getByRole('button', { name: 'Add test case' }).click();
    const item = page.getByRole('listitem', { name: /TC-\d+ Archived tasks stay hidden/ });
    await expect(item).toBeVisible();

    // Fail it with what happened, then log the defect.
    await item.getByRole('group', { name: /^Result of TC-/ }).getByRole('button', { name: 'Fail' }).click();
    await item.getByRole('textbox', { name: 'Actual result' }).fill('The archived task is listed');
    await item.getByRole('button', { name: 'Mark failed' }).click();
    await expect(item.getByText('Actual: The archived task is listed')).toBeVisible();
    await item.getByRole('combobox', { name: /^Severity for/ }).selectOption('high');
    await item.getByRole('button', { name: 'Log defect' }).click();
    await expect(item.getByRole('link', { name: /Defect: Open Archived tasks stay hidden/ })).toBeVisible();

    // The gate is not met with an open high defect and a failed smoke case.
    await page.goto(`${P}/test-runs`);
    const ready = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Release readiness' }) });
    await expect(ready.getByText('Not ready now')).toBeVisible();
    await expect(ready.getByText(/No open high or worse defects/)).toBeVisible();

    // Mark it fixed and verify it in the Retest queue.
    await page.goto(`${P}/retest`);
    const d = page.getByRole('listitem', { name: 'Archived tasks stay hidden' });
    await d.getByRole('button', { name: 'Mark fixed' }).click();
    await d.getByRole('textbox', { name: 'Fixed in build' }).fill('3.1.0');
    await d.getByRole('form').getByRole('button', { name: 'Mark fixed' }).click();
    const waiting = page.locator('section').filter({ has: page.getByRole('heading', { name: /^Waiting for retest/ }) });
    await expect(waiting.getByRole('listitem', { name: 'Archived tasks stay hidden' })).toContainText('fixed in 3.1.0');
    await expect(waiting.getByText('The archived task is not listed')).toBeVisible();
    await waiting.getByRole('button', { name: 'Verify fixed' }).click();
    await waiting.getByRole('textbox', { name: 'Retested on build' }).fill('3.1.0');
    await waiting.getByRole('form').getByRole('button', { name: 'Verify fixed' }).click();
    await expect(page.getByRole('button', { name: /Show \d+ verified fixed/ })).toBeVisible();

    // Pass the case on the fixed build, save the smoke run and sign it off.
    await page.goto(`${P}/test-cases`);
    await page.getByRole('listitem', { name: /Archived tasks stay hidden/ }).getByRole('button', { name: 'Pass' }).click();
    await expect(page.getByRole('listitem', { name: /Archived tasks stay hidden/ }).getByText('Passed', { exact: true })).toBeVisible();
    await page.goto(`${P}/test-runs`);
    await page.getByRole('textbox', { name: 'Build or release' }).fill('3.1.0 RC');
    await page.getByRole('combobox', { name: 'Test cases' }).selectOption('smoke');
    await page.getByRole('button', { name: 'Save run' }).click();
    await expect(page.getByRole('status')).toContainText('Saved “3.1.0 RC”');
    const run = page.locator('section').filter({ has: page.getByRole('heading', { name: /^Saved runs/ }) }).getByRole('listitem').filter({ hasText: '3.1.0 RC' });
    await expect(run.getByText(/^Gate (met|not met)$/)).toBeVisible();
    await run.getByRole('button', { name: 'Sign off' }).click();
    const sign = run.getByRole('form', { name: 'Sign off 3.1.0 RC' });
    await sign.getByRole('textbox', { name: 'Signed off by' }).fill('QA lead');
    const note = sign.getByRole('textbox', { name: /^(Exceptions accepted|Note)/ });
    await note.fill('Regression suite run separately on staging');
    await sign.getByRole('radio', { name: 'Go: ship it' }).check();
    await sign.getByRole('button', { name: 'Record the decision' }).click();
    await expect(run.getByText(/Signed off: Go by QA lead/)).toBeVisible();

    // The report shows the case library and the decision.
    await page.goto(`${P}/report`);
    await expect(page.getByRole('table', { name: 'Test cases' }).getByText('Archived tasks stay hidden', { exact: true })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Test runs' }).getByText(/Go · QA lead/)).toBeVisible();
  } finally {
    await page.request.put(`${api}/focus`, { headers, data: { focus: 'security' } });
  }
});

test('QA mode: a short sidebar for QA, the rest under More tools; a finding reviewed by the model', async ({ page }) => {
  await page.request.put('/api/programs/teamboard-demo/focus', { headers, data: { focus: 'qa' } });
  try {
    await page.goto(`${P}/overview`);
    const nav = page.getByRole('navigation', { name: 'Workspaces' });
    for (const name of ['Overview', 'Import', 'Requests', 'Endpoints to test', 'Test cases', 'Coverage by role', 'Defects', 'Report']) await expect(nav.getByRole('link', { name, exact: true })).toBeVisible();
    // Security pages wait under More tools, folded.
    await expect(nav.getByRole('link', { name: 'Rules & tools' })).toHaveCount(0);
    await nav.getByRole('button', { name: /More tools/ }).click();
    for (const name of ['App map', 'Test queue', 'Access & roles', 'Results', 'Rules & tools']) await expect(nav.getByRole('link', { name, exact: true })).toBeVisible();
    await expect(nav.getByRole('link', { name: /Map tree/ })).toHaveCount(0);

    // Re-ask the model about a finding; use its wording for expected and actual.
    const eps = (await (await page.request.get('/api/programs/teamboard-demo/endpoints')).json()) as { id: string }[];
    const made = (await (await page.request.post('/api/programs/teamboard-demo/hypotheses', { headers, data: { endpointId: eps[0]!.id, title: 'Review me please', rationale: 'Other members see it.', verify: ['Open it as another member'] } })).json()) as { id: string };
    await nav.getByRole('link', { name: 'Defects', exact: true }).click();
    await expect(page).toHaveURL(/\/findings/);
    await page.goto(`${P}/findings?open=${made.id}`);
    const card = page.getByRole('article', { name: 'Review me please' });
    await card.getByRole('button', { name: 'Review this finding' }).click();
    await expect(card.getByText('Evidence is thin')).toBeVisible();
    await card.getByRole('button', { name: 'Use expected and actual' }).click();
    await expect(card.getByLabel('Expected result')).toHaveValue('403 for members of other workspaces');
    await expect.poll(async () => ((await (await page.request.get('/api/programs/teamboard-demo/hypotheses')).json()) as { id: string; expected: string | null }[]).find((h) => h.id === made.id)?.expected).toBe('403 for members of other workspaces');
    await page.request.delete(`/api/programs/teamboard-demo/hypotheses/${made.id}`, { headers });
  } finally {
    await page.request.put('/api/programs/teamboard-demo/focus', { headers, data: { focus: 'security' } });
  }
});

test('guided QA day: TeamBoard opens in QA mode with the ten-minute guide', async ({ page }) => {
  try {
    await page.goto('/new');
    await page.getByRole('button', { name: 'Start the QA day' }).click();
    await expect(page).toHaveURL(/\/p\/teamboard-demo\/overview/);
    await expect(page.getByRole('navigation', { name: 'Workspaces' }).getByRole('link', { name: 'Endpoints to test', exact: true })).toBeVisible();
    const steps = (await (await page.request.get('/api/programs/teamboard-demo/coverage/first-steps')).json()) as { focus: string; steps: { id: string; done: boolean }[] };
    expect(steps.focus).toBe('qa');
    expect(steps.steps.map((s) => s.id)).toEqual(['traffic', 'case', 'result', 'defect', 'retest', 'run', 'report']);
    // The guide stays until every step is done.
    if (steps.steps.some((s) => !s.done)) await expect(page.getByRole('heading', { name: 'Your first QA day' })).toBeVisible();
  } finally {
    await page.request.put('/api/programs/teamboard-demo/focus', { headers, data: { focus: 'security' } });
  }
});

test('QA mode: done for today on Overview, technical settings folded away', async ({ page }) => {
  await page.request.put('/api/programs/teamboard-demo/focus', { headers, data: { focus: 'qa' } });
  try {
    await page.goto(`${P}/overview`);
    const today = page.getByRole('region', { name: 'Done for today' });
    await expect(today).toBeVisible();
    await expect(today.getByRole('button', { name: 'Copy as a stand-up note' })).toBeVisible();
    await expect(today.getByText('open defects')).toBeVisible();

    // Charts and trends wait under one fold.
    await expect(page.getByRole('group', { name: 'Traffic and trends' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Investigation flow' })).toHaveCount(0);

    // Pages carry the names QA teams use; a QA page lights only its own sidebar entry.
    await page.goto(`${P}/test-next`);
    await expect(page.getByRole('heading', { level: 1, name: 'Endpoints to test' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Workspaces' }).getByRole('link', { name: 'Test queue', exact: true })).toHaveCount(0);
    await page.goto(`${P}/traffic`);
    await expect(page.getByRole('heading', { level: 1, name: 'Requests' })).toBeVisible();
    await page.goto(`${P}/findings`);
    await expect(page.getByRole('heading', { level: 1, name: 'Defects' })).toBeVisible();
    await expect(page.getByText('In your tracker: Jira, GitHub, GitLab or Linear')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Leads', exact: true })).toHaveCount(0);

    await page.goto(`${P}/settings`);
    await expect(page.getByRole('heading', { name: 'Team folder' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Background workers' })).toBeHidden();
    const sections = page.getByRole('radiogroup', { name: 'Settings section' });
    await sections.getByRole('radio', { name: 'Connections' }).click();
    await expect(page.getByRole('heading', { name: 'Background workers' })).toBeVisible();
    await sections.getByRole('radio', { name: 'Account and about' }).click();
    await expect(page.getByRole('heading', { name: 'About this install' })).toBeVisible();
  } finally {
    await page.request.put('/api/programs/teamboard-demo/focus', { headers, data: { focus: 'security' } });
  }
});

test('suggested test cases: pick from the traffic, add them, then they are not suggested again', async ({ page }) => {
  await page.goto(`${P}/test-cases`);
  await page.getByRole('button', { name: 'Suggest test cases' }).click();
  const panel = page.getByRole('region', { name: 'Suggested test cases' }).or(page.locator('section', { has: page.getByRole('heading', { name: 'Suggested test cases' }) })).first();
  await expect(panel.getByText(/another user's record is refused|another user’s record is refused/).first()).toBeVisible();
  // Keep only "another user's record" cases.
  for (const k of ['Works', 'Signed out', 'Invalid input', 'Unknown ID']) await panel.getByRole('button', { name: new RegExp(`^${k} \\d+$`) }).click();
  const add = panel.getByRole('button', { name: /^Add \d+ test cases?$/ });
  const n = Number((await add.textContent())!.match(/\d+/)![0]);
  expect(n).toBeGreaterThan(0);
  await add.click();
  await expect(panel.getByRole('status')).toContainText(`Added ${n} test case`);
  await panel.getByRole('button', { name: 'See them →' }).click();
  await expect(page.getByText(/another user's record is refused/).first()).toBeVisible();
  // A ranking tag explains itself.
  await page.goto(`${P}/test-next`);
  const tag = page.getByRole('button', { name: 'object ID in the path' }).first();
  await tag.click();
  await expect(page.getByRole('tooltip')).toContainText('send it with another user’s ID');
});

test('first look: where ScopeLace fits on the welcome page; the Access Matrix brought forward on Overview', async ({ page }) => {
  await page.goto('/new');
  await expect(page.getByRole('list', { name: 'Where ScopeLace fits' })).toContainText('ScopeLace never sends requests');
  await page.goto(`${P}/overview`);
  const hint = page.getByRole('region', { name: 'Access Matrix' });
  await expect(hint).toContainText('answered your test users differently');
  await hint.getByRole('link', { name: 'Open the Access Matrix →' }).click();
  await expect(page).toHaveURL(/\/access/);
});

test('cloud models: add a provider, see what would be sent, switch a program on and off; nothing is sent by the screens', async ({ page }) => {
  // The suite runs longer than a password confirmation lasts: confirm it again, as a person would when asked.
  expect((await page.request.post('/api/auth/step-up', { headers, data: { password: E2E_USER.password, purpose: 'e2e' } })).ok()).toBe(true);
  await page.goto(`${P}/ai`);
  const panel = page.locator('section', { has: page.getByRole('heading', { name: 'Cloud models (optional)' }) });
  await expect(panel.getByText('No provider added: nothing can be sent.')).toBeVisible();
  await panel.getByRole('button', { name: 'Add a provider' }).click();
  await panel.getByLabel('Provider', { exact: true }).selectOption('anthropic');
  await expect(panel.getByLabel('Model', { exact: true })).toHaveValue('claude-opus-5-5');
  await expect(panel.getByText('Sends to: Anthropic, USA')).toBeVisible();
  await panel.getByLabel('API key', { exact: true }).fill('sk-ant-FAKE-EXAMPLE');
  await panel.getByRole('button', { name: 'Save provider' }).click();
  const list = panel.getByRole('list', { name: 'Cloud model providers' });
  await expect(list).toContainText('sends to Anthropic, USA');
  await expect(list).toContainText('Key saved (never shown again)');
  await expect(page.locator('body')).not.toContainText('sk-ant-FAKE-EXAMPLE');

  try {
    await page.goto(`${P}/settings`);
    const prog = page.locator('section', { has: page.getByRole('heading', { name: 'AI for this program' }) });
    await expect(prog).toContainText('nothing leaves this computer');
    await prog.getByLabel('Cloud provider for this program').selectOption({ index: 1 });
    await prog.getByRole('button', { name: 'See what would be sent' }).click();
    await expect(prog.getByLabel('What would be sent')).toContainText('UNTRUSTED_TRAFFIC');
    await prog.getByRole('button', { name: /Switch on/ }).click();
    await expect(prog).toContainText('go to Anthropic');
    await expect(page.getByRole('link', { name: /AI sends to Anthropic, USA/ })).toBeVisible();
    await prog.getByRole('button', { name: 'Use the local model only' }).click();
    await expect(page.getByRole('link', { name: /AI sends to/ })).toHaveCount(0);
  } finally {
    await page.request.put('/api/programs/teamboard-demo/cloud', { headers, data: { enabled: false } });
    await page.goto(`${P}/ai`);
    await page.getByRole('button', { name: /^Remove Anthropic/ }).click();
    await expect(page.getByText('No provider added: nothing can be sent.')).toBeVisible();
  }
});

test('program picker: a menu of programs, then the actions; arrows move without leaving; the whole relationship map waits when it is a tangle', async ({ page }) => {
  await page.goto(`${P}/overview`);
  const picker = page.getByRole('button', { name: /^Program: .*Change program$/ });
  await expect(picker).toContainText('TeamBoard');
  await picker.click();
  const menu = page.getByRole('menu', { name: 'Programs' });
  await expect(menu.getByRole('menuitem', { name: /TeamBoard/ }).first()).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'New program or lab' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Manage programs' })).toBeVisible();
  // Arrowing through every item, past "New program", stays on this page until Enter.
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowDown');
  await expect(page).toHaveURL(/\/overview$/);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await picker.click();
  await menu.getByRole('menuitem', { name: 'Manage programs' }).click();
  await expect(page).toHaveURL(/\/programs$/);

  // Teamboard's links read as cards around one endpoint, never as one tangle.
  await page.goto(`${P}/relations?view=map`);
  await expect(page.getByRole('region', { name: 'Focused neighbourhood' })).toBeVisible();
  await expect(page.locator('.react-flow__node')).toHaveCount(0);
});

test('attack surface: Start here ranks untested endpoints with reasons; a folder is marked or skipped at once, and Undo puts it back', async ({ page }) => {
  const r = await page.request.post('/api/labs/filehub/load', { headers: { 'X-ScopeLace-Client': '1' } });
  expect([201, 409]).toContain(r.status());
  const P = '/p/filehub-demo';
  await page.goto(`${P}/map`);
  const start = page.getByRole('region', { name: 'Start here' });
  await expect(start.getByRole('listitem').first()).toBeVisible();
  expect(await start.getByRole('listitem').count()).toBeLessThanOrEqual(5);
  // Each one says why it is there.
  await expect(start.getByRole('listitem').first().getByRole('button').nth(1)).toBeVisible();
  // A row in Start here selects the endpoint, like a row of a card.
  await start.getByRole('listitem').first().getByRole('button').first().click();
  await expect(page.getByRole('region', { name: 'Selected endpoint', exact: true })).toBeVisible();

  // The folder list: mark a folder tested, then undo.
  await page.goto(`${P}/surface`);
  // Small programs open every folder already.
  const openAll = page.getByRole('button', { name: 'Open all' });
  if (await openAll.isVisible()) await openAll.click();
  const markBtn = page.getByRole('button', { name: /^Mark everything in .+ tested$/ }).first();
  await markBtn.click();
  const status = page.getByRole('status');
  await expect(status).toContainText(/marked tested: \d+ endpoints? changed\./);
  await status.getByRole('button', { name: 'Undo' }).click();
  await expect(status).toBeHidden();
  // Skip the untested of a folder; tested ones stay as they were.
  await page.getByRole('button', { name: /^Skip the untested in / }).first().click();
  await expect(status).toContainText(/skipped: \d+ endpoints? changed\./);
  await status.getByRole('button', { name: 'Undo' }).click();
  await expect(status).toBeHidden();
});

test('coverage by role: record a result per test user and environment, see the gaps, and what the traffic showed', async ({ page }) => {
  const r = await page.request.post('/api/labs/teamboard/load', { headers: { 'X-ScopeLace-Client': '1' } });
  expect([201, 409]).toContain(r.status());
  await page.goto('/p/teamboard-demo/role-coverage');
  await expect(page.getByRole('heading', { level: 1, name: 'Coverage by role' })).toBeVisible();
  const table = page.getByRole('table', { name: 'Coverage by role' });
  // One column per test user, then the guest.
  await expect(table.getByRole('columnheader', { name: 'Guest', exact: true })).toBeVisible();
  await page.getByLabel('Environment').fill('staging');
  await page.getByLabel('Environment').press('Enter');
  const first = table.getByRole('button', { name: /: Not recorded$/ }).first();
  const name = (await first.getAttribute('aria-label'))!.replace(/: Not recorded$/, '');
  await first.click();
  const panel = page.getByRole('region', { name: 'Selected cell' });
  await expect(panel.getByText('Observed in the captured traffic')).toBeVisible();
  await expect(panel).toContainText('staging');
  await panel.getByLabel('Note or evidence').fill('Checked on build 412');
  await panel.getByRole('group', { name: 'Record a result' }).getByRole('button', { name: 'Pending review' }).click();
  const cell = table.getByRole('button', { name: `${name}: Pending review` });
  await expect(cell).toBeVisible();
  await expect(page.getByRole('list', { name: 'Recorded results' })).toContainText('1 Pending review');
  await page.screenshot({ path: 'docs/screenshots/55-coverage-by-role.png', fullPage: false });
  // Another environment starts empty.
  await page.getByLabel('Environment').fill('production');
  await page.getByLabel('Environment').press('Enter');
  await expect(table.getByRole('button', { name: `${name}: Not recorded` })).toBeVisible();
  // Back to staging: the result and its note are there.
  await page.getByLabel('Environment').fill('staging');
  await page.getByLabel('Environment').press('Enter');
  await table.getByRole('button', { name: `${name}: Pending review` }).click();
  await expect(panel.getByLabel('Note or evidence')).toHaveValue('Checked on build 412');
  await panel.getByRole('button', { name: 'Clear' }).click();
  await expect(table.getByRole('button', { name: `${name}: Not recorded` })).toBeVisible();
  // Gaps: only rows where a test user called the endpoint with nothing recorded.
  await page.getByRole('button', { name: 'Called but not recorded' }).click();
  await expect(table.getByText('To record').first()).toBeVisible();
});

test('what changed: A before an import, B from it; new, changed, tested-then-changed and not seen, on a fixed map', async ({ page }) => {
  const headers = { 'X-ScopeLace-Client': '1' };
  const P = '/api/programs/change-demo';
  const scope = {
    schemaVersion: 1, id: 'change-demo', name: 'Change demo', focus: 'qa',
    authorization: { source: 'Synthetic test program', confirmedBy: 'e2e', confirmedAt: '2026-11-27', allowsActiveTesting: false },
    rules: [{ kind: 'include', host: 'api.change.test' }], killSwitch: false,
  };
  expect([201, 409]).toContain((await page.request.post('/api/programs', { headers, data: scope })).status());
  const entry = (path: string, at: string, body: unknown) => ({
    startedDateTime: at, time: 5,
    request: { method: 'GET', url: `https://api.change.test${path}`, httpVersion: 'HTTP/1.1', headers: [{ name: 'Cookie', value: 'session=FAKEalice1234' }], queryString: [] },
    response: { status: 200, statusText: 'OK', httpVersion: 'HTTP/1.1', headers: [{ name: 'Content-Type', value: 'application/json' }], content: { size: 20, mimeType: 'application/json', text: JSON.stringify(body) } },
  });
  const har = (entries: unknown[]) => Buffer.from(JSON.stringify({ log: { version: '1.2', creator: { name: 'e2e', version: '1' }, entries } }));
  const up = async (name: string, entries: unknown[]) => expect((await page.request.post(`${P}/imports`, { headers, multipart: { file: { name, mimeType: 'application/json', buffer: har(entries) } } })).ok()).toBe(true);
  await up('before.har', [entry('/api/orders', '2026-11-20T10:00:00.000Z', { id: 1, total: 5 }), entry('/api/legacy', '2026-11-20T10:00:01.000Z', { ok: true })]);
  const eps = (await (await page.request.get(`${P}/endpoints`)).json()) as { id: string; pathTemplate: string }[];
  const orders = eps.find((e) => e.pathTemplate === '/api/orders')!;
  await page.request.put(`${P}/endpoints/${orders.id}/review`, { headers, data: { status: 'tested' } });
  await up('after.har', [entry('/api/orders', '2026-11-27T10:00:00.000Z', { id: 1, total: 5, role: 'admin', email: 'a@example.test' }), entry('/api/summary', '2026-11-27T10:00:01.000Z', { n: 2 })]);

  await page.goto('/p/change-demo/changes');
  // QA names it after the build.
  await expect(page.getByRole('heading', { level: 1, name: 'Changed since last build' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Compare from import' })).toContainText('after.har');
  const kinds = page.getByRole('group', { name: 'Kinds of change' });
  await expect(kinds.getByRole('button', { name: /^1 Newly observed$/ })).toBeVisible();
  await expect(kinds.getByRole('button', { name: /^1 Answer changed$/ })).toBeVisible();
  await expect(kinds.getByRole('button', { name: /^1 Tested, changed since$/ })).toBeVisible();
  await expect(kinds.getByRole('button', { name: /^1 Not seen since$/ })).toBeVisible();
  const map = page.getByRole('region', { name: 'Change map' });
  await expect(map.getByRole('button', { name: /\/api\/summary.*NEW/ })).toBeVisible();
  await expect(map.getByRole('button', { name: /\/api\/legacy.*NOT SEEN/ })).toBeVisible();
  await page.screenshot({ path: 'docs/screenshots/56-what-changed.png', fullPage: false });

  // The changed, tested endpoint: what changed per user, A and B side by side, and back to untested.
  await map.getByRole('button', { name: /\/api\/orders/ }).click();
  const panel = page.getByRole('region', { name: 'Selected change' });
  await expect(panel).toContainText('Tested, changed since');
  await expect(panel.getByRole('link', { name: /A and B side by side/ })).toHaveAttribute('href', /\/compare\?a=.+&b=.+/);
  await panel.getByRole('button', { name: 'Back to untested' }).click();
  await expect(kinds.getByRole('button', { name: /^0 Tested, changed since$/ })).toBeVisible();
  // Switching a kind off hides its rows.
  await kinds.getByRole('button', { name: /Not seen since$/ }).click();
  await expect(map.getByRole('button', { name: /\/api\/legacy/ })).toHaveCount(0);
});

test('tokens & IDs: how tokens flow, issuer to token to where it was sent, as fixed lanes', async ({ page }) => {
  await page.goto(`${P}/relations?show=tokens`);
  const flows = page.getByRole('region', { name: 'How tokens flow' });
  await expect(flows).toBeVisible();
  const lane = flows.getByRole('listitem', { name: /from POST .*login/i }).first();
  await expect(lane).toBeVisible();
  await expect(lane).toContainText(/\d+ tokens? seen · sent to \d+ endpoints?/);
  // Named test users say whose tokens the lane carries.
  await expect(flows.getByRole('list', { name: 'Test users' }).first().getByRole('listitem').first()).toBeVisible();
  // Picking an endpoint in a lane puts it in the middle of the cards below.
  const target = lane.getByRole('button', { name: /GET / }).first();
  await target.click();
  await expect(page).toHaveURL(/focus=/);
  await expect(page.getByRole('heading', { name: 'Around one endpoint' })).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: 'docs/screenshots/57-token-flow.png', fullPage: false });
  // No sideways scroll on a phone: lanes stack top to bottom.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${P}/relations?show=tokens`);
  await expect(page.getByRole('region', { name: 'How tokens flow' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test('coverage by role: fill a column or a row at once, then undo', async ({ page }) => {
  await page.goto(`${P}/role-coverage`);
  const env = page.getByLabel('Environment');
  await env.fill('fill-e2e');
  await env.press('Enter');
  const counts = page.getByRole('list', { name: 'Recorded results' });
  await expect(counts.getByRole('listitem').filter({ hasText: 'N/A' })).toHaveText(/^0 N\/A/);
  await page.getByRole('button', { name: 'Fill column Guest' }).click();
  const bar = page.getByRole('group', { name: 'Fill cells' });
  await expect(bar).toContainText(/Fill the Guest column for the \d+ endpoints? shown in fill-e2e: \d+ cells?/);
  const n = Number((await bar.textContent())!.match(/: (\d+) cells?/)![1]);
  await bar.getByRole('button', { name: 'N/A' }).click();
  await expect(page.getByRole('status')).toContainText(`Set ${n} cell${n === 1 ? '' : 's'} to N/A in the Guest column.`);
  await expect(counts.getByRole('listitem').filter({ hasText: 'N/A' })).toHaveText(new RegExp(`^${n} N/A`));
  await page.screenshot({ path: 'docs/screenshots/58-coverage-fill.png', fullPage: false });
  // A row: every test user on one endpoint; Guest is already recorded, so only empty cells change.
  await page.getByRole('button', { name: /^Fill row / }).first().click();
  await bar.getByRole('button', { name: 'Verified' }).click();
  await expect(page.getByRole('status')).toContainText(/Set \d+ cells? to Verified in /);
  await page.getByRole('status').getByRole('button', { name: 'Undo' }).click();
  await expect(counts.getByRole('listitem').filter({ hasText: 'Verified' })).toHaveText(/^0 Verified/);
  await expect(counts.getByRole('listitem').filter({ hasText: 'N/A' })).toHaveText(new RegExp(`^${n} N/A`));
});

test('investigate: a test user with tokens, endpoints and shared IDs; follow an ID to everyone who asked for it', async ({ page }) => {
  await page.goto(`${P}/relations?show=investigate`);
  const inv = page.getByRole('region', { name: 'Investigate' });
  await expect(inv).toBeVisible();
  await inv.scrollIntoViewIfNeeded();
  // The first test user is drawn: a circle holding their tokens, the endpoints reached, the IDs answered.
  await expect(inv.getByRole('button', { name: /^Token / }).first()).toBeVisible();
  await expect(inv.getByRole('button', { name: /^Endpoint / }).first()).toBeVisible();
  const shared = inv.getByRole('button', { name: /^Object ID .*, also answered for / }).first();
  await expect(shared).toBeVisible();
  await page.screenshot({ path: 'docs/screenshots/59-investigate-user.png', fullPage: false });
  // Follow the ID: every user who asked for it, and what came back.
  await shared.click();
  await expect(page).toHaveURL(/inv=id%3A|inv=id:/);
  await expect(inv.getByRole('group', { name: /^Object ID .+: [2-9]\d* users/ })).toBeVisible();
  await inv.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'docs/screenshots/60-investigate-id.png', fullPage: false });
  // A user from there switches back to that user; an endpoint goes in the middle below.
  await inv.getByRole('button', { name: /; investigate / }).first().click();
  await expect(page).toHaveURL(/inv=user/);
  await inv.getByRole('button', { name: /^Endpoint / }).first().click();
  await expect(page).toHaveURL(/focus=/);
});

test('roles side by side: one folder tree, a column per role, where roles differ and a guest got in', async ({ page }) => {
  await page.goto(`${P}/roles`);
  await expect(page.getByRole('heading', { level: 1, name: 'Roles side by side' })).toBeVisible();
  const table = page.getByRole('table', { name: 'Roles side by side' });
  for (const name of ['Alice', 'Bob', 'Guest']) await expect(table.getByRole('columnheader', { name })).toBeVisible();
  // Opens on the first view with rows: TeamBoard has no refused-versus-reached row, but one workspace answered for several users.
  const rows = page.getByRole('group', { name: 'Rows to show' });
  await expect(rows.getByRole('button', { name: /^Roles differ 0/ })).toHaveAttribute('aria-pressed', 'false');
  await expect(rows.getByRole('button', { name: /^Same object, several users [1-9]/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(table.getByRole('link', { name: /^same object · ws-101/ }).first()).toHaveAttribute('href', /\/compare\?a=.+&b=.+/);
  await expect(table.getByLabel('Alice: reached').first()).toBeVisible();
  await page.screenshot({ path: 'docs/screenshots/61-roles-side-by-side.png', fullPage: false });
  await rows.getByRole('button', { name: /^Guest reached/ }).click();
  await expect(table.getByLabel('Guest: reached').first()).toBeVisible();
  // Not tried by every role: where to test next.
  await rows.getByRole('button', { name: /^Not tried by every role/ }).click();
  await expect(table.getByLabel(/: not tried$/).first()).toBeVisible();
  // Everything, then fold a folder; a role can be switched off.
  await rows.getByRole('button', { name: /^Everything/ }).click();
  await table.getByRole('button', { name: /^Fold / }).first().click();
  await expect(table.getByRole('button', { name: /^Open / }).first()).toBeVisible();
  await page.getByRole('group', { name: 'Roles shown' }).getByRole('button', { name: 'Guest' }).click();
  await expect(table.getByRole('columnheader', { name: 'Guest' })).toHaveCount(0);
});

test('flow: one host, its resources and endpoints left to right; untested bright with a score; click for details', async ({ page }) => {
  await page.goto(`${P}/map`);
  await page.getByRole('navigation', { name: 'Map layout' }).getByRole('link', { name: 'Flow' }).click();
  await expect(page).toHaveURL(/\/flow/);
  const flow = page.getByRole('group', { name: /^Flow of .+: \d+ resources, \d+ endpoints, \d+ not tested/ });
  await expect(flow).toBeVisible();
  await expect(flow.getByRole('button', { name: /^Resource \/workspaces: / })).toBeVisible();
  const first = flow.getByRole('button', { name: /^Endpoint .+: not tested yet, score \d+/ }).first();
  await expect(first).toBeVisible();
  await page.screenshot({ path: 'docs/screenshots/62-flow.png', fullPage: false });
  // A resource with more rows than shown opens them all.
  const more = flow.getByRole('button', { name: /^Show \d+ more in / }).first();
  if (await more.count()) {
    await more.click();
    await expect(flow.getByRole('button', { name: /^Show fewer in / }).first()).toBeVisible();
  }
  // Size: drawn at a fixed scale, or stretched to the width; full screen and back with Esc.
  const bar = page.getByRole('toolbar', { name: 'Flow view' });
  const width = async () => (await flow.boundingBox())!.width;
  await bar.getByRole('button', { name: 'Small' }).click();
  const small = await width();
  await bar.getByRole('button', { name: 'Large' }).click();
  expect(await width()).toBeGreaterThan(small * 1.4);
  await bar.getByRole('button', { name: 'Medium' }).click();
  await expect(bar.getByRole('button', { name: 'Medium' })).toHaveAttribute('aria-pressed', 'true');
  await bar.getByRole('button', { name: 'Full screen' }).click();
  const full = page.getByRole('dialog', { name: /full screen$/ });
  await expect(full).toBeVisible();
  // A layer over the whole app: the sidebar is covered, the flow and its size bar are inside.
  await expect(full.getByRole('toolbar', { name: 'Flow view' })).toBeVisible();
  expect(await page.evaluate(() => { const r = document.querySelector('[role=dialog]')!.getBoundingClientRect(); return [r.left, r.top, r.width === innerWidth]; })).toEqual([0, 0, true]);
  await page.screenshot({ path: 'test-results/flow-full.png' });
  await full.getByRole('button', { name: 'Exit full screen' }).click();
  await expect(full).toHaveCount(0);
  await bar.getByRole('button', { name: 'Full screen' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: /full screen$/ })).toHaveCount(0);
  // An endpoint opens its details beside the flow and stays focused across layouts.
  await first.click();
  await expect(page.getByRole('region', { name: 'Selected endpoint' }).first()).toBeVisible();
  await expect(page).toHaveURL(/focus=/);
  // In full screen the details stay beside the flow, inside the window.
  await bar.getByRole('button', { name: 'Full screen' }).click();
  const fs = page.getByRole('dialog', { name: /full screen$/ });
  const panel = fs.getByRole('region', { name: 'Selected endpoint' }).first();
  await expect(panel).toBeVisible();
  const box = (await panel.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.screenshot({ path: 'test-results/flow-full-selected.png' });
  await page.keyboard.press('Escape');
  await expect(fs).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Map layout' }).getByRole('link', { name: 'Cards' }).click();
  await expect(page).toHaveURL(/\/map\?.*focus=/);
});

test('test cases: assign to a tester, see Mine and Unassigned, assign the cases shown at once', async ({ page }) => {
  const api = '/api/programs/teamboard-demo';
  const me = ((await (await page.request.get(`${api}/test-cases/me`)).json()) as { name: string }).name;
  await page.goto(`${P}/test-cases`);
  await page.getByRole('button', { name: 'New test case' }).click();
  const form = page.getByRole('form', { name: 'New test case' });
  await form.getByRole('textbox', { name: 'Title' }).fill('Assigned: a guest cannot list members');
  await form.getByRole('combobox', { name: /^Assigned to/ }).fill(me);
  await form.getByRole('button', { name: 'Add test case' }).click();
  const item = page.getByRole('listitem', { name: /TC-\d+ Assigned: a guest cannot list members/ });
  await expect(item.getByText(`${me} (you)`)).toBeVisible();
  try {
    const who = page.getByRole('group', { name: 'Assigned to' });
    await who.getByRole('button', { name: /^Mine/ }).click();
    await expect(item).toBeVisible();
    await who.getByRole('button', { name: /^Unassigned/ }).click();
    await expect(item).toHaveCount(0);
    await who.getByRole('button', { name: 'Everyone' }).click();
    // Narrow the list to this case, then hand the cases shown to someone else.
    await page.getByRole('textbox', { name: 'Filter test cases' }).fill('Assigned: a guest');
    const bulk = page.getByRole('form', { name: 'Assign the cases shown' });
    await bulk.getByRole('combobox', { name: 'Assign to' }).fill('ana');
    await bulk.getByRole('button', { name: 'Assign the 1 shown' }).click();
    await expect(page.getByRole('status').filter({ hasText: '1 test case assigned to ana' })).toBeVisible();
    await expect(item.getByText('ana', { exact: true })).toBeVisible();
    await who.getByRole('button', { name: /^ana/ }).click();
    await expect(item).toBeVisible();
    await bulk.getByRole('button', { name: 'Unassign' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'left to anyone' })).toBeVisible();
  } finally {
    const cases = (await (await page.request.get(`${api}/test-cases`)).json()) as { id: string; title: string }[];
    const c = cases.find((x) => x.title === 'Assigned: a guest cannot list members');
    if (c) await page.request.delete(`${api}/test-cases/${c.id}`, { headers });
  }
});

test('report a problem: copy system details from Help, without addresses or tokens', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => undefined);
  await page.goto(`${P}/help`);
  await page.getByRole('textbox', { name: 'Search help' }).fill('report a problem');
  const topic = page.getByRole('region', { name: 'Report a problem' });
  await topic.getByRole('button', { name: 'Copy system details' }).click();
  const details = topic.getByLabel('System details');
  await expect(details).toContainText(/^ScopeLace \d+\.\d+\.\d+/);
  await expect(details).toContainText(/Browser: (Chrome|Chromium|Edge|Firefox|Safari) /);
  await expect(details).toContainText('Recent server errors and warnings');
  await expect(details).not.toContainText('teamboard');
  await expect(page.getByRole('status').filter({ hasText: /Copied|Copy was refused/ })).toBeVisible();
});

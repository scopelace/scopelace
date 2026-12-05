import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { signIn } from './auth';

/*
 * The whole-app audit: every page of every demo lab opens without a crash,
 * a console error or a server error, and shows its heading; at phone width
 * nothing scrolls sideways. Slow pages and 404s are recorded as warnings. The result
 * is written to test-results/page-audit.{json,md} for a person to read.
 */

const PAGES = [
  'overview', 'import', 'traffic', 'endpoints', 'contract', 'scope', 'discovery', 'map', 'flow', 'surface', 'relations', 'hosts', 'js',
  'review', 'checks', 'checks?role=qa', 'test-next', 'changes', 'access', 'roles', 'role-coverage', 'access?view=timeline', 'returned', 'runs', 'compare', 'decoder', 'callbacks',
  'rules', 'operations', 'ai', 'findings', 'leads', 'goals', 'tracking', 'retest', 'cards', 'workflows', 'test-cases', 'report', 'test-runs', 'journal', 'coverage', 'missions', 'scorecard',
  'notifications', 'settings', 'readers', 'audit', 'help',
];
const LABS = ['shoplab', 'teamboard', 'graphlab', 'walletlab', 'filehub'];
const SLOW_MS = 4000;

interface Row { program: string; page: string; ms: number; problems: string[]; warnings: string[] }

async function visit(page: Page, program: string, path: string, narrow: boolean): Promise<Row> {
  const problems: string[] = [];
  const warnings: string[] = [];
  const onError = (e: Error) => problems.push(`page error: ${e.message.split('\n')[0]}`);
  const onConsole = (m: { type(): string; text(): string }) => {
    // Failed resources are judged by their status below, not by the console line.
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) problems.push(`console: ${m.text().slice(0, 200)}`);
  };
  const onResponse = (r: { url(): string; status(): number; request(): { method(): string } }) => {
    const u = new URL(r.url());
    if (!u.pathname.startsWith('/api/')) return;
    const s = r.status();
    if (s >= 500) problems.push(`${r.request().method()} ${u.pathname} → ${s}`);
    else if (s === 400 || s === 422) problems.push(`${r.request().method()} ${u.pathname}${u.search} → ${s}`);
    else if (s === 404 && !/\/(attachments|report\/drafts)\/|\/scorecard$/.test(u.pathname)) warnings.push(`${r.request().method()} ${u.pathname} → 404`);
  };
  page.on('pageerror', onError);
  page.on('console', onConsole);
  page.on('response', onResponse);
  const t0 = Date.now();
  try {
    try {
      await page.goto(`/p/${program}/${path}`);
    } catch (e) {
      problems.push(`could not open: ${(e as Error).message.split('\n')[0]}`);
      return { program, page: path, ms: Date.now() - t0, problems, warnings };
    }
    await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => warnings.push('still loading after 20 s'));
    const h1 = page.locator('main h1, h1').first();
    if (!(await h1.isVisible().catch(() => false))) problems.push('no page heading');
    if (await page.getByText('This page hit an error').isVisible().catch(() => false)) problems.push('error boundary shown');
    if (narrow) {
      // The page area scrolls on its own, so measure inside it as well as the whole document.
      const over = await page.evaluate(() => {
        const main = document.getElementById('content');
        return Math.max(document.documentElement.scrollWidth - window.innerWidth, main ? main.scrollWidth - main.clientWidth : 0);
      });
      if (over > 2) problems.push(`scrolls sideways by ${over}px at phone width`);
      const sidebar = await page.evaluate(() => {
        const main = document.getElementById('content');
        return main ? Math.round(main.getBoundingClientRect().width) : 0;
      });
      if (sidebar < 300) problems.push(`page area only ${sidebar}px wide at phone width`);
    }
  } finally {
    page.off('pageerror', onError);
    page.off('console', onConsole);
    page.off('response', onResponse);
  }
  const ms = Date.now() - t0;
  if (!narrow && ms > SLOW_MS) warnings.push(`took ${(ms / 1000).toFixed(1)} s`);
  const heap = await page.evaluate(() => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0).catch(() => 0);
  if (heap > 300e6) warnings.push(`uses ${Math.round(heap / 1e6)} MB of memory`);
  return { program, page: path, ms, problems: [...new Set(problems)], warnings: [...new Set(warnings)] };
}

function write(rows: Row[], name: string) {
  const dir = join(process.cwd(), 'test-results');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${name}.json`), JSON.stringify(rows, null, 2));
  const bad = rows.filter((r) => r.problems.length || r.warnings.length);
  const md = [
    `# ${name}`,
    '',
    `${rows.length} page visits · ${rows.filter((r) => r.problems.length).length} with problems · ${rows.filter((r) => r.warnings.length).length} with warnings · slowest ${Math.max(...rows.map((r) => r.ms))} ms`,
    '',
    '| Program | Page | ms | Problems | Warnings |',
    '|---|---|---:|---|---|',
    ...bad.map((r) => `| ${r.program} | ${r.page} | ${r.ms} | ${r.problems.join('<br>')} | ${r.warnings.join('<br>')} |`),
  ].join('\n');
  writeFileSync(join(dir, `${name}.md`), `${md}\n`);
}

test.beforeEach(async ({ page }) => {
  await signIn(page);
  for (const lab of LABS) {
    const r = await page.request.post(`/api/labs/${lab}/load`, { headers: { 'X-ScopeLace-Client': '1' } });
    expect([201, 409], `${lab}: ${r.status()}`).toContain(r.status());
  }
});

test('every page of every lab opens cleanly', async ({ page: first, context }) => {
  test.setTimeout(900_000);
  const programs = ((await (await first.request.get('/api/programs')).json()) as { id: string }[]).map((p) => p.id);
  const rows: Row[] = [];
  for (const program of programs) {
    // A fresh tab per program, and a new one after a crash, so one bad page cannot hide the rest.
    let page = await context.newPage();
    const fresh = async () => {
      if (!page.isClosed()) await page.close().catch(() => undefined);
      page = await context.newPage();
    };
    page.on('crash', () => undefined);
    for (const p of PAGES) {
      const row = await visit(page, program, p, false);
      rows.push(row);
      if (row.problems.some((x) => x.startsWith('could not open'))) await fresh();
    }
    // One endpoint page and its tabs, per program.
    const eps = (await (await page.request.get(`/api/programs/${program}/endpoints`)).json()) as { id: string }[];
    if (eps[0]) rows.push(await visit(page, program, `endpoints/${eps[0].id}`, false));
    await page.close();
  }
  write(rows, 'page-audit');
  const problems = rows.flatMap((r) => r.problems.map((x) => `${r.program}/${r.page}: ${x}`));
  expect(problems, problems.join('\n')).toEqual([]);
});

test('every page fits a phone screen', async ({ page }) => {
  test.setTimeout(600_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const rows: Row[] = [];
  for (const p of PAGES) rows.push(await visit(page, 'teamboard-demo', p, true));
  write(rows, 'page-audit-phone');
  // A program link that no longer exists says so instead of showing empty pages.
  await page.goto('/p/no-such-program/overview');
  await expect(page.getByRole('heading', { name: 'This program does not exist' })).toBeVisible();
  const problems = rows.flatMap((r) => r.problems.map((x) => `${r.page}: ${x}`));
  expect(problems, problems.join('\n')).toEqual([]);
});

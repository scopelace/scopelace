#!/usr/bin/env node
/* global document, window, getComputedStyle -- page.evaluate callbacks run in the browser */
// `pnpm screens` (after `pnpm build`): a full-length screenshot of every page
// and tab in the sidebar, the sidebar itself, program setup and the programs
// list, saved in reference-screenshots/ with an index.html to browse them.
//
// It starts its own ScopeLace on a spare port with an empty data folder,
// loads the TeamBoard lab and adds a goal, the TeamBoard OpenAPI contract
// and the suggested rule packs, so pages show real content. Synthetic data
// only; nothing is sent anywhere. Options: --out <folder>, --width <px>,
// --light (also every page in the light theme).
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (f, d) => {
  const i = process.argv.indexOf(f);
  return i >= 0 ? process.argv[i + 1] : d;
};
const out = resolve(arg('--out', join(root, 'reference-screenshots')));
const WIDTH = Number(arg('--width', '1440'));
const LIGHT = process.argv.includes('--light');
const P = 'teamboard-demo';

/** Every page, in sidebar order: [group, path, title]. Tabs follow the page they belong to. */
const PAGES = [
  ['Start', '/programs', 'Programs'],
  ['Start', '/new', 'New program or lab'],
  ['Workspace', 'overview', 'Overview'],
  ['Workspace', 'scope', 'Scope & Targets'],
  ['Workspace', 'discovery', 'Discovery (tab)'],
  ['Workspace', 'import', 'Import'],
  ['Workspace', 'traffic', 'Traffic Explorer'],
  ['Workspace', 'traffic#open', 'Traffic Explorer: a request open'],
  ['Workspace', 'traffic#charts', 'Traffic Explorer: charts'],
  ['Workspace', 'endpoints', 'Endpoints (tab)'],
  ['Workspace', 'contract', 'Contract (tab)'],
  ['Workspace', 'endpoint', 'An endpoint page'],
  ['Investigate', 'hosts', 'Hosts & Domains'],
  ['Investigate', 'js', 'JavaScript Files (tab)'],
  ['Investigate', 'map', 'Map: API map'],
  ['Investigate', 'relations', 'Map: Relationships'],
  ['Investigate', 'relations?view=matrix', 'Map: Relationships as a matrix'],
  ['Investigate', 'surface', 'Map: Attack Surface'],
  ['Investigate', 'treemap', 'Surface Treemap'],
  ['Investigate', 'review', 'To review'],
  ['Investigate', 'checks', 'Checks (tab)'],
  ['Investigate', 'checks?role=qa', 'Checks, QA (tab)'],
  ['Investigate', 'test-next', 'Test Next (tab)'],
  ['Investigate', 'changes', 'Changes (tab)'],
  ['Investigate', 'access', 'Access Matrix'],
  ['Investigate', 'timeline', 'Session Timeline (tab)'],
  ['Investigate', 'returned', 'Back from Proxy'],
  ['Investigate', 'runs', 'Run results (tab)'],
  ['Investigate', 'compare', 'Compare Requests (tab)'],
  ['Investigate', 'decoder', 'Decoder (tab)'],
  ['Investigate', 'callbacks', 'Callbacks (OAST) (tab)'],
  ['Investigate', 'rules', 'Automation: Watch rules'],
  ['Investigate', 'operations', 'Automation: Modules (tab)'],
  ['Investigate', 'ai', 'Automation: AI (tab)'],
  ['Deliver', 'findings', 'Findings: board'],
  ['Deliver', 'findings?view=list', 'Findings: list'],
  ['Deliver', 'goals', 'Goal map (tab)'],
  ['Deliver', 'leads', 'Leads (tab)'],
  ['Deliver', 'tracking', 'Tracking (tab)'],
  ['Deliver', 'report', 'Report'],
  ['Deliver', 'journal', 'Notes (tab)'],
  ['Deliver', 'coverage', 'Coverage (tab)'],
  ['Lab', 'missions', 'Missions'],
  ['Lab', 'scorecard', 'Scorecard'],
  ['System', 'settings', 'Settings & Logs'],
  ['System', 'readers', 'Tool Readers (tab)'],
  ['System', 'audit', 'Audit Log (tab)'],
  ['System', 'notifications', 'Notifications (tab)'],
  ['System', 'help', 'Help'],
];

// ---------- a ScopeLace of its own ----------
const api = join(root, 'apps', 'api');
const work = mkdtempSync(join(tmpdir(), 'scopelace-screens-'));
const port = await new Promise((ok) => {
  const s = createServer().listen(0, '127.0.0.1', () => {
    const p = s.address().port;
    s.close(() => ok(p));
  });
});
const env = { ...process.env, SCOPELACE_DATA_DIR: work, SCOPELACE_PORT: String(port), SCOPELACE_INBOX_DIR: join(work, 'inbox'), SCOPELACE_AI_WORKER: '0', SCOPELACE_AUTO_ANALYSIS: '0', PRISMA_HIDE_UPDATE_MESSAGE: '1' };
if (spawnSync(process.execPath, ['scripts/migrate.mjs'], { cwd: api, env, stdio: 'ignore' }).status !== 0) throw new Error('migrate failed: run pnpm build first');
const server = spawn(process.execPath, ['dist/main.js'], { cwd: api, env, stdio: 'ignore' });
const stop = () => {
  server.kill();
  rmSync(work, { recursive: true, force: true, maxRetries: 5 });
};
process.on('exit', () => server.kill());
const base = `http://127.0.0.1:${port}`;
for (let i = 0; i < 120; i++) {
  try {
    if ((await fetch(`${base}/api/health`)).ok) break;
  } catch { /* starting */ }
  await new Promise((r) => setTimeout(r, 500));
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: WIDTH, height: 900 }, colorScheme: 'dark', deviceScaleFactor: 1 });
const req = ctx.request;
const H = { 'X-ScopeLace-Client': '1' };
const must = async (r, what) => {
  if (!r.ok()) throw new Error(`${what}: ${r.status()} ${(await r.text()).slice(0, 200)}`);
  return r.json().catch(() => null);
};
const user = { username: 'reviewer', password: 'long-FAKE-EXAMPLE-passphrase' };
await must(await req.post(`${base}/api/auth/setup`, { headers: H, data: user }), 'account');
await must(await req.post(`${base}/api/auth/step-up`, { headers: H, data: { password: user.password, purpose: 'screens' } }), 'step-up');
await must(await req.post(`${base}/api/labs/teamboard/load`, { headers: H }), 'lab');
// Content for the newer pages: the contract, rule packs, a goal with links, an idea.
await must(await req.post(`${base}/api/programs/${P}/imports`, { headers: H, multipart: { file: { name: 'teamboard-openapi.yaml', mimeType: 'application/yaml', buffer: readFileSync(join(root, 'examples/declared/teamboard-openapi.yaml')) } } }), 'contract');
const packs = (await must(await req.get(`${base}/api/programs/${P}/rules/packs`, { headers: H }), 'packs')) ?? [];
for (const p of packs.filter((x) => x.suggested).slice(0, 3)) await req.post(`${base}/api/programs/${P}/rules/packs/${p.id}`, { headers: H });
const eps = (await must(await req.get(`${base}/api/programs/${P}/endpoints`, { headers: H }), 'endpoints')) ?? [];
const tasks = eps.find((e) => e.pathTemplate.endsWith('/tasks/{id}')) ?? eps[0];
const me = eps.find((e) => e.pathTemplate === '/api/me') ?? eps[1];
const idea = await must(await req.post(`${base}/api/programs/${P}/hypotheses`, { headers: H, data: { endpointId: tasks.id, title: 'Bob reads a task of another workspace', rationale: 'Two users, the same task id, both answered 200.', verify: ['Repeat as bob with ws-102'] } }), 'idea');
const goal = await must(await req.post(`${base}/api/programs/${P}/goals`, { headers: H, data: { title: "Read another workspace's tasks", why: 'Workspaces are the tenant boundary.' } }), 'goal');
for (const body of [{ endpointId: tasks.id }, { endpointId: me.id }, { hypothesisId: idea.id }]) await req.post(`${base}/api/programs/${P}/goals/${goal.id}/links`, { headers: H, data: body });
await req.put(`${base}/api/programs/${P}/endpoints/${me.id}/review`, { headers: H, data: { status: 'tested' } });
await req.post(`${base}/api/programs/${P}/journal`, { headers: H, data: { text: 'Walked the app as alice, bob and dave; carol owns the other workspace.' } });

// ---------- the screenshots ----------
mkdirSync(out, { recursive: true });
// Start clean, so renamed pages leave no stale shots behind.
for (const f of readdirSync(out)) if (f.endsWith('.png')) rmSync(join(out, f));
const page = await ctx.newPage();
await page.addInitScript(() => {
  try {
    localStorage.setItem('scopelace.tour.v1', 'done');
  } catch { /* ignore */ }
});
const shots = [];
const shoot = async (theme) => {
  let n = 0;
  for (const [group, path, title] of PAGES) {
    n += 1;
    const url = path.startsWith('/') ? path : path === 'endpoint' ? `/p/${P}/endpoints/${tasks.id}` : `/p/${P}/${path}`;
    await page.setViewportSize({ width: WIDTH, height: 900 });
    await page.goto(`${base}${url.split('#')[0]}`);
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.waitForTimeout(1_000);
    // Views behind a click: a request opened in the inspector, the charts opened.
    if (path === 'traffic#open') await page.getByRole('row', { name: /\/api\/workspaces\/ws-101\/tasks\/5001/ }).first().click();
    if (path === 'traffic#charts') await page.getByRole('region', { name: 'Traffic summary' }).getByRole('button', { name: 'Charts' }).click();
    if (path.includes('#')) await page.waitForTimeout(800);
    // Grow the window to the page's full height, so the shot shows all of it.
    const h = await page.evaluate(() => {
      let best = document.documentElement.scrollHeight;
      for (const el of document.querySelectorAll('*')) {
        const s = getComputedStyle(el);
        if (/(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 10 && el.clientHeight > 400) best = Math.max(best, el.scrollHeight + (window.innerHeight - el.clientHeight));
      }
      return best;
    });
    await page.setViewportSize({ width: WIDTH, height: Math.min(8_000, Math.max(900, h)) });
    await page.waitForTimeout(400);
    const file = `${theme === 'light' ? 'light-' : ''}${String(n).padStart(2, '0')}-${title.toLowerCase().replace(/\(tab\)/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}.png`;
    await page.screenshot({ path: join(out, file) });
    shots.push({ group, title, file, theme });
    console.log(`${theme} ${file}`);
  }
  // The sidebar on its own, every group open.
  await page.setViewportSize({ width: WIDTH, height: 1_100 });
  await page.goto(`${base}/p/${P}/overview`);
  await page.waitForTimeout(800);
  const nav = page.locator('aside').first();
  const file = `${theme === 'light' ? 'light-' : ''}00-sidebar.png`;
  await nav.screenshot({ path: join(out, file) });
  shots.unshift({ group: 'Sidebar', title: 'Sidebar', file, theme });
};
await shoot('dark');
if (LIGHT) {
  await page.evaluate(() => {
    try {
      localStorage.setItem('scopelace.theme', 'light');
    } catch { /* ignore */ }
  });
  await page.emulateMedia({ colorScheme: 'light' });
  await shoot('light');
}
await browser.close();
stop();

// ---------- index.html to browse them ----------
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const groups = [...new Set(shots.map((s) => s.group))];
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ScopeLace screens</title>
<style>body{margin:0;font:14px system-ui,sans-serif;background:#0d1117;color:#d7dce2}main{max-width:1500px;margin:0 auto;padding:24px}h1{font-size:22px}h2{font-size:16px;margin:32px 0 10px;color:#9fb0ff}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px}a.card{display:block;border:1px solid #2a313b;border-radius:10px;overflow:hidden;color:inherit;text-decoration:none;background:#151a21}a.card:hover{border-color:#5b78ff}
.card img{display:block;width:100%;height:200px;object-fit:cover;object-position:top}.card span{display:block;padding:8px 10px}.muted{color:#8b95a1}</style></head><body><main>
<h1>ScopeLace: every page</h1><p class="muted">${shots.length} screenshots at ${WIDTH} px wide, TeamBoard lab (synthetic data), ${new Date().toISOString().slice(0, 10)}. Click one for the full page.</p>
${groups.map((g) => `<h2>${esc(g)}</h2><div class="grid">${shots.filter((s) => s.group === g).map((s) => `<a class="card" href="${s.file}"><img loading="lazy" src="${s.file}" alt="${esc(s.title)}"><span>${esc(s.title)}${s.theme === 'light' ? ' <span class="muted">(light)</span>' : ''}</span></a>`).join('')}</div>`).join('\n')}
</main></body></html>`;
writeFileSync(join(out, 'index.html'), html);
console.log(`\n${shots.length} screenshots in ${out}\nOpen ${join(out, 'index.html')}`);

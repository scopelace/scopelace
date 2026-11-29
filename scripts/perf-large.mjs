#!/usr/bin/env node
// `node scripts/perf-large.mjs [requests]` (default 500 000; PERF_BROWSER=0 skips the browser pass): a long
// engagement in one go. Starts the built app on a spare port with an empty
// data folder, imports synthetic traffic (several users, ~400 endpoints,
// errors and slow answers mixed in) in files of 50 000, then times the pages
// people open most. Prints a table and exits 1 when a page is too slow.
// Synthetic data only, on 127.0.0.1; nothing is sent anywhere.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TOTAL = Number(process.argv[2] ?? 500_000);
const PER_FILE = 50_000;
const BUDGET_MS = Number(process.env.PERF_BUDGET_MS ?? 5_000);
const api = join(root, 'apps', 'api');
const work = mkdtempSync(join(tmpdir(), 'scopelace-perf-'));
const port = await new Promise((ok) => {
  const s = createServer().listen(0, '127.0.0.1', () => {
    const p = s.address().port;
    s.close(() => ok(p));
  });
});
const env = { ...process.env, SCOPELACE_DATA_DIR: work, SCOPELACE_PORT: String(port), SCOPELACE_INBOX_DIR: join(work, 'inbox'), SCOPELACE_AI_WORKER: '0', SCOPELACE_AUTO_ANALYSIS: '0', SCOPELACE_MAX_UPLOAD_BYTES: String(400 * 1024 * 1024), PRISMA_HIDE_UPDATE_MESSAGE: '1' };
if (spawnSync(process.execPath, ['scripts/migrate.mjs'], { cwd: api, env, stdio: 'inherit' }).status !== 0) throw new Error('migrate failed');
const server = spawn(process.execPath, ['dist/main.js'], { cwd: api, env, stdio: ['ignore', 'ignore', 'inherit'] });
// Whatever happens, the server stops with this script.
process.on('exit', () => server.kill());
process.on('uncaughtException', (e) => {
  console.error(e);
  server.kill();
  process.exit(1);
});
const base = `http://127.0.0.1:${port}`;
for (let i = 0; i < 120; i++) {
  try {
    if ((await fetch(`${base}/api/health`)).ok) break;
  } catch { /* starting */ }
  await new Promise((r) => setTimeout(r, 500));
}

let cookie = '';
const H = () => ({ 'X-ScopeLace-Client': '1', 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) });
const call = async (method, path, body) => {
  const r = await fetch(`${base}${path}`, { method, headers: H(), ...(body && { body: JSON.stringify(body) }) });
  const set = r.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.json();
};
const user = { username: 'loadtest', password: 'long-FAKE-EXAMPLE-passphrase' };
await call('POST', '/api/auth/setup', user);
await call('POST', '/api/auth/step-up', { password: user.password, purpose: 'perf' });
const P = 'perf-app';
await call('POST', '/api/programs', { schemaVersion: 1, id: P, name: 'Perf app', authorization: { source: 'synthetic perf test', confirmedBy: 'perf', confirmedAt: '2026-11-24', allowsActiveTesting: false }, rules: [{ kind: 'include', host: 'api.perf.test' }] });

// ~400 endpoints: resources × verbs × depth, with ids; 4 users by cookie.
const RES = Array.from({ length: 40 }, (_, i) => `res${i}`);
const users = ['alice', 'bob', 'carol', 'dave'];
const entry = (n) => {
  const r = RES[n % RES.length];
  const kind = n % 10;
  const id = 1000 + (n % 97);
  const path = kind < 4 ? `/api/${r}/${id}` : kind < 6 ? `/api/${r}` : kind < 8 ? `/api/${r}/${id}/items` : `/api/${r}/${id}/items/${n % 13}`;
  const method = kind === 5 ? 'POST' : kind === 9 ? 'DELETE' : 'GET';
  const status = n % 53 === 0 ? 500 : n % 17 === 0 ? 403 : n % 29 === 0 ? 404 : 200;
  const t = new Date(Date.UTC(2026, 10, 1) + n * 1_500).toISOString();
  const u = users[n % users.length];
  return {
    startedDateTime: t, time: n % 101 === 0 ? 1_800 : 20 + (n % 40),
    request: { method, url: `https://api.perf.test${path}?page=${n % 5}`, httpVersion: 'HTTP/1.1', headers: [{ name: 'Cookie', value: `session=FAKE-${u}-EXAMPLE` }], queryString: [], headersSize: -1, bodySize: 0 },
    response: { status, statusText: '', httpVersion: 'HTTP/1.1', headers: [{ name: 'Content-Type', value: 'application/json' }], content: { size: 80, mimeType: 'application/json', text: JSON.stringify({ id, owner: u, items: [n % 7, n % 11], note: 'synthetic' }) }, headersSize: -1, bodySize: 80 },
    cache: {}, timings: { send: 0, wait: 20, receive: 0 },
  };
};

const t0 = Date.now();
for (let start = 0; start < TOTAL; start += PER_FILE) {
  const n = Math.min(PER_FILE, TOTAL - start);
  const har = JSON.stringify({ log: { version: '1.2', creator: { name: 'perf', version: '1' }, entries: Array.from({ length: n }, (_, i) => entry(start + i)) } });
  const form = new FormData();
  form.append('file', new Blob([har], { type: 'application/json' }), `perf-${start}.har`);
  const s = Date.now();
  const r = await fetch(`${base}/api/programs/${P}/imports`, { method: 'POST', headers: { 'X-ScopeLace-Client': '1', Cookie: cookie }, body: form });
  if (!r.ok) throw new Error(`import ${start}: ${r.status} ${(await r.text()).slice(0, 300)}`);
  const body = await r.json();
  console.log(`imported ${start + n}/${TOTAL} (${body.kept ?? '?'} kept) in ${((Date.now() - s) / 1000).toFixed(1)} s`);
}
const importS = (Date.now() - t0) / 1000;

const pages = [
  ['Overview stats', `/api/programs/${P}/stats`],
  ['Vitals (7 days)', `/api/programs/${P}/stats/vitals?window=7d`],
  ['Traffic notes', `/api/programs/${P}/stats/insights`],
  ['Work progress', `/api/programs/${P}/stats/progress`],
  ['Requests list', `/api/programs/${P}/exchanges?take=100`],
  ['Endpoints', `/api/programs/${P}/endpoints`],
  ['Query: status:5xx', `/api/programs/${P}/exchanges/search?query=${encodeURIComponent('status:5xx')}`],
  ['Coverage', `/api/programs/${P}/coverage`],
  ['First steps', `/api/programs/${P}/coverage/first-steps`],
  ['Test next', `/api/programs/${P}/test-next`],
  ['Relationships', `/api/programs/${P}/graph/relations`],
  ['Report', `/api/programs/${P}/report`],
  ['Checks (research)', `/api/programs/${P}/checks?role=research`],
  ['Checks (QA)', `/api/programs/${P}/checks?role=qa`],
  ['Endpoint insight', `/api/programs/${P}/insight/endpoints`],
  ['Access matrix', `/api/programs/${P}/auth-matrix`],
  ['Hosts', `/api/programs/${P}/graph/hosts`],
  ['Map tree', `/api/programs/${P}/graph/surface`],
  ['Changes', `/api/programs/${P}/changes`],
  ['Timeline', `/api/programs/${P}/timeline`],
  ['Rule packs', `/api/programs/${P}/rules/packs`],
  ['Rule matches', `/api/programs/${P}/rule-matches?status=new`],
  ['Findings', `/api/programs/${P}/hypotheses`],
  ['Retest queue', `/api/programs/${P}/retest-queue`],
  ['JavaScript files', `/api/programs/${P}/js-files`],
  ['Test runs', `/api/programs/${P}/test-runs`],
  ['Search', `/api/programs/${P}/search?q=res7`],
];
const rows = [];
for (const [name, path] of pages) {
  const s = Date.now();
  let ok = true;
  try {
    await call('GET', path);
  } catch (e) {
    ok = String(e.message).includes(': 404') ? 'n/a' : false;
    if (ok === false) console.error(`${name}: ${e.message}`);
  }
  rows.push({ page: name, ms: Date.now() - s, ok });
}
{
  const s = Date.now();
  let ok = true;
  try {
    await call('POST', `/api/programs/${P}/test-runs`, { name: 'perf run', environment: 'perf' });
  } catch (e) {
    ok = false;
    console.error(`Save a test run: ${e.message}`);
  }
  rows.push({ page: 'Save a test run', ms: Date.now() - s, ok });
}

// The pages as a person sees them: time until the page has drawn and its data calls are done.
const screens = [];
if (process.env.PERF_BROWSER !== '0') {
  const { chromium } = await import('@playwright/test');
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const name = cookie.split('=')[0];
  await ctx.addCookies([{ name, value: cookie.slice(name.length + 1), url: base }]);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const VIEWS = ['overview', 'traffic', 'endpoints', 'map', 'relations', 'hosts', 'review', 'test-next', 'checks', 'access', 'rules', 'findings', 'test-runs', 'report', 'coverage'];
  for (const v of VIEWS) {
    const s = Date.now();
    let ok = true;
    try {
      await page.goto(`${base}/p/${P}/${v}`, { waitUntil: 'networkidle', timeout: 120_000 });
      await page.locator('h1').first().waitFor({ timeout: 30_000 });
    } catch (e) {
      ok = false;
      console.error(`screen ${v}: ${String(e.message).split('\n')[0]}`);
    }
    screens.push({ page: `/${v}`, ms: Date.now() - s, ok: ok && errors.length === 0 });
    if (errors.length) console.error(`screen ${v}: ${errors.splice(0).join('; ')}`);
  }
  await browser.close();
}
server.kill();
rmSync(work, { recursive: true, force: true, maxRetries: 5 });

console.log(`\n${TOTAL.toLocaleString()} requests imported in ${importS.toFixed(0)} s (${Math.round(TOTAL / importS).toLocaleString()} per second)\n`);
console.log('Page'.padEnd(22), 'ms'.padStart(7), '  result');
for (const r of rows) console.log(r.page.padEnd(22), String(r.ms).padStart(7), ' ', r.ok === true ? (r.ms > BUDGET_MS ? 'SLOW' : 'ok') : r.ok === 'n/a' ? 'route not found' : 'FAILED');
if (screens.length) {
  console.log('\nScreen (browser)'.padEnd(23), 'ms'.padStart(7), '  result');
  for (const r of screens) console.log(r.page.padEnd(22), String(r.ms).padStart(7), ' ', r.ok ? (r.ms > BUDGET_MS ? 'SLOW' : 'ok') : 'FAILED');
}
rows.push(...screens);
const bad = rows.filter((r) => r.ok === false || (r.ok === true && r.ms > BUDGET_MS));
process.exitCode = bad.length ? 1 : 0;

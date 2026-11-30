#!/usr/bin/env node
// `node scripts/smoke-bundle.mjs [archive]`: proves a release bundle runs on
// this machine. Unpacks it into a temporary folder, starts its launcher with
// an empty data folder on a free port, waits for /api/health, checks the
// dashboard page is served and the sign-up screen is offered, then stops it.
// With no argument it takes the newest archive for this platform in release/.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const win = process.platform === 'win32';
const fail = (m) => {
  console.error(`\nBundle smoke test FAILED: ${m}`);
  process.exitCode = 1;
};

let archive = process.argv[2];
if (!archive) {
  const ext = win ? '.zip' : '.tar.gz';
  const dir = join(root, 'release');
  const found = readdirSync(dir).filter((f) => f.endsWith(ext)).map((f) => join(dir, f)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  archive = found[0];
  if (!archive) throw new Error('No bundle in release/. Run `pnpm package` first.');
}
archive = resolve(archive);
const name = basename(archive).replace(/\.(tar\.gz|zip)$/, '');

const work = mkdtempSync(join(tmpdir(), 'scopelace-smoke-'));
const port = await new Promise((ok) => {
  const s = createServer().listen(0, '127.0.0.1', () => {
    const p = s.address().port;
    s.close(() => ok(p));
  });
});

console.log(`Unpacking ${basename(archive)} into ${work}`);
const unpack = win
  ? spawnSync('tar.exe', ['-xf', archive, '-C', work], { stdio: 'inherit' }) // tar.exe built the zip; PowerShell's Expand-Archive differs between 5.1 and 7
  : spawnSync('tar', ['-xzf', archive, '-C', work], { stdio: 'inherit' });
if (unpack.status !== 0) throw new Error('Could not unpack the bundle.');

const dir = join(work, name);
if (!existsSync(join(dir, 'extensions', 'browser', 'manifest.json'))) throw new Error('The browser extension is missing from the bundle (extensions/browser).');
const launcher = win ? join(dir, 'scopelace.cmd') : join(dir, 'scopelace');
const env = { ...process.env, SCOPELACE_PORT: String(port), SCOPELACE_DATA_DIR: join(work, 'data'), SCOPELACE_INBOX_DIR: join(work, 'inbox') };
// No Node.js from the PATH: the bundle must use its own runtime.
env.PATH = win ? `${process.env.SystemRoot}\\System32;${process.env.SystemRoot}` : '/usr/bin:/bin';
const child = spawn(launcher, [], { cwd: dir, env, shell: win, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
child.stdout.on('data', (d) => (log += d));
child.stderr.on('data', (d) => (log += d));

const base = `http://127.0.0.1:${port}`;
const deadline = Date.now() + 90_000;
let up = false;
while (Date.now() < deadline && child.exitCode === null) {
  try {
    const r = await fetch(`${base}/api/health`);
    if (r.ok) {
      up = true;
      break;
    }
  } catch {
    /* not yet */
  }
  await new Promise((r) => setTimeout(r, 500));
}

try {
  if (!up) fail(`it did not answer on ${base}/api/health within 90 s.\n--- launcher output ---\n${log}`);
  else {
    const health = await (await fetch(`${base}/api/health`)).json();
    console.log(`Health: ${JSON.stringify(health)}`);
    const page = await (await fetch(`${base}/`)).text();
    if (!/<div id="root">/.test(page)) fail('the dashboard page was not served at /.');
    const setup = await fetch(`${base}/api/auth/status`);
    if (!setup.ok) fail(`/api/auth/status answered ${setup.status}.`);
    else console.log(`Auth status: ${JSON.stringify(await setup.json())}`);
  }
} finally {
  if (win) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
  else child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 1000));
  rmSync(work, { recursive: true, force: true, maxRetries: 5 });
}
if (!process.exitCode) console.log(`\nBundle smoke test passed: ${name} started from its own Node.js on port ${port}.`);

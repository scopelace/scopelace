#!/usr/bin/env node
// `pnpm start`: builds ScopeLace if needed, applies database migrations and
// starts it on http://127.0.0.1:8765. `pnpm start --lab` also starts the demo labs (ShopLab, TeamBoard, GraphLab, WalletLab, FileHub).
// Cross-platform: no shell features, so it runs the same on Windows.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Everything ScopeLace writes (database, keys, exports) is readable by this account only.
if (process.platform !== 'win32') process.umask(0o077);
const win = process.platform === 'win32';
const pnpm = win ? 'pnpm.cmd' : 'pnpm';
// No keyboard input for the children: pnpm runs package scripts in a background
// process group, and a step that touches the terminal (Prisma's migrate) would be
// stopped by the system and wait forever. Output still goes to this terminal; Ctrl+C still stops.
const opts = { cwd: root, stdio: ['ignore', 'inherit', 'inherit'], shell: win };
const withLab = process.argv.includes('--lab');
const rebuild = process.argv.includes('--rebuild');

const apiMain = join(root, 'apps/api/dist/main.js');
const dashIndex = join(root, 'apps/dashboard/dist/index.html');
const newest = (...files) => Math.max(...files.map((f) => (existsSync(f) ? statSync(f).mtimeMs : 0)));
/** Newest modification time of a file, or of any file under a folder (0 if it does not exist). */
const newestIn = (dir) => {
  if (!existsSync(dir)) return 0;
  if (!statSync(dir).isDirectory()) return statSync(dir).mtimeMs;
  let max = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    // The build writes the generated Prisma client itself, so it never counts as newer source.
    if (e.name === 'generated') continue;
    const p = join(dir, e.name);
    max = Math.max(max, e.isDirectory() ? newestIn(p) : statSync(p).mtimeMs);
  }
  return max;
};
const sources = ['package.json', 'pnpm-lock.yaml', 'packages/core/src', 'apps/api/src', 'apps/api/prisma', 'apps/dashboard/src', 'apps/dashboard/index.html'];
// Rebuild when output is missing, when asked, or when any source (an edit or a pull) is newer than the build.
const stale = !existsSync(apiMain) || !existsSync(dashIndex) || Math.max(...sources.map((s) => newestIn(join(root, s)))) > Math.min(newest(apiMain), newest(dashIndex));

if (rebuild || stale) {
  console.log('Building ScopeLace…');
  const b = spawnSync(pnpm, ['build'], opts);
  if (b.status !== 0) process.exit(b.status ?? 1);
}

// Settings are checked before anything starts, so a mistake is one clear line, not a stack trace.
const env = process.env;
const port = Number(env.SCOPELACE_PORT ?? 8765);
const host = env.SCOPELACE_HOST ?? '127.0.0.1';
if (!['127.0.0.1', '::1', 'localhost'].includes(host)) {
  console.error(`\nSCOPELACE_HOST=${host} is refused: ScopeLace only listens on this computer (127.0.0.1, ::1 or localhost), so nobody else on the network can reach your data.\nRemove SCOPELACE_HOST, or set it to 127.0.0.1.\n`);
  process.exit(1);
}
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(`\nSCOPELACE_PORT=${env.SCOPELACE_PORT} is not a port number (1 to 65535).\n`);
  process.exit(1);
}
/** Resolves true when nothing is listening on 127.0.0.1:port. */
const free = (p) =>
  new Promise((ok) => {
    const s = createServer();
    s.once('error', () => ok(false));
    s.once('listening', () => s.close(() => ok(true)));
    s.listen(p, '127.0.0.1');
  });
if (!(await free(port))) {
  console.error(`\nPort ${port} is already in use: ScopeLace (or another program) is already running on it.\nOpen http://127.0.0.1:${port} if it is ScopeLace, stop the other one, or start on another port:\n  ${win ? `$env:SCOPELACE_PORT=${port + 1}; pnpm start` : `SCOPELACE_PORT=${port + 1} pnpm start`}\n`);
  process.exit(1);
}

// Each child runs in its own process group, so stopping reaches the real
// programs and nothing is left running after ScopeLace stops.
const running = new Set();
let stopping = false;
const stopAll = (sig = 'SIGTERM') => {
  stopping = true;
  for (const c of running) {
    try {
      if (win) spawnSync('taskkill', ['/pid', String(c.pid), '/T', '/F'], { stdio: 'ignore' });
      else process.kill(-c.pid, sig);
    } catch {
      /* already gone */
    }
  }
};
const launch = (cmd, args, cwd, extra = {}) => {
  const c = spawn(cmd, args, { ...opts, cwd, detached: !win, env: { ...env, ...extra } });
  running.add(c);
  c.on('exit', () => running.delete(c));
  return c;
};

// ScopeLace itself: when it stops, everything stops.
const api = launch(pnpm, ['--filter', '@scopelace/api', 'start'], root);
api.on('exit', (code, signal) => {
  if (!stopping && code) console.error(`ScopeLace stopped with code ${code}`);
  stopAll();
  process.exit(code ?? (signal ? 0 : 0));
});

// The labs are deliberately vulnerable apps that scanners hit hard: one that
// stops is restarted (3 times a minute at most), and ScopeLace keeps running.
const LABS = [
  ['ShopLab', 'shoplab', 'SHOPLAB_PORT', 4100],
  ['TeamBoard', 'teamboard', 'TEAMBOARD_PORT', 4200],
  ['GraphLab', 'graphlab', 'GRAPHLAB_PORT', 4300],
  ['WalletLab', 'walletlab', 'WALLETLAB_PORT', 4400],
  ['FileHub', 'filehub', 'FILEHUB_PORT', 4500],
];
const startLab = (label, dir, restarts = []) => {
  const c = launch(process.execPath, ['server.mjs'], join(root, 'labs', dir));
  c.on('exit', (code, signal) => {
    if (stopping) return;
    const now = Date.now();
    const recent = [...restarts.filter((t) => now - t < 60_000), now];
    if (recent.length > 3) {
      console.error(`${label} stopped again (${signal ?? `code ${code}`}); it is left stopped. ScopeLace keeps running; restart the labs with pnpm start --lab.`);
      return;
    }
    console.error(`${label} stopped (${signal ?? `code ${code}`}); starting it again. ScopeLace keeps running.`);
    setTimeout(() => startLab(label, dir, recent), 1000);
  });
};
if (withLab) {
  for (const [label, dir, portVar, def] of LABS) {
    const p = Number(env[portVar] ?? def);
    if (!(await free(p))) {
      console.error(`${label} not started: port ${p} is already in use (a lab from an earlier start may still be running).`);
      continue;
    }
    startLab(label, dir);
  }
}

console.log(`\nScopeLace → http://127.0.0.1:${port}\n(first visit asks you to create your account; Ctrl+C stops)\n`);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { stopAll(sig === 'SIGHUP' ? 'SIGTERM' : sig); setTimeout(() => process.exit(0), 3000).unref(); });

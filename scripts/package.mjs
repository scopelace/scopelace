#!/usr/bin/env node
// `pnpm package`: builds a ready-to-run ScopeLace for THIS platform into
// release/: the API with its production dependencies, the dashboard, a
// launcher (scopelace / scopelace.cmd) and SHA256SUMS. No pnpm and no build
// needed on the machine that runs it, and no Node.js either: the bundle carries
// the Node.js binary that built it, so its native parts (SQLite) always match.
// Native parts are per platform, so CI runs this once per OS.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { arch, platform } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const win = process.platform === 'win32';
const pnpm = win ? 'pnpm.cmd' : 'pnpm';
const run = (cmd, args, cwd = root) => {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: win });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const os = { darwin: 'macos', linux: 'linux', win32: 'windows' }[platform()] ?? platform();
const name = `scopelace-${version}-${os}-${arch()}`;
const releaseDir = join(root, 'release');
const out = join(releaseDir, name);

if (!process.argv.includes('--no-build')) run(pnpm, ['build']);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// The API with production dependencies only (the core package is copied in, not linked).
// A plain folder tree (hoisted), not pnpm's links: a zip on Windows drops links (junctions) and the
// installed copy then could not find its packages; a tar keeps them, but plain folders work everywhere.
run(pnpm, ['--filter', '@scopelace/api', 'deploy', '--prod', '--legacy', '--config.node-linker=hoisted', join(out, 'app')]);
const links = [];
const findLinks = (dir) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isSymbolicLink()) links.push(p);
    else if (e.isDirectory()) findLinks(p);
  }
};
findLinks(join(out, 'app', 'node_modules'));
// Package launchers in node_modules/.bin are not needed by a running install.
for (const l of links.filter((p) => p.includes(`${join('node_modules', '.bin')}`))) rmSync(l, { force: true });
const left = links.filter((p) => !p.includes(join('node_modules', '.bin')));
if (left.length) {
  console.error(`The bundle's packages still contain ${left.length} link(s), which a zip cannot carry, e.g. ${left[0]}`);
  process.exit(1);
}
// Trim what a running install never reads: sources, tests, source maps, type declarations, docs.
// Migrations stay (scripts/migrate.mjs applies them, so the 200 MB Prisma CLI is not shipped).
for (const d of ['src', 'test', 'tsconfig.json', 'tsconfig.build.json', 'vitest.config.ts']) rmSync(join(out, 'app', d), { recursive: true, force: true });
const prune = (dir) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (['docs', 'test', 'tests', '__tests__', 'example', 'examples', '.github'].includes(e.name) && dir.includes('node_modules')) rmSync(p, { recursive: true, force: true });
      else prune(p);
    } else if (/\.(map|d\.ts|d\.mts|d\.cts|md|markdown)$/i.test(e.name) && !/^license/i.test(e.name)) rmSync(p, { force: true });
  }
};
prune(join(out, 'app', 'node_modules'));
for (const f of readdirSync(join(out, 'app', 'dist'), { recursive: true })) if (String(f).endsWith('.map')) rmSync(join(out, 'app', 'dist', String(f)), { force: true });
// The Node.js runtime: the same version that built the bundle (native modules were compiled for its ABI).
mkdirSync(join(out, 'runtime'), { recursive: true });
const runtimeNode = join(out, 'runtime', win ? 'node.exe' : 'node');
cpSync(selfContainedNode(), runtimeNode);
if (!win) chmodSync(runtimeNode, 0o755);
// Prove it runs on its own, with nothing from this machine's PATH or library folders.
const probe = spawnSync(runtimeNode, ['-p', 'process.versions.node'], { env: { PATH: win ? process.env.PATH : '/usr/bin:/bin' }, encoding: 'utf8' });
if (probe.status !== 0 || probe.stdout.trim() !== process.versions.node) {
  console.error(`The bundled Node.js does not start on its own:\n${probe.stderr || probe.stdout}`);
  process.exit(1);
}
// The dashboard sits where the API looks for it: <bundle>/dashboard/dist.
cpSync(join(root, 'apps/dashboard/dist'), join(out, 'dashboard', 'dist'), { recursive: true });
for (const f of ['LICENSE', 'NOTICE', 'README.md', 'SECURITY.md', 'CHANGELOG.md']) if (existsSync(join(root, f))) cpSync(join(root, f), join(out, f));
// The read-only MCP server for AI clients (Settings → Command line shows how to connect it).
cpSync(join(root, 'scripts', 'scopelace-mcp.mjs'), join(out, 'scopelace-mcp.mjs'));
if (existsSync(join(root, 'docs/threat-model.md'))) cpSync(join(root, 'docs/threat-model.md'), join(out, 'THREAT-MODEL.md'));
// The pre-recorded labs (Load on the welcome page), their scopes, the sample tool results and API documents.
for (const d of ['lab-captures', 'scopes', 'tool-results', 'declared']) if (existsSync(join(root, 'examples', d))) cpSync(join(root, 'examples', d), join(out, 'examples', d), { recursive: true });
// The ScopeLace Recorder browser extension (Chrome, Edge, Brave, Firefox): load the folder as an unpacked extension.
if (existsSync(join(root, 'extensions/browser'))) cpSync(join(root, 'extensions/browser'), join(out, 'extensions', 'browser'), { recursive: true, filter: (src) => !src.includes('node_modules') });
// Each pre-recorded lab's answer key (its planted bugs, for Missions and the Scorecard); the lab servers themselves stay in the source copy.
for (const lab of readdirSync(join(root, 'labs'))) {
  const key = join(root, 'labs', lab, 'answer-key.json');
  if (existsSync(key)) cpSync(key, join(out, 'labs', lab, 'answer-key.json'));
}

writeFileSync(
  join(out, 'scopelace'),
  `#!/bin/sh
# Starts ScopeLace ${version} on http://127.0.0.1:8765 (Ctrl+C stops). Data stays in ./data next to this file
# unless SCOPELACE_DATA_DIR says otherwise.
set -e
# Everything ScopeLace writes (database, keys, exports) is readable by this account only.
umask 077
DIR="$(cd "$(dirname "$0")" && pwd)"
export SCOPELACE_REPO_ROOT="$DIR"
export SCOPELACE_DATA_DIR="\${SCOPELACE_DATA_DIR:-$DIR/data}"
mkdir -p "$SCOPELACE_DATA_DIR"
NODE="$DIR/runtime/node"
[ -x "$NODE" ] || NODE=node
cd "$DIR/app"
"$NODE" scripts/migrate.mjs
exec "$NODE" dist/main.js
`,
);
chmodSync(join(out, 'scopelace'), 0o755);
writeFileSync(
  join(out, 'scopelace.cmd'),
  `@echo off\r
rem Starts ScopeLace ${version} on http://127.0.0.1:8765. Data stays in .\\data unless SCOPELACE_DATA_DIR is set.\r
setlocal\r
set "SCOPELACE_REPO_ROOT=%~dp0."\r
if "%SCOPELACE_DATA_DIR%"=="" set "SCOPELACE_DATA_DIR=%~dp0data"\r
if not exist "%SCOPELACE_DATA_DIR%" mkdir "%SCOPELACE_DATA_DIR%"\r
set "NODE=%~dp0runtime\\node.exe"\r
if not exist "%NODE%" set "NODE=node"\r
cd /d "%~dp0app"\r
"%NODE%" scripts\\migrate.mjs || exit /b 1\r
"%NODE%" dist\\main.js\r
`,
);
writeFileSync(
  join(out, 'START-HERE.txt'),
  `ScopeLace ${version} (${os}, ${arch()})

Node.js ${process.versions.node} is included (runtime/). Nothing to install.

  macOS / Linux:  ./scopelace
  Windows:        scopelace.cmd

Then open http://127.0.0.1:8765 and create your account. It listens on this
computer only. Your data is in the "data" folder next to the launcher.

Browser extension (optional): in Chrome, Edge or Brave open chrome://extensions,
turn on Developer mode, choose "Load unpacked" and pick the extensions/browser
folder here. In Firefox use about:debugging, "Load Temporary Add-on" and pick
extensions/browser/manifest.json.

Check the download first: compare its SHA-256 with SHA256SUMS on the release
page, and check where it was built with: gh attestation verify <file> --repo <owner>/scopelace
`,
);

/**
 * The Node.js binary to ship. The official builds (nodejs.org, CI's
 * setup-node, fnm, nvm) are self-contained and used as they are. Package
 * managers' builds (Homebrew, most Linux distributions) load dozens of shared
 * libraries from the system and would break on another computer: for those,
 * download the official build of the SAME version, check it against
 * nodejs.org's SHASUMS256.txt, and ship that instead.
 */
function selfContainedNode() {
  if (win) return process.execPath;
  const deps = platform() === 'darwin'
    ? spawnSync('otool', ['-L', process.execPath], { encoding: 'utf8' }).stdout.split('\n').slice(1).map((l) => l.trim().split(' ')[0]).filter(Boolean)
    : spawnSync('ldd', [process.execPath], { encoding: 'utf8' }).stdout.split('\n').map((l) => l.trim().split(' ')[0]).filter(Boolean);
  const system = platform() === 'darwin'
    ? (d) => d.startsWith('/usr/lib/') || d.startsWith('/System/')
    : (d) => /^(linux-vdso|ld-linux|\/lib.*ld-linux|libc\.|libm\.|libdl\.|librt\.|libpthread\.|libstdc\+\+\.|libgcc_s\.|libatomic\.)/.test(basename(d));
  const foreign = deps.filter((d) => !system(d));
  if (!foreign.length) return process.execPath;

  const v = process.versions.node;
  const plat = platform() === 'darwin' ? 'darwin' : 'linux';
  const file = `node-v${v}-${plat}-${arch()}.tar.gz`;
  const cache = join(releaseDir, '.node-cache');
  const bin = join(cache, `node-v${v}-${plat}-${arch()}`, 'bin', 'node');
  if (existsSync(bin)) return bin;
  console.log(`\nThis Node.js (${process.execPath}) needs ${foreign.length} libraries from this computer, so it cannot be shipped.\nUsing the official Node.js ${v} build from nodejs.org instead (same version, same native-module ABI).`);
  mkdirSync(cache, { recursive: true });
  const url = `https://nodejs.org/dist/v${v}/`;
  const get = (name) => {
    const r = spawnSync('curl', ['-fsSL', '-o', join(cache, name), url + name], { stdio: 'inherit' });
    if (r.status !== 0) {
      console.error(`Could not download ${url + name}. Package with an official Node.js (fnm install ${v}) instead.`);
      process.exit(1);
    }
  };
  get(file);
  get('SHASUMS256.txt');
  const want = readFileSync(join(cache, 'SHASUMS256.txt'), 'utf8').split('\n').find((l) => l.endsWith(`  ${file}`))?.split(' ')[0];
  const got = createHash('sha256').update(readFileSync(join(cache, file))).digest('hex');
  if (!want || want !== got) {
    console.error(`Checksum mismatch for ${file} (expected ${want}, got ${got}); not using it.`);
    process.exit(1);
  }
  run('tar', ['-xzf', file], cache);
  rmSync(join(cache, file), { force: true });
  return bin;
}

// One archive per platform, and its checksum.
const archive = win ? `${name}.zip` : `${name}.tar.gz`;
rmSync(join(releaseDir, archive), { force: true });
// tar.exe (Windows 10 and later) writes a standard zip (forward slashes); Compress-Archive in Windows PowerShell 5.1 does not.
if (win) run('tar.exe', ['-a', '-c', '-f', archive, name], releaseDir);
else run('tar', ['-czf', archive, name], releaseDir);
const sum = createHash('sha256').update(readFileSync(join(releaseDir, archive))).digest('hex');
writeFileSync(join(releaseDir, `${archive}.sha256`), `${sum}  ${archive}\n`);
console.log(`\nBuilt release/${archive}\nSHA-256 ${sum}`);

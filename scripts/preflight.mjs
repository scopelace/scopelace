#!/usr/bin/env node
// `pnpm preflight`: checks that this machine can run ScopeLace, and says what
// to do about anything missing. Read-only: it changes nothing. Works the same
// on macOS, Linux and Windows.
import { execFileSync } from 'node:child_process';
import { accessSync, constants, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const results = [];
const ok = (name, detail) => results.push({ level: 'ok', name, detail });
const warn = (name, detail, fix) => results.push({ level: 'warn', name, detail, fix });
const fail = (name, detail, fix) => results.push({ level: 'fail', name, detail, fix });

const port = Number(process.env.SCOPELACE_PORT ?? 8765);
const dataDir = process.env.SCOPELACE_DATA_DIR ?? join(root, 'data');
const ollamaUrl = process.env.SCOPELACE_OLLAMA_URL ?? 'http://127.0.0.1:11434';
const caidoUrl = process.env.SCOPELACE_CAIDO_URL ?? 'http://127.0.0.1:8083';

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function portOpen(host, p) {
  return new Promise((done) => {
    const s = createConnection({ host, port: p });
    s.setTimeout(800);
    s.once('connect', () => (s.destroy(), done(true)));
    s.once('timeout', () => (s.destroy(), done(false)));
    s.once('error', () => done(false));
  });
}

// Node
// The minimum comes from package.json "engines"; .nvmrc names the recommended LTS.
const want = Number(/(\d+)/.exec(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).engines.node)[1]);
const have = Number(process.versions.node.split('.')[0]);
if (have >= want) ok('Node.js', `v${process.versions.node}`);
else fail('Node.js', `v${process.versions.node}, need ${want} or newer`, `Install Node.js ${want} LTS from https://nodejs.org`);

// pnpm
try {
  const v = execFileSync(process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', ['--version'], { encoding: 'utf8', shell: process.platform === 'win32' }).trim();
  ok('pnpm', v);
} catch {
  fail('pnpm', 'not found', 'Run: corepack enable pnpm');
}

// Dependencies and build
if (existsSync(join(root, 'node_modules'))) ok('Dependencies', 'installed');
else fail('Dependencies', 'not installed', 'Run: pnpm install');
const built = existsSync(join(root, 'apps/api/dist/main.js')) && existsSync(join(root, 'apps/dashboard/dist/index.html'));
if (built) ok('Build', 'API and dashboard built');
else warn('Build', 'not built yet', 'pnpm start builds it automatically, or run: pnpm build');

// Data folder
try {
  mkdirSync(dataDir, { recursive: true });
  accessSync(dataDir, constants.W_OK);
  ok('Data folder', dataDir);
} catch (e) {
  fail('Data folder', `${dataDir} is not writable (${e.code ?? e.message})`, 'Set SCOPELACE_DATA_DIR to a folder you own');
}

// Port
try {
  const h = await getJson(`http://127.0.0.1:${port}/api/health`);
  ok('ScopeLace', `already running on http://127.0.0.1:${port} (v${h.version})`);
} catch {
  if (await portOpen('127.0.0.1', port)) fail(`Port ${port}`, 'in use by another program', `Stop it, or start ScopeLace with SCOPELACE_PORT=<other port>`);
  else ok(`Port ${port}`, 'free');
}

// Local model server (optional: AI features): Ollama, or an OpenAI-compatible server with SCOPELACE_MODEL_API=openai.
if ((process.env.SCOPELACE_MODEL_API ?? 'ollama').toLowerCase() === 'openai') {
  const url = process.env.SCOPELACE_MODEL_URL ?? 'http://127.0.0.1:1234';
  try {
    const list = await getJson(`${url}/v1/models`);
    const ids = (list.data ?? []).map((m) => m.id);
    if (ids.length) ok('Model server', `reachable (OpenAI-compatible); ${ids.length} model${ids.length === 1 ? '' : 's'}: ${ids.slice(0, 3).join(', ')}`);
    else warn('Model server', 'reachable, but no model is loaded', 'Load a model in LM Studio (or your server) first');
  } catch {
    warn('Model server', `not reachable at ${url}`, 'Optional. Start your OpenAI-compatible server (LM Studio, llama.cpp, vLLM) on this computer');
  }
} else try {
  const tags = await getJson(`${ollamaUrl}/api/tags`);
  const models = (tags.models ?? []).map((m) => m.name);
  const triage = process.env.SCOPELACE_MODEL_TRIAGE ?? 'qwen3:8b';
  if (models.includes(triage)) ok('Ollama', `reachable; ${triage} installed (${models.length} models)`);
  else warn('Ollama', `reachable, but ${triage} is not installed`, `Run: ollama pull ${triage}`);
} catch {
  warn('Ollama', `not reachable at ${ollamaUrl}`, 'Optional. For AI analysis install Ollama (https://ollama.com) and run: ollama pull qwen3:8b');
}

// Caido (optional: live sync)
if (await portOpen(new URL(caidoUrl).hostname, Number(new URL(caidoUrl).port || 80))) ok('Caido', `listening at ${caidoUrl}`);
else warn('Caido', `not running at ${caidoUrl}`, 'Optional. Needed only for live Caido sync; HAR/Burp files work without it.');

// Report
const icon = { ok: '✓', warn: '!', fail: '✗' };
console.log(`\nScopeLace ${pkg.version} · preflight · ${process.platform}/${process.arch}\n`);
for (const r of results) {
  console.log(`  ${icon[r.level]} ${r.name.padEnd(14)} ${r.detail}`);
  if (r.fix) console.log(`    ${' '.repeat(14)} → ${r.fix}`);
}
const failed = results.filter((r) => r.level === 'fail').length;
console.log(failed ? `\n${failed} problem(s) to fix before starting.\n` : '\nReady. Start with: pnpm start\n');
process.exit(failed ? 1 : 0);

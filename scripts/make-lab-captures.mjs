#!/usr/bin/env node
// Re-records the pre-made lab sessions in examples/lab-captures/ with a real
// browser. Run after changing a lab: `node scripts/make-lab-captures.mjs`.
// Each lab runs on its usual port (an already running copy is reset and used).
// Session tokens and JWT signatures are rewritten to FAKE…EXAMPLE values,
// the same value for the same token, so the files pass the secrets scan and
// ScopeLace still sees which requests share a credential.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { recordFileHub } from '../labs/filehub/record.mjs';
import { createFileHub } from '../labs/filehub/server.mjs';
import { recordGraphLab } from '../labs/graphlab/record.mjs';
import { createGraphLab } from '../labs/graphlab/server.mjs';
import { recordShopLab } from '../labs/shoplab/record.mjs';
import { createShopLab } from '../labs/shoplab/server.mjs';
import { recordTeamBoard } from '../labs/teamboard/record.mjs';
import { createTeamBoard } from '../labs/teamboard/server.mjs';
import { recordWalletLab } from '../labs/walletlab/record.mjs';
import { createWalletLab } from '../labs/walletlab/server.mjs';

const root = resolve(import.meta.dirname, '..');
const out = join(root, 'examples/lab-captures');
const LABS = [
  ['shoplab', 4100, createShopLab, recordShopLab],
  ['teamboard', 4200, createTeamBoard, recordTeamBoard],
  ['graphlab', 4300, createGraphLab, recordGraphLab],
  ['walletlab', 4400, createWalletLab, recordWalletLab],
  ['filehub', 4500, createFileHub, recordFileHub],
];

function listen(server, port) {
  return new Promise((ok) => {
    server.once('error', () => ok(false));
    server.listen(port, '127.0.0.1', () => ok(true));
  });
}

/** Rewrites every session token and JWT signature to a stable FAKE…EXAMPLE stand-in. */
function sanitize(text, map) {
  const fake = (orig) => {
    if (!map.has(orig)) map.set(orig, `FAKE${String(map.size + 1).padStart(3, '0')}EXAMPLE${orig.slice(0, 6)}`);
    return map.get(orig);
  };
  const tokens = new Set();
  for (const m of text.matchAll(/Bearer ([A-Za-z0-9._-]{16,})/g)) tokens.add(m[1]);
  for (const m of text.matchAll(/\\"token\\":\\"([A-Za-z0-9._-]{16,})\\"/g)) tokens.add(m[1]);
  for (const m of text.matchAll(/(?:session|tb_session)=([A-Za-z0-9_-]{16,})/g)) tokens.add(m[1]);
  for (const t of [...tokens].sort((a, b) => b.length - a.length)) {
    if (/FAKE/.test(t)) continue;
    const parts = t.split('.');
    // Keep a JWT's header and claims (they are lab data); replace only the signature.
    const replacement = parts.length === 3 && t.startsWith('eyJ') ? `${parts[0]}.${parts[1]}.${fake(parts[2])}` : fake(t);
    text = text.split(t).join(replacement);
  }
  return text;
}

const browser = await chromium.launch();
const map = new Map();
for (const [id, port, create, record] of LABS) {
  const server = create();
  const own = await listen(server, port);
  const base = `http://127.0.0.1:${port}`;
  if (!own) await fetch(`${base}/api/__lab/reset`, { method: 'POST' }).catch(() => {});
  const dir = join(out, id);
  const tmp = `${dir}.tmp`;
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  const files = await record(browser, base, tmp);
  for (const f of Object.values(files)) writeFileSync(f, sanitize(readFileSync(f, 'utf8'), map));
  rmSync(dir, { recursive: true, force: true });
  renameSync(tmp, dir);
  if (own) server.close();
  console.log(`${id}: ${Object.keys(files).join(', ')}${own ? '' : ' (used the copy already running)'}`);
}
await browser.close();

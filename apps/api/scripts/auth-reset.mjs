#!/usr/bin/env node
// Forgotten password: removes the local account(s) and every session, so the
// next visit to the dashboard shows first-run setup again. Programs, traffic
// and findings are kept. Only someone with access to this machine's files can
// run it, which is the same person who could read the database anyway.
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const here = dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.SCOPELACE_DATA_DIR ?? resolve(here, '..', '..', '..', 'data');
const url = process.env.DATABASE_URL ?? `file:${resolve(dataDir, 'scopelace.db')}`;
const file = url.replace(/^file:/, '');

if (!existsSync(file)) {
  console.error(`No database at ${file}. Nothing to reset.`);
  process.exit(1);
}
if (!process.argv.includes('--yes')) {
  console.log(`This removes the sign-in account(s) from ${file}.`);
  console.log('Programs, traffic and findings stay. Run again with --yes to do it:');
  console.log('  pnpm auth:reset --yes');
  process.exit(0);
}
const db = new Database(file);
const users = db.prepare('SELECT COUNT(*) AS n FROM "User"').get().n;
db.transaction(() => {
  db.prepare('DELETE FROM "Session"').run();
  db.prepare('DELETE FROM "User"').run();
  db.prepare(
    `INSERT INTO "AuditEvent" (id, at, actor, action, targetType, targetId) VALUES (?, ?, 'local-console', 'auth.reset', 'user', 'all')`,
  ).run(`reset-${Date.now()}`, new Date().toISOString().replace('Z', '+00:00'));
})();
db.close();
console.log(`Removed ${users} account(s). Open the dashboard to create a new one.`);

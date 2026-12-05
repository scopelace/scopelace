#!/usr/bin/env node
// Applies prisma/migrations/*/migration.sql to the SQLite database, the way
// `prisma migrate deploy` does, using the same _prisma_migrations table and
// checksums so the two stay interchangeable. Release bundles use this so
// they do not need to ship the Prisma CLI (about 200 MB).
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const here = dirname(fileURLToPath(import.meta.url));
const migrations = resolve(here, '..', 'prisma', 'migrations');
const dataDir = process.env.SCOPELACE_DATA_DIR ?? resolve(here, '..', '..', '..', 'data');
const url = process.env.DATABASE_URL ?? `file:${join(dataDir, 'scopelace.db')}`;
if (!url.startsWith('file:')) {
  console.error('Only SQLite file databases are supported');
  process.exit(1);
}
const file = url.slice('file:'.length);
mkdirSync(dirname(file), { recursive: true });

const db = new Database(file);
db.exec(`CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "checksum" TEXT NOT NULL,
  "finished_at" DATETIME,
  "migration_name" TEXT NOT NULL,
  "logs" TEXT,
  "rolled_back_at" DATETIME,
  "started_at" DATETIME NOT NULL DEFAULT current_timestamp,
  "applied_steps_count" INTEGER UNSIGNED NOT NULL DEFAULT 0
)`);

const done = new Map(db.prepare('SELECT migration_name, checksum FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL').all().map((r) => [r.migration_name, r.checksum]));
const names = existsSync(migrations) ? readdirSync(migrations, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort() : [];
let applied = 0;
// An existing database gets a copy beside it before anything changes it; the three newest are kept.
if (done.size && names.some((n) => !done.has(n)) && existsSync(file) && statSync(file).size > 0) {
  const folder = join(dirname(file), 'backups');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const copy = join(folder, `before-update-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
  db.prepare('VACUUM INTO ?').run(copy);
  chmodSync(copy, 0o600);
  for (const old of readdirSync(folder).filter((f) => f.startsWith('before-update-')).sort().slice(0, -3)) rmSync(join(folder, old));
  console.log(`Saved a copy of the database first: ${copy}`);
}
for (const name of names) {
  const sql = readFileSync(join(migrations, name, 'migration.sql'), 'utf8');
  const checksum = createHash('sha256').update(sql).digest('hex');
  if (done.has(name)) {
    if (done.get(name) !== checksum) console.warn(`warning: migration ${name} was changed after it was applied`);
    continue;
  }
  const id = randomUUID();
  db.prepare('INSERT INTO "_prisma_migrations" (id, checksum, migration_name, started_at, applied_steps_count) VALUES (?, ?, ?, ?, 0)').run(id, checksum, name, Date.now());
  try {
    db.transaction(() => db.exec(sql))();
  } catch (err) {
    db.prepare('UPDATE "_prisma_migrations" SET logs = ? WHERE id = ?').run(String(err?.message ?? err), id);
    console.error(`Migration ${name} failed: ${err?.message ?? err}`);
    process.exit(1);
  }
  db.prepare('UPDATE "_prisma_migrations" SET finished_at = ?, applied_steps_count = 1 WHERE id = ?').run(Date.now(), id);
  applied++;
}
db.close();
console.log(applied ? `Applied ${applied} migration${applied === 1 ? '' : 's'}.` : 'Database is up to date.');

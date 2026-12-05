import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
// @ts-expect-error the database driver ships without type declarations
import Database from 'better-sqlite3';
import { afterAll, describe, expect, it } from 'vitest';
import { isNewer, latestRelease } from '../src/system/update-check';

const dir = mkdtempSync(join(tmpdir(), 'scopelace-update-test-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('update check', () => {
  it('compares versions as numbers', () => {
    expect(isNewer('v1.10.0', '1.9.9')).toBe(true);
    expect(isNewer('1.1.0', '1.1.0')).toBe(false);
    expect(isNewer('1.0.9', '1.1.0')).toBe(false);
    expect(isNewer('nightly', '1.1.0')).toBe(false);
  });

  it('reads only the version from the answer', async () => {
    const answer = (async () => new Response(JSON.stringify({ tag_name: 'v1.2.0', html_url: 'https://elsewhere.example' }))) as typeof fetch;
    expect(await latestRelease('1.1.0', answer)).toEqual({ current: '1.1.0', latest: '1.2.0', newer: true, page: 'https://github.com/scopelace/scopelace/releases' });
  });
});

describe('database copy before an update', () => {
  it('saves one only when an existing database is about to change', () => {
    const env = { ...process.env, SCOPELACE_DATA_DIR: dir, DATABASE_URL: `file:${join(dir, 'scopelace.db')}` };
    const migrate = () => execFileSync(process.execPath, [resolve(__dirname, '..', 'scripts', 'migrate.mjs')], { env, stdio: 'pipe' });
    const copies = () => readdirSync(dir).includes('backups') ? readdirSync(join(dir, 'backups')).length : 0;
    migrate();
    migrate();
    expect(copies()).toBe(0);
    // Make one migration pending again, as a newer version would.
    const db = new Database(join(dir, 'scopelace.db'));
    db.exec('DROP INDEX "Exchange_endpointId_startedAt_idx"; DROP INDEX "Exchange_importRunId_idx"');
    db.prepare("DELETE FROM _prisma_migrations WHERE migration_name LIKE '%exchange_endpoint_index'").run();
    db.close();
    migrate();
    expect(copies()).toBe(1);
  });
});

import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The data folder holds captured traffic, findings and keys: only the person
 * running ScopeLace may read it. A folder set to 700 keeps everything inside
 * away from other accounts, so that is the guard; ScopeLace's own database
 * files are also set to 600 in case the folder is opened up later. Nothing
 * else inside is touched (SCOPELACE_DATA_DIR may point at a folder with other
 * files), links are not followed, and a permission that cannot be changed
 * never stops ScopeLace from starting. Windows uses ACLs and is skipped.
 * Returns what was changed, for one line in the log.
 */
export function makeDataPrivate(dir: string, platform: NodeJS.Platform = process.platform): string[] {
  if (platform === 'win32') return [];
  const changed: string[] = [];
  const tighten = (path: string, want: number) => {
    try {
      const st = lstatSync(path);
      if (st.isSymbolicLink() || (st.mode & 0o777) === want) return;
      chmodSync(path, want);
      changed.push(path);
    } catch {
      /* not ours to change, or gone: leave it */
    }
  };
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  tighten(dir, 0o700);
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return changed;
  }
  for (const name of names) if (/^scopelace\.db(-wal|-shm|-journal)?$/.test(name)) tighten(join(dir, name), 0o600);
  return changed;
}

/** Files and folders created from now on are readable by their owner only. */
export function privateUmask(platform: NodeJS.Platform = process.platform): void {
  if (platform !== 'win32') process.umask(0o077);
}

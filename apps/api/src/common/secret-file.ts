import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

/**
 * Small secrets (API tokens) live in the data directory, readable by this
 * user only. On macOS and Linux that is mode 0600. Windows has no Unix modes
 * (chmod only toggles read-only there), so the protection is the user's
 * profile folder ACL, which is where the data directory lives by default.
 */
export function writeSecretFile(file: string, value: string): void {
  writeFileSync(file, value, { mode: 0o600 });
  if (process.platform !== 'win32') chmodSync(file, 0o600);
}

export function readSecretFile(file: string): string | undefined {
  return existsSync(file) ? readFileSync(file, 'utf8').trim() || undefined : undefined;
}

export function removeSecretFile(file: string): void {
  rmSync(file, { force: true });
}

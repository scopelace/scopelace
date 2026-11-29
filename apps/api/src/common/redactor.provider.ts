import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Provider } from '@nestjs/common';
import { createRedactor } from '@scopelace/core';
import { APP_CONFIG, type AppConfig } from '../config';

export const REDACTOR = Symbol('REDACTOR');

/**
 * The fingerprint key is created once per installation and never leaves
 * the data directory. Fingerprints stay stable across restarts, so the same
 * token links requests from different imports.
 */
export function loadFingerprintKey(dataDir: string): Buffer {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const file = join(dataDir, 'fingerprint.key');
  if (!existsSync(file)) {
    writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
  }
  chmodSync(file, 0o600);
  const key = Buffer.from(readFileSync(file, 'utf8').trim(), 'hex');
  if (key.length < 32) throw new Error(`${file} is damaged: expected 32 bytes of hex`);
  return key;
}

export const redactorProvider: Provider = {
  provide: REDACTOR,
  inject: [APP_CONFIG],
  useFactory: (config: AppConfig) => createRedactor({ fingerprintKey: loadFingerprintKey(config.dataDir) }),
};

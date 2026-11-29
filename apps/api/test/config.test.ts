import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';

describe('settings', () => {
  it('refuses an address other than this computer, naming the setting', () => {
    expect(() => loadConfig({ SCOPELACE_HOST: '0.0.0.0', DATABASE_URL: 'file:/tmp/x.db' })).toThrow(/^SCOPELACE_HOST must be a loopback/);
  });

  it('refuses a number setting that is not a positive whole number, naming it', () => {
    expect(() => loadConfig({ SCOPELACE_PORT: 'x', DATABASE_URL: 'file:/tmp/x.db' })).toThrow(/^SCOPELACE_PORT must be a positive integer/);
  });

  it('reads the port setting', () => {
    expect(loadConfig({ SCOPELACE_PORT: '9001', DATABASE_URL: 'file:/tmp/x.db' }).port).toBe(9001);
  });

  it('keeps the database in the data folder as scopelace.db', () => {
    // Written the way the platform writes paths (C:\\tmp\\… on Windows).
    expect(loadConfig({ SCOPELACE_DATA_DIR: '/tmp/sl-data-test' }).databaseUrl).toBe(`file:${resolve('/tmp/sl-data-test', 'scopelace.db')}`);
  });
});

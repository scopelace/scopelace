import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Guards the rule that examples/ holds synthetic data only: no real hosts,
 * no real email addresses, no credentials that are not visibly fake.
 */

const root = fileURLToPath(new URL('../../../examples/', import.meta.url));

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

const RESERVED_HOST = /(^|\.)(test|example|invalid|localhost)$|^(localhost|127\.0\.0\.1)$|(^|\.)example\.(com|net|org)$/;
const RESERVED_EMAIL = /@([a-z0-9-]+\.)*(example\.(com|net|org)|test|example|invalid)$/i;
const FAKE = /FAKE|EXAMPLE/;
const CREDENTIAL_KEYS = /^(authorization|cookie|set-cookie|password|token|api[-_]?key|secret)$/i;

const dataFiles = files(root).filter((f) => /\.(har|json)$/.test(f));

function walk(value: unknown, visit: (key: string, v: unknown) => void, key = ''): void {
  if (Array.isArray(value)) value.forEach((v) => walk(v, visit, key));
  else if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    // HAR headers are {name, value} pairs: treat the name as the key.
    if (typeof obj.name === 'string' && 'value' in obj) visit(obj.name, obj.value);
    for (const [k, v] of Object.entries(obj)) walk(v, visit, k);
  } else visit(key, value);
}

describe('examples/ contains synthetic data only', () => {
  it('finds example data files to check', () => {
    expect(dataFiles.length).toBeGreaterThan(0);
  });

  it.each(dataFiles.map((f) => [f.slice(root.length)]))('%s uses reserved hosts and emails only', (rel) => {
    const text = readFileSync(join(root, rel), 'utf8');
    for (const [url] of text.matchAll(/https?:\/\/[^\s"'<>\\]+/g)) {
      expect(new URL(url).hostname, url).toMatch(RESERVED_HOST);
    }
    for (const [email] of text.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)) {
      expect(email).toMatch(RESERVED_EMAIL);
    }
    const parsed = JSON.parse(text) as unknown;
    walk(parsed, (key, v) => {
      if (key === 'host' && typeof v === 'string') expect(v.replace(/^\*\./, '')).toMatch(RESERVED_HOST);
    });
  });

  it.each(dataFiles.map((f) => [f.slice(root.length)]))('%s has only visibly fake credentials', (rel) => {
    const parsed = JSON.parse(readFileSync(join(root, rel), 'utf8')) as unknown;
    const checkText = (text: string) => {
      for (const m of text.matchAll(/"(password|token|secret|api[-_]?key)"\s*:\s*"([^"]*)"/gi)) {
        expect(m[2], m[0]).toMatch(FAKE);
      }
    };
    walk(parsed, (key, v) => {
      if (typeof v !== 'string') return;
      if (CREDENTIAL_KEYS.test(key) && v.length > 0) expect(v, key).toMatch(FAKE);
      if (key === 'text') checkText(v);
    });
  });
});

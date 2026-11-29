import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Har } from '../src/index.ts';

const fixture = JSON.parse(
  readFileSync(new URL('../../../examples/synthetic-traffic/shoplab-basic.har', import.meta.url), 'utf8'),
) as unknown;

describe('HAR schema', () => {
  it('reads the synthetic ShopLab capture', () => {
    const har = Har.parse(fixture);
    expect(har.log.entries).toHaveLength(9);
    expect(har.log.entries.map((e) => e.request.method)).toContain('POST');
  });

  it('rejects a file with no log', () => {
    expect(Har.safeParse({ entries: [] }).success).toBe(false);
  });

  it('rejects an entry whose URL is not a URL', () => {
    const har = Har.parse(fixture);
    const broken = structuredClone(har);
    broken.log.entries[0]!.request.url = 'not a url';
    expect(Har.safeParse(broken).success).toBe(false);
  });
});

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Har, checkScope, createRedactor, parseProgram } from '../src/index.ts';

/** The Step 2 acceptance test: the synthetic capture through scope + redaction. */

const read = (rel: string) => JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf8')) as unknown;
const program = parseProgram(read('../../../examples/scopes/shoplab.scope.json'));
const har = Har.parse(read('../../../examples/synthetic-traffic/shoplab-basic.har'));
const redactor = createRedactor({ fingerprintKey: 'pipeline-key-FAKE-EXAMPLE-000000' });
const now = new Date('2026-11-19T12:00:00Z');

const decided = har.log.entries.map((e) => ({ e, d: checkScope(program, e.request.url, { now }) }));
const kept = decided.filter((x) => x.d.inScope).map((x) => redactor.entry(x.e));

describe('ShopLab capture through scope and redaction', () => {
  it('keeps 6 in-scope requests and refuses 3, each with its reason', () => {
    expect(kept).toHaveLength(6);
    const refused = decided
      .filter((x) => !x.d.inScope)
      .map((x) => [new URL(x.e.request.url).host + new URL(x.e.request.url).pathname, x.d.inScope ? '' : x.d.reason]);
    expect(refused).toEqual([
      ['api.shoplab.test/api/payments/callback', 'excluded'],
      ['admin.shoplab.test/login', 'excluded'],
      ['cdn.thirdparty.test/lib/analytics.js', 'no-include-match'],
    ]);
  });

  it('stores no credential or personal data from the capture', () => {
    const stored = JSON.stringify(kept);
    expect(stored).not.toMatch(/FAKE|EXAMPLE/);
    expect(stored).not.toContain('eyJ');
    expect(stored).not.toContain('alice@example.com');
  });

  it('keeps what analysis needs: methods, paths, statuses, IDs and coupon codes', () => {
    const stored = JSON.stringify(kept);
    expect(kept.map((e) => e.request.method)).toEqual(['GET', 'GET', 'POST', 'GET', 'GET', 'POST']);
    expect(stored).toContain('/api/orders/1001');
    expect(stored).toContain('WELCOME10');
    expect(stored).toContain('HttpOnly; Secure; SameSite=Lax');
  });

  it('shows that orders 1001 and 1002 were fetched with the same token', () => {
    const auth = (path: string) =>
      kept.find((e) => e.request.url.endsWith(path))!.request.headers.find((h) => h.name === 'Authorization')!.value;
    expect(auth('/api/orders/1001')).toMatch(/^Bearer \[REDACTED:jwt:\w{8}\]$/);
    expect(auth('/api/orders/1001')).toBe(auth('/api/orders/1002'));
  });
});

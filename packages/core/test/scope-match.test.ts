import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkScope, parseProgram, type Program } from '../src/index.ts';

const raw = JSON.parse(
  readFileSync(new URL('../../../examples/scopes/shoplab.scope.json', import.meta.url), 'utf8'),
) as Record<string, unknown>;
const shoplab = parseProgram(raw);
const program = (patch: Partial<Program>): Program => parseProgram({ ...raw, ...patch });

const verdict = (url: string, p: Program = shoplab) => {
  const d = checkScope(p, url, { now: new Date('2026-11-19T12:00:00Z') });
  return d.inScope ? 'in' : d.reason;
};

describe('scope matching: ShopLab rules', () => {
  it.each([
    ['https://shop.shoplab.test/', 'in'],
    ['https://shop.shoplab.test/any/page?x=1', 'in'],
    ['https://api.shoplab.test/api/products', 'in'],
    ['https://API.SHOPLAB.TEST/api/products', 'in'],
    ['https://api.shoplab.test./api/products', 'in'],
    ['https://api.shoplab.test/api//products', 'in'],
    ['https://api.shoplab.test/api/orders;jsessionid=FAKE1', 'in'],
    ['https://api.shoplab.test/api/payments/callback', 'excluded'],
    ['https://admin.shoplab.test/login', 'excluded'],
    ['https://cdn.thirdparty.test/lib.js', 'no-include-match'],
    ['https://api.shoplab.test/health', 'no-include-match'],
  ])('%s -> %s', (url, expected) => {
    expect(verdict(url)).toBe(expected);
  });
});

describe('scope matching: bypass attempts stay out', () => {
  it.each([
    ['dot segments escape the /api/ prefix', 'https://api.shoplab.test/api/../internal/keys', 'no-include-match'],
    ['encoded dot segments', 'https://api.shoplab.test/api/%2e%2e/internal/keys', 'no-include-match'],
    ['encoded slash into an excluded path', 'https://api.shoplab.test/api/payments%2Fcallback', 'excluded'],
    ['case change into an excluded path', 'https://api.shoplab.test/api/PAYMENTS/callback', 'excluded'],
    ['encoded slash out of the included prefix', 'https://api.shoplab.test/api%2F..%2Finternal', 'no-include-match'],
    ['malformed escape', 'https://api.shoplab.test/api/%E0%A4%A', 'invalid-url'],
    ['suffix trick', 'https://api.shoplab.test.evil.test/api/products', 'no-include-match'],
    ['doubled slash into an excluded path', 'https://api.shoplab.test/api//payments/callback', 'excluded'],
    ['many slashes into an excluded path', 'https://api.shoplab.test/api///payments///callback', 'excluded'],
    ['encoded doubled slash into an excluded path', 'https://api.shoplab.test/api/%2Fpayments/callback', 'excluded'],
    ['matrix parameter into an excluded path', 'https://api.shoplab.test/api/payments;x=1/callback', 'excluded'],
    ['matrix parameter on the prefix of an excluded path', 'https://api.shoplab.test/api;x/payments/callback', 'excluded'],
    ['encoded matrix parameter into an excluded path', 'https://api.shoplab.test/api/payments%3Bx/callback', 'excluded'],
    ['matrix parameter out of the included prefix', 'https://api.shoplab.test/api;x/products', 'no-include-match'],
    ['prefix trick', 'https://evilshop.shoplab.test.evil.test/', 'no-include-match'],
    ['credentials before an evil host', 'https://api.shoplab.test@evil.test/api/products', 'no-include-match'],
    ['look-alike Cyrillic host', 'https://аpi.shoplab.test/api/products', 'no-include-match'],
    ['wrong scheme', 'http://api.shoplab.test/api/products', 'no-include-match'],
    ['non-default port', 'https://api.shoplab.test:8443/api/products', 'no-include-match'],
    ['unsupported scheme', 'ftp://api.shoplab.test/api/products', 'unsupported-scheme'],
    ['javascript URL', 'javascript:alert(1)', 'unsupported-scheme'],
    ['not a URL', 'api.shoplab.test/api/products', 'invalid-url'],
    ['excluded host on another port', 'https://admin.shoplab.test:8443/', 'excluded'],
  ])('%s', (_label, url, expected) => {
    expect(verdict(url)).toBe(expected);
  });
});

describe('scope matching: program-level controls', () => {
  it('kill switch blocks everything, even included hosts', () => {
    expect(verdict('https://shop.shoplab.test/', program({ killSwitch: true }))).toBe('kill-switch');
  });

  it('expired authorization blocks everything', () => {
    const p = program({ authorization: { ...shoplab.authorization, confirmedAt: '2026-11-01', expiresAt: '2026-11-18' } });
    expect(verdict('https://shop.shoplab.test/', p)).toBe('authorization-expired');
  });

  it('authorization is still valid on its last day', () => {
    const p = program({ authorization: { ...shoplab.authorization, expiresAt: '2026-11-19' } });
    expect(verdict('https://shop.shoplab.test/', p)).toBe('in');
  });

  it('exclusions win over inclusions regardless of order', () => {
    const p = program({
      rules: [
        { kind: 'include', host: '*.lab.test' },
        { kind: 'exclude', host: 'secret.lab.test' },
      ],
    });
    expect(verdict('https://secret.lab.test/', p)).toBe('excluded');
    expect(verdict('https://open.lab.test/', p)).toBe('in');
  });
});

describe('scope matching: rule semantics', () => {
  const p = program({
    rules: [
      { kind: 'include', host: '*.lab.test' },
      { kind: 'include', host: 'api.other.test', paths: ['/v1'] },
      { kind: 'include', host: 'dev.other.test', ports: [8080], schemes: ['http'] },
    ],
  });

  it.each([
    ['https://a.lab.test/', 'in'],
    ['https://deep.a.lab.test/', 'in'],
    ['https://lab.test/', 'no-include-match'],
    ['https://api.other.test/v1', 'in'],
    ['https://api.other.test/v1/users', 'in'],
    ['https://api.other.test/v10', 'no-include-match'],
    ['https://api.other.test/v2', 'no-include-match'],
    ['http://dev.other.test:8080/', 'in'],
    ['http://dev.other.test/', 'no-include-match'],
  ])('%s -> %s', (url, expected) => {
    expect(verdict(url, p)).toBe(expected);
  });

  it('reports which rule decided', () => {
    const d = checkScope(shoplab, 'https://admin.shoplab.test/', { now: new Date('2026-11-19') });
    expect(d).toMatchObject({ inScope: false, reason: 'excluded', ruleIndex: 2 });
  });
});

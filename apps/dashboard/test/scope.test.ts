import { describe, expect, it } from 'vitest';
import { hostInScope } from '../src/lib/scope';
import type { Scope } from '../src/lib/api';

const scope = {
  id: 's', name: 's', killSwitch: false,
  authorization: { source: 's', confirmedBy: 'me', confirmedAt: '2026-01-01', allowsActiveTesting: false },
  rules: [
    { kind: 'include', host: '*.shop.test' },
    { kind: 'include', host: 'shop.test' },
    { kind: 'exclude', host: 'admin.shop.test' },
    { kind: 'exclude', host: 'api.shop.test', paths: ['/payments/'] },
  ],
} as Scope;

describe('hostInScope (what the maps show)', () => {
  it.each([
    ['shop.test', true],
    ['api.shop.test', true],
    ['API.SHOP.TEST.', true],
    ['api.shop.test:443', true],
    ['admin.shop.test', false],
    ['cdn.thirdparty.test', false],
    ['evilshop.test', false],
  ])('%s → %s', (host, expected) => {
    expect(hostInScope(scope, host)).toBe(expected);
  });
});

import { describe, expect, it } from 'vitest';
import { buildScope, parseTarget, slug } from '../src/components/setup-wizard';

describe('setup wizard', () => {
  it('turns target lines into scope rules', () => {
    expect(parseTarget('app.example.com', 'include')).toEqual({ kind: 'include', host: 'app.example.com' });
    expect(parseTarget('*.Example.com', 'include')).toEqual({ kind: 'include', host: '*.example.com' });
    expect(parseTarget('127.0.0.1:3000', 'include')).toEqual({ kind: 'include', host: '127.0.0.1', ports: [3000], schemes: ['http', 'https'] });
    expect(parseTarget('http://localhost:8080/api/', 'include')).toEqual({ kind: 'include', host: 'localhost', ports: [8080], schemes: ['http'], paths: ['/api/'] });
    expect(parseTarget('https://shop.example.com/payments/', 'exclude')).toEqual({ kind: 'exclude', host: 'shop.example.com', schemes: ['https'], paths: ['/payments/'] });
    expect(parseTarget('not a host', 'include')).toMatch(/not a host or URL/);
  });

  it('builds a scope file with testing rules and capture filters only when set', () => {
    const base = { name: 'My App (local)', source: 'Own app on this machine', confirmedBy: 'me', expiresAt: '', allowsActiveTesting: false, include: '127.0.0.1:3000', exclude: '', headers: [], rate: '', skip: new Set<'static'>() };
    const a = buildScope(base, '2026-11-21');
    expect(a.errors).toEqual([]);
    expect(a.scope).toEqual({
      schemaVersion: 1,
      id: 'my-app-local',
      name: 'My App (local)',
      authorization: { source: 'Own app on this machine', confirmedBy: 'me', confirmedAt: '2026-11-21', allowsActiveTesting: false },
      rules: [{ kind: 'include', host: '127.0.0.1', ports: [3000], schemes: ['http', 'https'] }],
      killSwitch: false,
    });
    const b = buildScope({ ...base, headers: [{ name: 'X-Bug-Bounty', value: 'me' }, { name: '', value: '' }], rate: '2', skip: new Set(['static']) as never }, '2026-11-21');
    expect(b.scope).toMatchObject({ testing: { requiredHeaders: [{ name: 'X-Bug-Bounty', value: 'me' }], maxRequestsPerSecond: 2 }, capture: { skip: ['static'] } });
    expect(slug('  Ünïcode   App!! ')).toBe('unicode-app');
    // Discovery: no targets yet, the flag says so.
    const c = buildScope({ ...base, include: '', discovery: true }, '2026-11-21');
    expect(c.scope).toMatchObject({ rules: [], discovery: true });
    // Who is testing: written only when it is not the default (security research).
    expect(buildScope({ ...base, focus: 'qa' }, '2026-11-21').scope).toMatchObject({ focus: 'qa' });
    expect(buildScope({ ...base, focus: 'security' }, '2026-11-21').scope).not.toHaveProperty('focus');
  });
});

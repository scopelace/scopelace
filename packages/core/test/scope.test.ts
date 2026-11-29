import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HostPattern, parseProgram } from '../src/index.ts';

const example = JSON.parse(
  readFileSync(new URL('../../../examples/scopes/shoplab.scope.json', import.meta.url), 'utf8'),
) as Record<string, unknown>;

const withRules = (rules: unknown[]) => ({ ...example, rules });

describe('scope schema', () => {
  it('accepts the ShopLab example scope', () => {
    const program = parseProgram(example);
    expect(program.id).toBe('shoplab-local');
    expect(program.rules).toHaveLength(4);
    expect(program.killSwitch).toBe(false);
  });

  it('never implies active testing', () => {
    const { allowsActiveTesting: _omit, ...auth } = example.authorization as Record<string, unknown>;
    void _omit;
    expect(parseProgram({ ...example, authorization: auth }).authorization.allowsActiveTesting).toBe(false);
  });

  it.each(['shop.shoplab.test', '*.shoplab.test', 'localhost', '127.0.0.1'])('accepts host %s', (host) => {
    expect(HostPattern.safeParse(host).success).toBe(true);
  });

  it.each([
    ['*', 'bare wildcard'],
    ['*.com', 'wildcard over a TLD'],
    ['shop.*.test', 'wildcard in the middle'],
    ['https://shop.shoplab.test', 'scheme'],
    ['shop.shoplab.test:8443', 'port'],
    ['shop.shoplab.test/api', 'path'],
    ['Shop.ShopLab.test', 'uppercase'],
    ['test', 'single label'],
    ['-bad.shoplab.test', 'label starting with a hyphen'],
    ['256.1.1.1', 'invalid IPv4'],
  ])('rejects host %s (%s)', (host) => {
    expect(HostPattern.safeParse(host).success).toBe(false);
  });

  it('rejects a program with only exclude rules', () => {
    expect(() => parseProgram(withRules([{ kind: 'exclude', host: 'admin.shoplab.test' }]))).toThrow(
      /at least one include rule/,
    );
  });

  it('rejects a path prefix without a leading slash', () => {
    expect(() => parseProgram(withRules([{ kind: 'include', host: 'api.shoplab.test', paths: ['api/'] }]))).toThrow();
  });

  it('rejects unknown fields instead of ignoring them', () => {
    expect(() => parseProgram(withRules([{ kind: 'include', host: 'api.shoplab.test', methods: ['GET'] }]))).toThrow();
  });

  it('rejects an authorization that expires before it was confirmed', () => {
    const authorization = { ...(example.authorization as object), expiresAt: '2026-01-01' };
    expect(() => parseProgram({ ...example, authorization })).toThrow(/expires before/);
  });

  it('rejects a program id that is not a slug', () => {
    expect(() => parseProgram({ ...example, id: 'Shop Lab!' })).toThrow();
  });
});

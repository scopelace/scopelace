import { describe, expect, it } from 'vitest';
import { applyTestingHeaders, checkTestingHeaders, parseProgram, programRulesAudit, type HarEntry, type ModuleExchange, TestingRules } from '../src/index.ts';

const base = {
  schemaVersion: 1,
  id: 'acme',
  name: 'Acme',
  authorization: { source: 'https://example.test/policy', confirmedBy: 'me', confirmedAt: '2026-11-21' },
  rules: [{ kind: 'include', host: 'api.acme.test' }],
};
const rules = TestingRules.parse({ requiredHeaders: [{ name: 'X-Bug-Bounty', value: 'alice' }], userAgent: 'research-alice' });

describe('testing rules', () => {
  it('are optional on a program and validated when present', () => {
    expect(parseProgram(base).testing).toBeUndefined();
    expect(parseProgram({ ...base, testing: { requiredHeaders: [{ name: 'X-Bug-Bounty', value: 'alice' }], maxRequestsPerSecond: 5 } }).testing?.maxRequestsPerSecond).toBe(5);
    expect(parseProgram({ ...base, testing: {} }).testing?.requiredHeaders).toEqual([]);
  });

  it('refuse headers that belong to the connection or the credential, values on two lines, and duplicates', () => {
    for (const name of ['Host', 'authorization', 'Cookie', 'Content-Length', 'User-Agent']) {
      expect(() => TestingRules.parse({ requiredHeaders: [{ name, value: 'x' }] })).toThrow();
    }
    expect(() => TestingRules.parse({ requiredHeaders: [{ name: 'X-A', value: 'a\r\nX-Evil: 1' }] })).toThrow();
    expect(() => TestingRules.parse({ requiredHeaders: [{ name: 'X A', value: 'a' }] })).toThrow();
    expect(() => TestingRules.parse({ requiredHeaders: [{ name: 'X-A', value: 'a' }, { name: 'x-a', value: 'b' }] })).toThrow();
    expect(() => TestingRules.parse({ maxRequestsPerSecond: 0 })).toThrow();
  });

  it('find missing headers and other values, ignoring name case and trusting redacted values', () => {
    expect(checkTestingHeaders(rules, [{ name: 'x-bug-bounty', value: 'alice' }, { name: 'user-agent', value: 'research-alice' }])).toEqual([]);
    expect(checkTestingHeaders(rules, [])).toEqual([
      { name: 'X-Bug-Bounty', expected: 'alice' },
      { name: 'User-Agent', expected: 'research-alice' },
    ]);
    expect(checkTestingHeaders(rules, [{ name: 'X-Bug-Bounty', value: 'bob' }, { name: 'User-Agent', value: '[REDACTED:header:ab12cd34]' }])).toEqual([{ name: 'X-Bug-Bounty', expected: 'alice', got: 'bob' }]);
    expect(checkTestingHeaders(undefined, [])).toEqual([]);
  });

  it('apply replaces same-named headers instead of sending them twice', () => {
    const out = applyTestingHeaders(rules, [{ name: 'Accept', value: '*/*' }, { name: 'user-agent', value: 'curl/8' }, { name: 'x-bug-bounty', value: 'old' }]);
    expect(out).toEqual([
      { name: 'Accept', value: '*/*' },
      { name: 'X-Bug-Bounty', value: 'alice' },
      { name: 'User-Agent', value: 'research-alice' },
    ]);
    expect(applyTestingHeaders(undefined, [{ name: 'A', value: '1' }])).toEqual([{ name: 'A', value: '1' }]);
  });

  it('the program-rules module reports each problem once per host', () => {
    const x = (id: string, headers: [string, string][]): ModuleExchange => ({
      id, endpointId: 'ep', importRunId: 'run', method: 'GET', host: 'api.acme.test', path: '/', status: 200,
      entry: { startedDateTime: '2026-11-21T10:00:00Z', time: 1, request: { method: 'GET', url: 'https://api.acme.test/', headers: headers.map(([name, value]) => ({ name, value })) }, response: { status: 200, headers: [], content: { text: '' } } } as unknown as HarEntry,
    });
    const r = programRulesAudit([x('a', []), x('b', []), x('c', [['X-Bug-Bounty', 'alice'], ['User-Agent', 'research-alice']])], rules);
    expect(r.observations.map((o) => o.title)).toEqual(['Requests without X-Bug-Bounty', 'Requests without User-Agent']);
    expect(r.observations[0]!.evidence).toEqual(['a', 'b']);
    expect(r.summary).toBe("2 of 3 requests break the program's header rules");
    expect(programRulesAudit([x('a', [])], undefined).observations).toEqual([]);
  });
});

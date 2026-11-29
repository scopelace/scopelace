import { describe, expect, it } from 'vitest';
import { suggestCases, type SuggestInput } from '../src/qa/suggest-cases.ts';

const base: SuggestInput = { endpointId: 'e1', method: 'GET', host: 'shop.test', pathTemplate: '/api/orders/{id}', statuses: [200], params: [], objectRoute: true, signedIn: true, captured: true };

describe('suggested test cases', () => {
  it('proposes works, another user, unknown ID and signed out for a record read', () => {
    const s = suggestCases(base);
    expect(s.map((c) => c.kind)).toEqual(['works', 'other-user', 'unknown-id', 'signed-out']);
    expect(s[0]).toMatchObject({ title: 'GET /api/orders/{id}: answers with the expected data', expected: expect.stringMatching(/^200;/), tags: 'smoke', basis: 'traffic' });
    expect(s[1]!.expected).toMatch(/^403 or 404; nothing from user B/);
    expect(new Set(s.map((c) => c.title)).size).toBe(s.length);
  });

  it('adds validation for a write with inputs and says the change must be saved', () => {
    const s = suggestCases({ ...base, method: 'POST', pathTemplate: '/api/orders', statuses: [], params: ['sku', 'qty'], objectRoute: false });
    expect(s.map((c) => c.kind)).toEqual(['works', 'signed-out', 'bad-input']);
    expect(s[0]!.expected).toMatch(/^201; the change is saved/);
    expect(s[2]!.steps[0]).toContain('"sku" missing');
    expect(s[2]!.expected).toMatch(/nothing saved/);
  });

  it('uses the statuses the API documentation promises', () => {
    const s = suggestCases({ ...base, documented: ['200', '401', '404'], captured: false, endpointId: null });
    expect(s.find((c) => c.kind === 'other-user')!.expected).toMatch(/^404;/);
    expect(s.find((c) => c.kind === 'signed-out')).toMatchObject({ basis: 'documentation' });
    expect(s[0]!.basis).toBe('documentation');
  });

  it('skips sign-in and access cases when nothing suggests them', () => {
    const s = suggestCases({ ...base, pathTemplate: '/api/status', objectRoute: false, signedIn: false });
    expect(s.map((c) => c.kind)).toEqual(['works']);
  });
});

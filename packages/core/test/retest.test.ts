import { describe, expect, it } from 'vitest';
import { latestRetest, retestVerdict, type HarEntry } from '../src/index.ts';

const ex = (o: { at: string; who?: string | null; status?: number; body?: unknown; url?: string }): HarEntry => ({
  startedDateTime: o.at,
  time: 5,
  request: { method: 'GET', url: o.url ?? 'https://api.shop.test/api/orders/1001', httpVersion: 'HTTP/1.1', headers: o.who === null ? [] : [{ name: 'Cookie', value: `session=[REDACTED:cookie:${o.who ?? 'b0b0b0b0'}]` }], queryString: [] },
  response: { status: o.status ?? 200, statusText: '', httpVersion: 'HTTP/1.1', headers: [], content: { size: 0, mimeType: 'application/json', text: JSON.stringify(o.body ?? { id: 1001, owner: 'alice', email: '[REDACTED:email:aaaa1111]', total: 42 }) } },
} as HarEntry);

const baseline = ex({ at: '2026-11-20T10:00:00Z', who: 'a1a1a1a1' });
const proof = ex({ at: '2026-11-20T10:01:00Z' });

describe('retest', () => {
  it('finds the newest later capture of the same request with the same credential', () => {
    const later = ex({ at: '2026-11-22T09:00:00Z', status: 403, body: { error: 'forbidden' } });
    const newest = ex({ at: '2026-11-22T10:00:00Z', status: 404, body: { error: 'not found' } });
    const otherUser = ex({ at: '2026-11-23T10:00:00Z', who: 'a1a1a1a1' });
    const otherUrl = ex({ at: '2026-11-23T10:00:00Z', url: 'https://api.shop.test/api/orders/1002' });
    const before = ex({ at: '2026-11-19T10:00:00Z', status: 403 });
    expect(latestRetest(proof, [later, otherUser, otherUrl, newest, before, proof])).toBe(newest);
    expect(latestRetest(proof, [otherUser, before])).toBeNull();
  });

  it('fixed: the request is now refused', () => {
    expect(retestVerdict(proof, baseline, ex({ at: '2026-11-22T10:00:00Z', status: 403, body: {} }))).toEqual({ verdict: 'fixed', reason: 'Now answers 403; the proof got 200.' });
  });

  it('open: still the baseline user\'s data', () => {
    expect(retestVerdict(proof, baseline, ex({ at: '2026-11-22T10:00:00Z' }))).toEqual({ verdict: 'open', reason: 'Still answers 200 with the same owner, email, total as the baseline.' });
  });

  it('changed: 200 but without the leaked fields, or a different status class', () => {
    expect(retestVerdict(proof, baseline, ex({ at: '2026-11-22T10:00:00Z', body: { id: 1001, message: 'not yours' } })).verdict).toBe('changed');
    expect(retestVerdict(proof, baseline, ex({ at: '2026-11-22T10:00:00Z', status: 302, body: {} })).reason).toBe('Answers 302 instead of 200: look at the response.');
  });

  it('without a baseline, compares with the proof itself', () => {
    expect(retestVerdict(proof, null, ex({ at: '2026-11-22T10:00:00Z' })).verdict).toBe('open');
    expect(retestVerdict(proof, null, ex({ at: '2026-11-22T10:00:00Z', body: { other: 1 } })).verdict).toBe('changed');
  });

  it('not retested: nothing came back yet', () => {
    expect(retestVerdict(proof, baseline, null).verdict).toBe('not-retested');
  });

  it('a proof without credentials only matches anonymous repeats', () => {
    const anon = ex({ at: '2026-11-20T10:01:00Z', who: null });
    expect(latestRetest(anon, [ex({ at: '2026-11-22T10:00:00Z' })])).toBeNull();
    expect(latestRetest(anon, [ex({ at: '2026-11-22T10:00:00Z', who: null, status: 401 })])?.response.status).toBe(401);
  });
});

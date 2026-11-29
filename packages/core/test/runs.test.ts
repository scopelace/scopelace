import { describe, expect, it } from 'vitest';
import { findRuns, type HarEntry, type RunExchange } from '../src/index.ts';

const T0 = Date.parse('2026-11-24T10:00:00Z');
let n = 0;
function x(endpointId: string, url: string, i: number, o: { status?: number; body?: string; post?: string; gap?: number } = {}): RunExchange {
  const at = new Date(T0 + i * (o.gap ?? 200));
  const entry: HarEntry = {
    startedDateTime: at.toISOString(),
    time: 40,
    request: { method: o.post ? 'POST' : 'GET', url, headers: [{ name: 'Content-Type', value: 'application/json' }], ...(o.post && { postData: { mimeType: 'application/json', text: o.post } }) },
    response: { status: o.status ?? 200, headers: [], content: { mimeType: 'application/json', text: o.body ?? '{"ok":false,"error":"wrong code"}' } },
  };
  return { id: `r${++n}`, endpointId, startedAt: at, entry };
}

describe('run results', () => {
  it('finds a code-guessing run, names the changing value and where limiting began', () => {
    const xs = Array.from({ length: 12 }, (_, i) => x('otp', 'https://app.test/api/verify', i, { post: JSON.stringify({ user: 'alice', code: String(100000 + i) }), ...(i >= 8 && { status: 429, body: 'Too Many Requests' }) }));
    const [run] = findRuns(xs);
    expect(run!.varies).toEqual(['body code']);
    expect(run!.rows[0]!.value).toBe('body code=100000');
    expect(run!.rows[8]!.flags).toContain('first-limit');
    expect(run!.summary[0]).toMatch(/Limiting began at request 9, after 1\.6 s/);
  });

  it('marks a success among refusals and different-size answers in an ID run', () => {
    const xs = Array.from({ length: 10 }, (_, i) => x('doc', `https://app.test/api/docs/${200 + i}`, i, i === 6 ? { body: '{"id":206,"title":"Quarterly numbers","owner":"bob","pages":12}' } : { status: 403, body: '{"error":"forbidden"}' }));
    const [run] = findRuns(xs);
    expect(run!.varies).toEqual(['path after /api/docs']);
    expect(run!.rows[0]!.value).toBe('path after /api/docs: 200');
    const r = run!.rows[6]!;
    expect(r.flags).toEqual(expect.arrayContaining(['allowed-where-refused', 'different-status', 'different-size']));
    expect(run!.summary.join(' ')).toContain('No rate limit');
    expect(run!.summary.join(' ')).toContain('1 request succeeded where most were refused (403)');
  });

  it('does not take ordinary browsing for a run', () => {
    const slow = Array.from({ length: 6 }, (_, i) => x('a', `https://app.test/api/items/${i}`, i, { gap: 60_000 }));
    const same = Array.from({ length: 6 }, (_, i) => x('b', 'https://app.test/api/me', i));
    const few = Array.from({ length: 3 }, (_, i) => x('c', `https://app.test/api/c/${i}`, i));
    expect(findRuns([...slow, ...same, ...few])).toEqual([]);
  });
});

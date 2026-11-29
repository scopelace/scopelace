import { describe, expect, it } from 'vitest';
import { nextHistory, pathShape, similarFindings, summarizeBounties } from '../src/findings/bounty.ts';

const row = (over: Partial<Parameters<typeof summarizeBounties>[0][number]>) => ({ programId: 'a', state: 'submitted', payout: null, currency: 'USD', submittedAt: '2026-10-01T00:00:00Z', paidAt: null, history: [{ state: 'submitted', at: '2026-10-01T00:00:00Z' }], ...over });

describe('bounty tracker', () => {
  it('adds up what was paid, what is pending, per month and per program', () => {
    const s = summarizeBounties([
      row({ state: 'paid', payout: 500, paidAt: '2026-10-20T00:00:00Z', history: [{ state: 'submitted', at: '2026-10-01T00:00:00Z' }, { state: 'triaged', at: '2026-10-03T00:00:00Z' }, { state: 'paid', at: '2026-10-20T00:00:00Z' }] }),
      row({ state: 'paid', payout: 250, paidAt: '2026-11-02T00:00:00Z', programId: 'b' }),
      row({ state: 'triaged', payout: 1000, history: [{ state: 'submitted', at: '2026-10-01T00:00:00Z' }, { state: 'triaged', at: '2026-10-05T00:00:00Z' }] }),
      row({ state: 'duplicate' }),
      row({ state: 'paid', payout: 100, currency: 'EUR', paidAt: '2026-11-03T00:00:00Z' }),
    ]);
    expect(s.paid).toEqual({ USD: 750, EUR: 100 });
    expect(s.pending).toEqual({ USD: 1000 });
    expect(s.byMonth).toEqual([{ month: '2026-10', currency: 'USD', amount: 500 }, { month: '2026-11', currency: 'USD', amount: 250 }, { month: '2026-11', currency: 'EUR', amount: 100 }]);
    expect(s.byProgram.find((p) => p.programId === 'a')).toMatchObject({ submitted: 4, accepted: 3, paid: { USD: 500, EUR: 100 } });
    expect(s.acceptance).toBe(0.8);
    expect(s.daysToTriage).toBe(3);
    expect(s.byState).toMatchObject({ paid: 3, triaged: 1, duplicate: 1 });
  });

  it('records a state only when it changes', () => {
    const h = nextHistory([{ state: 'submitted', at: 'x' }], 'submitted', new Date(0));
    expect(h).toHaveLength(1);
    expect(nextHistory(h, 'triaged', new Date(0))).toHaveLength(2);
  });

  it('points at earlier findings of the same kind on an endpoint of the same shape', () => {
    expect(pathShape('/api/v2/users/{id}/orders')).toBe('*/orders');
    expect(pathShape('/api/orders/1002')).toBe('orders/*');
    const mine = { id: '1', programId: 'p1', title: 'IDOR: read another user\'s order', method: 'GET', pathTemplate: '/api/orders/{id}' };
    const hits = similarFindings(mine, [
      { id: '2', programId: 'p2', title: 'Order of another customer readable by ID', cwe: 'CWE-639', method: 'GET', pathTemplate: '/v1/orders/{uuid}' },
      { id: '3', programId: 'p2', title: 'Reflected XSS in search', method: 'GET', pathTemplate: '/search' },
      { id: '4', programId: 'p3', title: 'IDOR: read another user\'s order', method: 'POST', pathTemplate: '/x/y' },
    ]);
    expect(hits.map((h) => h.id)).toEqual(['2']);
    expect(hits[0]!.why).toContain('same kind of weakness');
  });
});

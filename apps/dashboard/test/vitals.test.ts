import { describe, expect, it } from 'vitest';
import { change, vitalNotes } from '../src/components/vitals';
import type { VitalKey, Vitals } from '../src/lib/api';

const zero = (): Record<VitalKey, number | null> => ({ requests: 0, errors: 0, authFail: 0, latencyMs: null, endpoints: 0, ideas: 0, confirmed: 0, tested: 0, refused: 0 });
const mk = (buckets: Partial<Record<VitalKey, number>>[], totals: Partial<Record<VitalKey, number | null>> = {}, previous: Partial<Record<VitalKey, number | null>> = {}): Vitals => ({
  window: '24h',
  bucketMs: 1_800_000,
  buckets: buckets.map((b, i) => ({ at: new Date(i * 1_800_000).toISOString(), ...zero(), ...b })),
  totals: { ...zero(), ...totals },
  previous: { ...zero(), ...previous },
});

describe('vitals', () => {
  it('compares with the window before', () => {
    expect(change(12, 10)).toEqual({ pct: 20, text: '+20%' });
    expect(change(5, 0)).toEqual({ pct: 100, text: 'new' });
    expect(change(0, 0)).toBeNull();
    expect(change(null, 3)).toBeNull();
  });

  it('notices an expired session, an error-heavy window and slower answers', () => {
    const buckets = [...Array.from({ length: 14 }, () => ({ requests: 2 })), { requests: 10, authFail: 8 }, { requests: 4, authFail: 4 }];
    const notes = vitalNotes(mk(buckets, { requests: 42, errors: 20, latencyMs: 300 }, { latencyMs: 100 }));
    expect(notes.map((n) => n.key)).toEqual(['authFail', 'errors', 'latencyMs']);
    expect(notes[0]!.text).toMatch(/86% of the latest requests/);
  });

  it('stays quiet on a calm window', () => {
    expect(vitalNotes(mk([{ requests: 30, errors: 1 }], { requests: 30, errors: 1, latencyMs: 90 }, { latencyMs: 80 }))).toEqual([]);
  });
});

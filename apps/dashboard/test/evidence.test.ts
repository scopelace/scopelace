import { beforeEach, describe, expect, it } from 'vitest';
import { dayBound, sourceLabel } from '../src/lib/evidence';
import { recall, remember, rememberedWindow } from '../src/lib/view-memory';

describe('capture window', () => {
  beforeEach(() => sessionStorage.clear());

  it('covers whole days in local time', () => {
    const from = new Date(dayBound('2026-11-20')!);
    const to = new Date(dayBound('2026-11-20', true)!);
    expect([from.getDate(), from.getHours()]).toEqual([20, 0]);
    expect([to.getDate(), to.getHours()]).toEqual([21, 0]);
    expect(dayBound('')).toBeUndefined();
    expect(dayBound('soon')).toBeUndefined();
  });

  it('is remembered per program', () => {
    remember('a', 'traffic', 'from=2026-11-01&source=har&method=POST');
    expect(rememberedWindow('a')).toEqual({ from: '2026-11-01', to: '', source: 'har' });
    expect(rememberedWindow('b')).toEqual({ from: '', to: '', source: '' });
    remember('a', 'traffic', null);
    expect(recall('a', 'traffic')).toBeNull();
  });

  it('keeps an unknown source under its own name', () => {
    expect(sourceLabel('caido')).toBe('Caido sync');
    expect(sourceLabel('nuclei')).toBe('nuclei');
  });
});

import { describe, expect, it } from 'vitest';
import { changedSince } from '../src/qa/changed-since.ts';

const at = (day: number) => new Date(Date.UTC(2026, 10, day));
const r = (status: number, day: number) => ({ status, importedAt: at(day) });

describe('changed since you tested it', () => {
  it('reports an answer not seen up to the verdict', () => {
    expect(changedSince([r(200, 1), r(200, 5), r(503, 6)], at(3))).toEqual({ requests: 2, newStatuses: [503] });
  });

  it('stays quiet when nothing new arrived or answers are the same', () => {
    expect(changedSince([r(200, 1)], at(3))).toBeNull();
    expect(changedSince([r(200, 1), r(200, 5)], at(3))).toBeNull();
    expect(changedSince([r(200, 1), r(0, 5)], at(3))).toBeNull();
  });
});

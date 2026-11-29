import { describe, expect, it } from 'vitest';
import { diffLines } from '../src/lib/diff';

describe('diffLines', () => {
  it('keeps common lines and marks each side', () => {
    expect(diffLines('a\nb\nc', 'a\nx\nc')).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'left', text: 'b' },
      { kind: 'right', text: 'x' },
      { kind: 'same', text: 'c' },
    ]);
    expect(diffLines('', '').every((l) => l.kind === 'same')).toBe(true);
  });
});

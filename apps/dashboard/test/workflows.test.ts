import { describe, expect, it } from 'vitest';
import type { AuthMatrix } from '../src/lib/api';
import { accessRows } from '../src/lib/workflows';

const row = (path: string, users: string[]) => ({ endpoint: { id: path, method: 'GET', host: 'a.test', pathTemplate: path }, cells: Object.fromEntries(users.map((u) => [u, {}])), flags: [], sameObject: null });

describe('access check workflow', () => {
  it('lists only operations used by some users and not others', () => {
    const m = { identities: [{ id: 'a', label: 'Alice' }, { id: 'd', label: 'Dave' }], columns: [], rows: [row('/both', ['a', 'd']), row('/one', ['a']), row('/none', [])] } as unknown as AuthMatrix;
    expect(accessRows(m).map((r) => [r.endpoint.pathTemplate, r.used, r.never])).toEqual([['/one', ['Alice'], ['Dave']]]);
  });
});

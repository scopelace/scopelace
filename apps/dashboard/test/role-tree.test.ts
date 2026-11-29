import { describe, expect, it } from 'vitest';
import type { AuthMatrix, MatrixCell } from '../src/lib/api';
import { buildRoleTree, diffsOf, markOf } from '../src/lib/role-tree';

const cell = (ok: number, denied: number, count = ok + denied): MatrixCell => ({ count, statuses: [], ok, denied, lastExchangeId: 'x', okSize: null });
const row = (method: string, path: string, cells: Record<string, MatrixCell>): AuthMatrix['rows'][number] => ({ endpoint: { id: `${method} ${path}`, method, host: 'app.test', pathTemplate: path }, cells, flags: [], sameObject: null });

describe('roles side by side', () => {
  it('marks each cell from the traffic', () => {
    expect(markOf(undefined)).toBe('untried');
    expect(markOf(cell(1, 3))).toBe('reached');
    expect(markOf(cell(0, 2))).toBe('refused');
    expect(markOf(cell(0, 0, 2))).toBe('other');
  });

  it('flags differences, a guest that got in, and roles that never tried', () => {
    const r = row('GET', '/api/admin/users', { a: cell(2, 0), b: cell(0, 1), anonymous: cell(1, 0) });
    expect(diffsOf(r, ['a', 'b', 'anonymous'])).toEqual(['differs', 'guest']);
    expect(diffsOf(r, ['a', 'c'])).toEqual(['gaps']);
    expect(diffsOf(row('GET', '/x', { a: cell(1, 0), b: cell(1, 0) }), ['a', 'b'])).toEqual([]);
    // The same object answered for two of the roles shown.
    const same = { ...row('GET', '/w/{id}', { a: cell(1, 0), b: cell(1, 0) }), sameObject: { url: '/w/101', users: ['a', 'b'], exchangeIds: ['x1', 'x2'] } };
    expect(diffsOf(same, ['a', 'b'])).toEqual(['same']);
    expect(diffsOf(same, ['a', 'c'])).toEqual(['gaps']);
  });

  it('nests paths as folders and merges single-child steps', () => {
    const [host] = buildRoleTree([
      row('GET', '/api/v1/users', {}),
      row('GET', '/api/v1/users/{id}', {}),
      row('POST', '/api/v1/orders', {}),
      row('GET', '/health', {}),
    ]);
    expect(host!.label).toBe('app.test');
    expect(host!.rows.map((x) => x.endpoint.pathTemplate)).toEqual(['/health']);
    expect(host!.folders.map((f) => f.label)).toEqual(['api/v1']);
    const v1 = host!.folders[0]!;
    expect(v1.rows.map((x) => x.endpoint.pathTemplate)).toEqual(['/api/v1/orders', '/api/v1/users']);
    expect(v1.folders.map((f) => f.label)).toEqual(['users']);
    expect(host!.all).toHaveLength(4);
  });
});

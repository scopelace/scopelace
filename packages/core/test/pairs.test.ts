import { describe, expect, it } from 'vitest';
import { userPairs } from '../src/index.ts';

let t = 0;
const r = (identity: string, target: string, status: number, body: string, method = 'GET') => ({ id: `${identity}-${++t}`, method, target, identity, status, at: new Date(2026, 10, 21, 10, 0, t), body });

describe('users compared', () => {
  it('pairs other users with the first user on the same target and ranks the same response first', () => {
    const pairs = userPairs([
      r('alice', '/api/notes/7', 200, '{"id":7,"text":"secret","token":"[REDACTED:jwt:aaaa1111]"}'),
      r('bob', '/api/notes/7', 200, '{"id":7,"text":"secret","token":"[REDACTED:jwt:bbbb2222]"}'),
      r('carol', '/api/notes/7', 403, '{"error":"forbidden"}'),
      r('alice', '/api/me', 200, '{"name":"alice"}'),
      r('bob', '/api/me', 200, '{"name":"bob"}'),
      r('alice', '/api/only-alice', 200, '{}'),
    ]);
    expect(pairs.map((p) => [p.target, p.kind, p.baseline.identity, p.other.identity])).toEqual([
      ['GET /api/notes/7', 'same-response', 'alice', 'bob'],
      ['GET /api/me', 'both-allowed', 'alice', 'bob'],
      ['GET /api/notes/7', 'other-denied', 'alice', 'carol'],
    ]);
  });

  it('uses the owner\'s latest allowed request as the baseline and keeps methods apart', () => {
    const pairs = userPairs([
      r('alice', '/api/x/1', 200, '{"a":1}'),
      r('alice', '/api/x/1', 500, 'oops'),
      r('bob', '/api/x/1', 200, '{"a":1}', 'DELETE'),
      r('bob', '/api/x/1', 404, '{}'),
    ]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toMatchObject({ kind: 'other-denied', baseline: { status: 200 }, other: { status: 404 } });
  });

  it('reports a refused owner as nothing to compare', () => {
    expect(userPairs([r('alice', '/a', 401, ''), r('bob', '/a', 200, 'x')])[0]!.kind).toBe('owner-denied');
  });
});

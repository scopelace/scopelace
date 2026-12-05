import { describe, expect, it } from 'vitest';
import { evidenceGaps } from '../src/lib/gaps';

const users = [{ id: 'a', label: 'Alice' }, { id: 'd', label: 'Dave' }];
const ok = { status: 200, capturedAt: '2026-11-20T10:00:00Z' };

describe('evidence gaps', () => {
  it('names what is not recorded', () => {
    expect(evidenceGaps({ users, called: ['a'], requests: [ok], cases: [] })).toEqual([
      'Never recorded as: Dave.',
      'No request without credentials is recorded.',
      'Only successful answers are recorded; no refusal or error to compare with.',
      'No test card asks a question about it yet.',
    ]);
  });

  it('says nothing when the evidence covers it', () => {
    expect(evidenceGaps({ users, called: ['a', 'd', 'anonymous'], requests: [ok, { ...ok, status: 403 }], cases: [{ result: 'passed' }] })).toEqual([]);
  });

  it('never reads no traffic as a result', () => {
    expect(evidenceGaps({ users, called: [], requests: [], cases: [] })).toHaveLength(1);
  });
});

import { describe, expect, it } from 'vitest';
import { standUpNote } from '../src/components/done-today';
import type { Today } from '../src/lib/api';

const base: Today = {
  since: '2026-11-26T00:00:00.000Z', requests: 40, endpointsTested: 3,
  cases: { passed: 4, failed: 2, blocked: 0, skipped: 0 },
  defectsLogged: [{ id: 'a', title: 'Members of other workspaces can read tasks', severity: 'high' }],
  verified: 1, reopenedToday: 0,
  open: { total: 3, bySeverity: { high: 1, medium: 2 }, top: [] },
  waitingRetest: [{ id: 'b', title: 'Archived tasks show in search', fixedIn: '2.4.1' }],
};

describe('stand-up note', () => {
  it('says what was run, logged, verified, open and waiting', () => {
    const note = standUpNote(base, 'TeamBoard');
    expect(note).toBe([
      'Today on TeamBoard:',
      '- 6 test cases run (4 passed, 2 failed), 3 endpoints marked tested, 1 defect logged, 1 verified fixed.',
      '  - New: Members of other workspaces can read tasks (high)',
      '- Open defects: 3 (1 high, 2 medium).',
      '- Waiting for retest: 1.',
      '  - Archived tasks show in search (fixed in 2.4.1)',
    ].join('\n'));
  });

  it('says so when nothing was tested', () => {
    const note = standUpNote({ ...base, endpointsTested: 0, cases: { passed: 0, failed: 0, blocked: 0, skipped: 0 }, defectsLogged: [], verified: 0, open: { total: 0, bySeverity: {}, top: [] }, waitingRetest: [] }, 'X');
    expect(note).toBe('Today on X:\n- Nothing tested yet today.\n- No open defects.');
  });
});

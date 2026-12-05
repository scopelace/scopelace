import { describe, expect, it } from 'vitest';
import { expectedStatuses, meetsExpected } from '../src/qa/expected.ts';

describe('expected status of a test case', () => {
  it('reads the codes named as statuses', () => {
    expect(expectedStatuses('Status: 403 or 404. The profile stays private')).toEqual(['403', '404']);
    expect(expectedStatuses('The server answers 2xx')).toEqual(['2xx']);
    expect(expectedStatuses('Returns 401, 403')).toEqual(['401', '403']);
  });

  it('does not take other numbers for a status', () => {
    expect(expectedStatuses('At most 100 items are listed for user 202')).toEqual([]);
    expect(expectedStatuses(null)).toEqual([]);
  });

  it('compares without guessing', () => {
    expect(meetsExpected(['403', '404'], 200)).toBe(false);
    expect(meetsExpected(['2xx'], 201)).toBe(true);
    expect(meetsExpected([], 200)).toBeNull();
    expect(meetsExpected(['200'], 0)).toBeNull();
  });
});

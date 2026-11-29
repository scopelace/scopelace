import type { DefectState, TestResult } from './api';

/** Each test result's label, text tone and bar colour, shared by the report and Test runs. */
export const RESULT: Record<TestResult, [string, string, string]> = {
  passed: ['Passed', 'text-good', 'var(--color-good)'],
  failed: ['Failed', 'text-bad', 'var(--color-bad)'],
  blocked: ['Blocked', 'text-violet', 'var(--color-violet)'],
  'in-progress': ['In progress', 'text-warn', 'var(--color-warn)'],
  skipped: ['Skipped', 'text-dim', 'var(--color-dim)'],
  'not-run': ['Not run', 'text-faint', 'var(--color-line-hot)'],
};
export const RESULT_KEYS = Object.keys(RESULT) as TestResult[];

/** Each defect state's label and badge style. */
export const STATE: Record<DefectState, [string, string]> = {
  open: ['Open', 'border-bad/50 text-bad'],
  fixed: ['Fixed: retest', 'border-warn/60 text-warn'],
  verified: ['Verified fixed', 'border-good/50 text-good'],
  reopened: ['Reopened', 'border-bad/60 bg-bad/10 text-bad'],
};

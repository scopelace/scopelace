import { describe, expect, it } from 'vitest';
import { casesFromCsv, changeOf, compareTestRuns, evaluateGate, junitXml, median, parseCsv, parseGate, parseRunRows, runCounts, slowerEndpoints, splitSteps, type TestRunRow } from '../src/index.ts';

const row = (key: string, result: TestRunRow['result'], defects: string[] = []): TestRunRow => ({ key, endpointId: null, endpoint: key, host: 'h', result, defects, tester: null });

describe('test runs', () => {
  it('names each change between two runs', () => {
    expect(changeOf('passed', 'failed')).toBe('regression');
    expect(changeOf('not-run', 'failed')).toBe('new-failure');
    expect(changeOf('absent', 'failed')).toBe('new-failure');
    expect(changeOf('failed', 'failed')).toBe('still-failing');
    expect(changeOf('failed', 'passed')).toBe('fixed');
    expect(changeOf('failed', 'not-run')).toBe('not-retested');
    expect(changeOf('failed', 'absent')).toBe('not-retested');
    expect(changeOf('not-run', 'passed')).toBe('newly-passed');
    expect(changeOf('passed', 'skipped')).toBe('not-run-now');
    expect(changeOf('passed', 'passed')).toBe('unchanged');
    expect(changeOf('skipped', 'not-run')).toBe('unchanged');
  });

  it('compares by key, puts regressions first and lists defects that came and went', () => {
    const a = [row('GET /a', 'passed'), row('GET /b', 'failed', ['IDOR (high)']), row('GET /gone', 'passed')];
    const b = [row('GET /a', 'failed', ['Leak (low)']), row('GET /b', 'failed', ['Other (low)']), row('GET /new', 'passed')];
    const d = compareTestRuns(a, b);
    expect(d.rows.map((r) => [r.key, r.change])).toEqual([['GET /a', 'regression'], ['GET /b', 'still-failing'], ['GET /new', 'newly-passed'], ['GET /gone', 'not-run-now']]);
    expect(d.rows[1]).toMatchObject({ newDefects: ['Other (low)'], goneDefects: ['IDOR (high)'] });
    expect(d.rows[3]?.after).toBe('absent');
    expect(d.counts.regression).toBe(1);
    expect(d.counts.unchanged).toBe(0);
  });

  it('counts results and reads stored rows defensively', () => {
    expect(runCounts([row('a', 'passed'), row('b', 'passed'), row('c', 'failed')])).toMatchObject({ passed: 2, failed: 1, 'not-run': 0 });
    expect(parseRunRows([row('a', 'passed'), { key: 'x', endpoint: 'x', result: 'weird' }, null, 'no'])).toHaveLength(1);
    expect(parseRunRows({})).toEqual([]);
  });

  it('writes JUnit with failure text and escapes it', () => {
    const out = junitXml('Release <2>', [{ host: 'h', endpoint: 'GET /a', result: 'failed', defects: ['x'], failureText: 'x\nExpected: 403 & no data\u0001' }, { host: 'h', endpoint: 'GET /b', result: 'not-run', defects: [] }], '2026-11-25T10:00:00.000Z');
    expect(out).toContain('name="Release &lt;2&gt;"');
    expect(out).toContain('Expected: 403 &amp; no data</failure>');
    expect(out).toContain('<skipped message="not run"/>');
    expect(out).toContain('timestamp="2026-11-25T10:00:00.000Z"');
    expect(out).toContain('tests="2" failures="1" errors="0" skipped="1"');
  });
});

describe('release gate', () => {
  const gate = { blockAtOrAbove: 'high' as const, maxRegressions: 0, maxBlocked: 1, suites: [{ tag: 'smoke', minRunPct: 100, minPassPct: 90 }] };
  const smoke = (result: TestRunRow['result']) => ({ result, tags: ['smoke'] });

  it('goes when every rule holds, and says why each passed', () => {
    const r = evaluateGate(gate, { cases: [smoke('passed'), smoke('passed'), { result: 'blocked', tags: [] }], defects: [{ title: 'Typo', severity: 'low', state: 'open' }, { title: 'IDOR', severity: 'high', state: 'verified' }], regressions: null });
    expect(r.verdict).toBe('go');
    expect(r.checks.map((c) => [c.id, c.ok])).toEqual([['defects', true], ['regressions', true], ['blocked', true], ['suite:smoke', true]]);
    expect(r.checks[1]!.detail).toBe('no earlier run to compare with');
  });

  it('stops on an open high defect, a regression, too many blocked or a suite not run', () => {
    const r = evaluateGate(gate, { cases: [smoke('passed'), smoke('not-run'), { result: 'blocked', tags: [] }, { result: 'blocked', tags: [] }], defects: [{ title: 'IDOR', severity: 'critical', state: 'fixed' }], regressions: 2 });
    expect(r.verdict).toBe('no-go');
    expect(r.checks.filter((c) => !c.ok).map((c) => c.id)).toEqual(['defects', 'regressions', 'blocked', 'suite:smoke']);
    expect(r.checks.find((c) => c.id === 'suite:smoke')!.detail).toBe('1 of 2 run (50%), 1 passed (50%)');
    // A suite with no case at all is not met.
    expect(evaluateGate({ ...gate, suites: [{ tag: 'checkout', minRunPct: 0, minPassPct: 0 }] }, { cases: [], defects: [], regressions: 0 }).checks.at(-1)).toMatchObject({ ok: false, detail: 'no test case is tagged “checkout”' });
  });

  it('reads gate rules strictly', () => {
    expect(parseGate({ blockAtOrAbove: null, maxRegressions: null, maxBlocked: 0, suites: [{ tag: ' Smoke Tests ', minRunPct: 100, minPassPct: 95 }] })).toEqual({ blockAtOrAbove: null, maxRegressions: null, maxBlocked: 0, suites: [{ tag: 'smoke-tests', minRunPct: 100, minPassPct: 95 }] });
    expect(() => parseGate({ blockAtOrAbove: 'urgent' })).toThrow(/blockAtOrAbove/);
    expect(() => parseGate({ maxRegressions: -1 })).toThrow(/maxRegressions/);
    expect(() => parseGate({ suites: [{ tag: 'a', minRunPct: 101, minPassPct: 0 }] })).toThrow(/between 0 and 100/);
    expect(() => parseGate({ suites: [{ tag: 'a', minRunPct: 1, minPassPct: 0 }, { tag: 'A', minRunPct: 1, minPassPct: 0 }] })).toThrow(/twice/);
  });
});

describe('test case import', () => {
  it('reads quoted CSV with newlines, doubled quotes and a BOM', () => {
    expect(parseCsv('﻿a,b\r\n"x, y","say ""hi""\nthere"\n\n')).toEqual([['a', 'b'], ['x, y', 'say "hi"\nthere']]);
  });

  it('maps TestRail and Xray column names and splits steps', () => {
    const csv = 'ID,Title,Section,Preconditions,Steps,Expected Result,Endpoint\nC12,Login works,"Smoke, Auth",User exists,"1. Open login 2. Submit",Signed in,POST /api/login\n,,Smoke,,,,\n';
    const r = casesFromCsv(csv);
    expect(r.skipped).toBe(1);
    expect(r.cases[0]).toEqual({ id: 'C12', title: 'Login works', tags: ['smoke', 'auth'], preconditions: 'User exists', steps: ['Open login', 'Submit'], expected: 'Signed in', endpoint: 'POST /api/login' });
    expect(casesFromCsv('Summary,Labels,Test Steps\nA,regression,"one\ntwo"').cases[0]).toMatchObject({ title: 'A', tags: ['regression'], steps: ['one', 'two'] });
    expect(() => casesFromCsv('foo,bar\n1,2')).toThrow(/No title column/);
    expect(splitSteps('Just one step')).toEqual(['Just one step']);
  });
});

describe('slower endpoints between runs', () => {
  const row = (key: string, ms?: number): TestRunRow => ({ key, endpointId: key, endpoint: key, host: 'h', result: 'passed', defects: [], tester: null, ...(ms !== undefined && { ms }) });
  it('lists only clear slowdowns, by how much the time grew', () => {
    const before = [row('a', 100), row('b', 20), row('c', 400), row('d', 300), row('e')];
    const after = [row('a', 900), row('b', 45), row('c', 500), row('d', 700), row('e', 5000), row('f', 9000)];
    expect(slowerEndpoints(before, after).map((r) => [r.key, r.before, r.after])).toEqual([['a', 100, 900], ['d', 300, 700]]);
  });
  it('keeps the time through a stored snapshot and takes the median', () => {
    expect(parseRunRows([{ key: 'k', endpoint: 'e', result: 'passed', ms: 12.5 }, { key: 'x', endpoint: 'e', result: 'passed', ms: -1 }]).map((r) => r.ms)).toEqual([12.5, undefined]);
    expect([median([]), median([3, 1, 2]), median([4, 1, 3, 2])]).toEqual([0, 2, 2.5]);
  });
});

/**
 * Test runs: a snapshot of every endpoint's result, saved under the build or
 * release it was run against, so this release can be compared with the last.
 * Endpoints are matched on method, host and path, which survive a re-import.
 */

export type TestResult = 'passed' | 'failed' | 'blocked' | 'in-progress' | 'skipped' | 'not-run';
export const TEST_RESULTS: TestResult[] = ['passed', 'failed', 'blocked', 'in-progress', 'skipped', 'not-run'];

export interface TestRunRow {
  /** `METHOD host/path`: the match key between runs. */
  key: string;
  endpointId: string | null;
  endpoint: string;
  host: string;
  result: TestResult;
  defects: string[];
  tester: string | null;
  /** Test cases: their suite tags (smoke, regression, ...). */
  tags?: string[];
  /** Endpoints: the median response time, in ms, of the traffic this run saw. */
  ms?: number;
}

export type RunChange =
  | 'regression' // passed before, fails now
  | 'new-failure' // fails now, was not run, in progress, skipped or absent before
  | 'fixed' // failed before, passes now
  | 'still-failing'
  | 'not-retested' // failed before, not passed or failed now
  | 'newly-passed' // passes now, was not run, skipped, in progress or absent before
  | 'not-run-now' // passed before, not run now
  | 'unchanged';

export const RUN_CHANGES: RunChange[] = ['regression', 'new-failure', 'fixed', 'still-failing', 'not-retested', 'newly-passed', 'not-run-now', 'unchanged'];

export interface RunDiffRow {
  key: string;
  endpointId: string | null;
  endpoint: string;
  host: string;
  before: TestResult | 'absent';
  after: TestResult | 'absent';
  change: RunChange;
  /** Defects now that were not there before, and those that went away. */
  newDefects: string[];
  goneDefects: string[];
}

export function runCounts(rows: Pick<TestRunRow, 'result'>[]): Record<TestResult, number> {
  const out: Record<TestResult, number> = { passed: 0, failed: 0, blocked: 0, 'in-progress': 0, skipped: 0, 'not-run': 0 };
  for (const r of rows) out[r.result] += 1;
  return out;
}

export function changeOf(before: TestResult | 'absent', after: TestResult | 'absent'): RunChange {
  if (after === 'failed') return before === 'failed' ? 'still-failing' : before === 'passed' ? 'regression' : 'new-failure';
  if (before === 'failed') return after === 'passed' ? 'fixed' : 'not-retested';
  if (after === 'passed') return before === 'passed' ? 'unchanged' : 'newly-passed';
  if (before === 'passed') return 'not-run-now';
  return 'unchanged';
}

/** Every endpoint in either run, with what changed, most urgent first. */
export function compareTestRuns(before: TestRunRow[], after: TestRunRow[]): { rows: RunDiffRow[]; counts: Record<RunChange, number> } {
  const a = new Map(before.map((r) => [r.key, r]));
  const b = new Map(after.map((r) => [r.key, r]));
  const keys = [...new Set([...a.keys(), ...b.keys()])];
  const rows = keys.map((key): RunDiffRow => {
    const x = a.get(key);
    const y = b.get(key);
    const ref = y ?? x!;
    const bd = new Set(x?.defects ?? []);
    const ad = new Set(y?.defects ?? []);
    const beforeR = x?.result ?? 'absent';
    const afterR = y?.result ?? 'absent';
    return {
      key,
      endpointId: y?.endpointId ?? x?.endpointId ?? null,
      endpoint: ref.endpoint,
      host: ref.host,
      before: beforeR,
      after: afterR,
      change: changeOf(beforeR, afterR),
      newDefects: [...ad].filter((d) => !bd.has(d)),
      goneDefects: [...bd].filter((d) => !ad.has(d)),
    };
  });
  rows.sort((p, q) => RUN_CHANGES.indexOf(p.change) - RUN_CHANGES.indexOf(q.change) || p.key.localeCompare(q.key));
  const counts = Object.fromEntries(RUN_CHANGES.map((c) => [c, 0])) as Record<RunChange, number>;
  for (const r of rows) counts[r.change] += 1;
  return { rows, counts };
}

export interface SlowerRow { key: string; endpointId: string | null; endpoint: string; host: string; before: number; after: number }

/** The median of a list of numbers (0 for none). */
export function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/**
 * Endpoints that answer clearly slower in `after` than in `before`: at least
 * `factor` times the time and `minMs` more, so a 20 ms to 40 ms wobble is not
 * a slowdown. Slowest first by how much the time grew.
 */
export function slowerEndpoints(before: TestRunRow[], after: TestRunRow[], { factor = 1.5, minMs = 200 } = {}): SlowerRow[] {
  const a = new Map(before.filter((r) => r.ms !== undefined).map((r) => [r.key, r.ms!]));
  return after
    .flatMap((r) => {
      const was = a.get(r.key);
      if (was === undefined || r.ms === undefined) return [];
      return r.ms >= was * factor && r.ms - was >= minMs ? [{ key: r.key, endpointId: r.endpointId, endpoint: r.endpoint, host: r.host, before: Math.round(was), after: Math.round(r.ms) }] : [];
    })
    .sort((x, y) => y.after / Math.max(1, y.before) - x.after / Math.max(1, x.before));
}

/** Read a stored snapshot back, dropping rows that do not have the expected shape. */
export function parseRunRows(v: unknown): TestRunRow[] {
  if (!Array.isArray(v)) return [];
  const ok = TEST_RESULTS;
  return v.flatMap((r) => {
    if (!r || typeof r !== 'object') return [];
    const o = r as Record<string, unknown>;
    if (typeof o.key !== 'string' || typeof o.endpoint !== 'string' || !ok.includes(o.result as TestResult)) return [];
    return [{
      key: o.key,
      endpointId: typeof o.endpointId === 'string' ? o.endpointId : null,
      endpoint: o.endpoint,
      host: typeof o.host === 'string' ? o.host : '',
      result: o.result as TestResult,
      defects: Array.isArray(o.defects) ? o.defects.filter((d): d is string => typeof d === 'string') : [],
      tester: typeof o.tester === 'string' ? o.tester : null,
      ...(Array.isArray(o.tags) && { tags: o.tags.filter((d): d is string => typeof d === 'string') }),
      ...(typeof o.ms === 'number' && Number.isFinite(o.ms) && o.ms >= 0 && { ms: o.ms }),
    }];
  });
}

const xml = (v: string) =>
  // XML 1.0 cannot hold control characters, so they are dropped.
  // eslint-disable-next-line no-control-regex
  v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * JUnit XML for CI dashboards (Jenkins, GitLab, Azure DevOps, GitHub test
 * reporters): one suite per host, one case per endpoint. A confirmed defect
 * is a failure; skipped, in progress and not run are skipped.
 */
export function junitXml(name: string, rows: { host: string; endpoint: string; result: TestResult; defects: string[]; failureText?: string }[], timestamp?: string): string {
  const hosts = [...new Set(rows.map((t) => t.host))];
  const skip: TestResult[] = ['skipped', 'blocked', 'in-progress', 'not-run'];
  const count = (rs: typeof rows, k: TestResult[]) => rs.filter((t) => k.includes(t.result)).length;
  const word: Record<string, string> = { 'in-progress': 'in progress', skipped: 'skipped', blocked: 'blocked', 'not-run': 'not run' };
  const suites = hosts.map((h) => {
    const rs = rows.filter((t) => t.host === h);
    const cases = rs.map((t) => {
      const open = `    <testcase classname="${xml(h)}" name="${xml(t.endpoint)}">`;
      if (t.result === 'failed') return `${open}\n      <failure message="${xml(`${t.defects.length} confirmed defect${t.defects.length === 1 ? '' : 's'}`)}">${xml(t.failureText ?? t.defects.join('\n'))}</failure>\n    </testcase>`;
      if (t.result !== 'passed') return `${open}\n      <skipped message="${xml(word[t.result] ?? t.result)}"/>\n    </testcase>`;
      return `${open}</testcase>`;
    });
    return `  <testsuite name="${xml(h)}" tests="${rs.length}" failures="${count(rs, ['failed'])}" errors="0" skipped="${count(rs, skip)}"${timestamp ? ` timestamp="${xml(timestamp)}"` : ''}>\n${cases.join('\n')}\n  </testsuite>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="${xml(name)}" tests="${rows.length}" failures="${count(rows, ['failed'])}" errors="0" skipped="${count(rows, skip)}">\n${suites.join('\n')}\n</testsuites>\n`;
}

/* ---- Release gate: the rules a run must meet to ship ---- */

type GateSeverity = 'critical' | 'high' | 'medium' | 'low';
const SEV_RANK: Record<string, number> = { critical: 4, high: 3, medium: 2, low: 1, info: 0 };

export interface SuiteRule { tag: string; minRunPct: number; minPassPct: number }
export interface ReleaseGate {
  /** No unverified defect at or above this severity; null = no rule. */
  blockAtOrAbove: GateSeverity | null;
  /** At most this many regressions against the run before; null = no rule. */
  maxRegressions: number | null;
  /** At most this many blocked test cases; null = no rule. */
  maxBlocked: number | null;
  suites: SuiteRule[];
}
export const DEFAULT_GATE: ReleaseGate = { blockAtOrAbove: 'high', maxRegressions: 0, maxBlocked: null, suites: [{ tag: 'smoke', minRunPct: 100, minPassPct: 100 }] };

/** Defect states after confirmation: open (or null), fixed by dev, verified by a retest, reopened. */
export type DefectState = 'open' | 'fixed' | 'verified' | 'reopened';
export interface GateDefect { title: string; severity: string | null; state: DefectState }

export interface GateInput {
  cases: Pick<TestRunRow, 'result' | 'tags'>[];
  defects: GateDefect[];
  /** Regressions against the run before, or null when there is none to compare with. */
  regressions: number | null;
}
export interface GateCheck { id: string; label: string; ok: boolean; detail: string }
export interface GateResult { verdict: 'go' | 'no-go'; checks: GateCheck[] }

const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : 0);

/** Every rule of the gate against one run (or the current results), with why it passed or not. */
export function evaluateGate(gate: ReleaseGate, run: GateInput): GateResult {
  const checks: GateCheck[] = [];
  if (gate.blockAtOrAbove) {
    const min = SEV_RANK[gate.blockAtOrAbove] ?? 3;
    const open = run.defects.filter((d) => d.state !== 'verified' && (SEV_RANK[d.severity ?? 'info'] ?? 0) >= min);
    checks.push({ id: 'defects', label: `No open ${gate.blockAtOrAbove === 'low' ? '' : `${gate.blockAtOrAbove} or worse `}defects`, ok: open.length === 0, detail: open.length ? `${open.length} open: ${open.slice(0, 3).map((d) => `${d.title} (${d.severity ?? 'info'})`).join('; ')}${open.length > 3 ? '; …' : ''}` : 'none open' });
  }
  if (gate.maxRegressions !== null) {
    checks.push(run.regressions === null
      ? { id: 'regressions', label: `At most ${gate.maxRegressions} regressions`, ok: true, detail: 'no earlier run to compare with' }
      : { id: 'regressions', label: `At most ${gate.maxRegressions} regressions`, ok: run.regressions <= gate.maxRegressions, detail: `${run.regressions} against the run before` });
  }
  if (gate.maxBlocked !== null) {
    const n = run.cases.filter((c) => c.result === 'blocked').length;
    checks.push({ id: 'blocked', label: `At most ${gate.maxBlocked} blocked test cases`, ok: n <= gate.maxBlocked, detail: `${n} blocked` });
  }
  for (const s of gate.suites) {
    const cs = run.cases.filter((c) => (c.tags ?? []).includes(s.tag));
    const ran = cs.filter((c) => c.result === 'passed' || c.result === 'failed').length;
    const passed = cs.filter((c) => c.result === 'passed').length;
    const runPct = pct(ran, cs.length);
    const passPct = pct(passed, cs.length);
    checks.push({
      id: `suite:${s.tag}`,
      label: `${s.tag}: ${s.minRunPct}% run, ${s.minPassPct}% passed`,
      ok: cs.length > 0 && runPct >= s.minRunPct && passPct >= s.minPassPct,
      detail: cs.length ? `${ran} of ${cs.length} run (${runPct}%), ${passed} passed (${passPct}%)` : `no test case is tagged “${s.tag}”`,
    });
  }
  return { verdict: checks.every((c) => c.ok) ? 'go' : 'no-go', checks };
}

/** Reads gate rules sent by the dashboard; throws a message naming what is wrong. */
export function parseGate(v: unknown): ReleaseGate {
  if (!v || typeof v !== 'object') throw new Error('The gate must be an object');
  const o = v as Record<string, unknown>;
  const sev = o.blockAtOrAbove ?? null;
  if (sev !== null && !['critical', 'high', 'medium', 'low'].includes(sev as string)) throw new Error('blockAtOrAbove must be critical, high, medium, low or null');
  const num = (k: string) => {
    const x = o[k] ?? null;
    if (x === null) return null;
    if (typeof x !== 'number' || !Number.isInteger(x) || x < 0 || x > 100000) throw new Error(`${k} must be a whole number of 0 or more, or null`);
    return x;
  };
  const suites = o.suites ?? [];
  if (!Array.isArray(suites) || suites.length > 20) throw new Error('suites must be a list of at most 20 rules');
  const tags = new Set<string>();
  const parsed = suites.map((x, i): SuiteRule => {
    const r = (x ?? {}) as Record<string, unknown>;
    const tag = typeof r.tag === 'string' ? normTag(r.tag) : '';
    if (!tag) throw new Error(`suite ${i + 1}: a tag is required`);
    if (tags.has(tag)) throw new Error(`suite “${tag}” is listed twice`);
    tags.add(tag);
    const p = (k: string) => {
      const n = r[k];
      if (typeof n !== 'number' || n < 0 || n > 100) throw new Error(`suite “${tag}”: ${k} must be between 0 and 100`);
      return n;
    };
    return { tag, minRunPct: p('minRunPct'), minPassPct: p('minPassPct') };
  });
  return { blockAtOrAbove: sev as ReleaseGate['blockAtOrAbove'], maxRegressions: num('maxRegressions'), maxBlocked: num('maxBlocked'), suites: parsed };
}

/** A suite tag: lowercase, words joined by dashes. */
export function normTag(t: string): string {
  return t.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|(?<!-)-+$/g, '').slice(0, 40);
}

/* ---- CSV, for test case import from TestRail, Xray, Zephyr or a spreadsheet ---- */

/** RFC 4180 CSV: quoted fields, doubled quotes, newlines inside quotes, CRLF or LF, a leading BOM. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => x !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x !== '')) rows.push(row);
  return rows;
}

export interface ImportedCase { title: string; preconditions: string; steps: string[]; expected: string; tags: string[]; endpoint: string; id: string }

const COLS: Record<keyof ImportedCase, string[]> = {
  title: ['title', 'summary', 'name', 'test case', 'test name'],
  preconditions: ['preconditions', 'precondition', 'pre-conditions', 'prerequisites'],
  steps: ['steps', 'test steps', 'steps (text)', 'step', 'action', 'test script (step-by-step) - step'],
  expected: ['expected', 'expected result', 'expected results', 'expected result(s)', 'steps (expected result)', 'test script (step-by-step) - expected result'],
  tags: ['tags', 'labels', 'section', 'suite', 'type', 'component', 'components'],
  endpoint: ['endpoint', 'api', 'request', 'operation'],
  id: ['id', 'key', 'case id', 'test case id', 'issue key'],
};

/** Steps written as lines, or as "1. ... 2. ..." on one line. */
export function splitSteps(v: string): string[] {
  const lines = v.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  const parts = lines.length > 1 ? lines : v.split(/(?:^|\s)(?=\d+[.)]\s)/).map((x) => x.trim()).filter(Boolean);
  return parts.map((x) => x.replace(/^\d+[.)]\s+/, '').trim()).filter(Boolean).slice(0, 50);
}

/** Test cases from a CSV with a header row; columns are matched by their usual names in TestRail, Xray, Zephyr and spreadsheets. */
export function casesFromCsv(text: string): { cases: ImportedCase[]; columns: Partial<Record<keyof ImportedCase, string>>; skipped: number } {
  const [head, ...rows] = parseCsv(text);
  if (!head) return { cases: [], columns: {}, skipped: 0 };
  const names = head.map((h) => h.trim().toLowerCase());
  const at: Partial<Record<keyof ImportedCase, number>> = {};
  const columns: Partial<Record<keyof ImportedCase, string>> = {};
  for (const k of Object.keys(COLS) as (keyof ImportedCase)[]) {
    const i = names.findIndex((n) => COLS[k].includes(n));
    if (i >= 0) { at[k] = i; columns[k] = head[i]!.trim(); }
  }
  if (at.title === undefined) throw new Error('No title column: name one Title, Summary or Name');
  let skipped = 0;
  const cases: ImportedCase[] = [];
  for (const r of rows) {
    const get = (k: keyof ImportedCase) => (at[k] === undefined ? '' : (r[at[k]!] ?? '').trim());
    const title = get('title');
    if (!title) { skipped++; continue; }
    cases.push({ title: title.slice(0, 300), preconditions: get('preconditions'), steps: splitSteps(get('steps')), expected: get('expected'), tags: get('tags').split(/[,;|]/).map(normTag).filter(Boolean), endpoint: get('endpoint'), id: get('id') });
  }
  return { cases, columns, skipped };
}

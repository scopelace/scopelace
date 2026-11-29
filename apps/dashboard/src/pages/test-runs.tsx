import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Copy, Download, Trash2, XCircle } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { Button, cn, Empty, ErrorNote, PageHeader, Panel, Skeleton } from '../components/ui';
import { api, type GateResult, type ReleaseGate, type RunChange, type RunDiff, type RunDiffRow, type TestResult, type TestRun, testCasesApi, testRunsApi } from '../lib/api';
import { fmtTime } from '../lib/format';
import { RESULT, RESULT_KEYS } from '../lib/results';

/*
 * Test runs: the current results (endpoints and test cases) saved under the
 * build or release they were run against, checked against the release gate
 * and signed off; then any two compared (or a run and now): what broke,
 * what was fixed, what was not run this time. Each run exports as JUnit.
 */

const CHANGE: Record<RunChange, { label: string; className: string; hint: string }> = {
  regression: { label: 'Regressions', className: 'border-bad/60 bg-bad/10 text-bad', hint: 'passed before, fails now' },
  'new-failure': { label: 'New failures', className: 'border-bad/40 text-bad', hint: 'fails now, was not run or not there before' },
  fixed: { label: 'Fixed', className: 'border-good/60 bg-good/10 text-good', hint: 'failed before, passes now' },
  'still-failing': { label: 'Still failing', className: 'border-warn/50 text-warn', hint: 'failed in both' },
  'not-retested': { label: 'Not retested', className: 'border-warn/40 text-warn', hint: 'failed before, not tested now' },
  'newly-passed': { label: 'Newly passed', className: 'border-good/40 text-good', hint: 'passes now, was not run before' },
  'not-run-now': { label: 'Not run now', className: 'border-line text-dim', hint: 'passed before, not tested now' },
  unchanged: { label: 'Unchanged', className: 'border-line text-faint', hint: 'same result in both' },
};
const CHANGES = Object.keys(CHANGE) as RunChange[];
const word = (r: TestResult | 'absent') => (r === 'absent' ? 'not there' : RESULT[r][0]);
const tone = (r: TestResult | 'absent') => (r === 'absent' ? 'text-faint' : RESULT[r][1]);
const empty = () => Object.fromEntries(RESULT_KEYS.map((k) => [k, 0])) as Record<TestResult, number>;

function Bar({ counts, className }: { counts: Record<TestResult, number>; className?: string }) {
  const sum = Object.values(counts).reduce((a, b) => a + b, 0) || 1;
  return (
    <div className={cn('flex h-2 overflow-hidden rounded-full bg-raised', className)} aria-hidden>
      {RESULT_KEYS.map((k) => (counts[k] ?? 0) > 0 && <span key={k} style={{ width: `${(counts[k] / sum) * 100}%`, background: RESULT[k][2] }} />)}
    </div>
  );
}

function Counts({ counts }: { counts: Record<TestResult, number> }) {
  return (
    <span className="flex flex-wrap gap-x-2 text-xs">
      {RESULT_KEYS.filter((k) => k !== 'blocked' || counts[k]).map((k) => <span key={k} className={counts[k] ? RESULT[k][1] : 'text-faint'}>{RESULT[k][0]} <span className="font-mono">{counts[k] ?? 0}</span></span>)}
    </span>
  );
}

function Verdict({ v, label }: { v: 'go' | 'no-go'; label?: string }) {
  return v === 'go'
    ? <span className="inline-flex items-center gap-1 rounded-full border border-good/50 bg-good/10 px-2 py-0.5 text-xs text-good"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden />{label ?? 'Gate met'}</span>
    : <span className="inline-flex items-center gap-1 rounded-full border border-bad/50 bg-bad/10 px-2 py-0.5 text-xs text-bad"><XCircle className="h-3.5 w-3.5" aria-hidden />{label ?? 'Gate not met'}</span>;
}

function Checks({ g }: { g: GateResult }) {
  return (
    <ul className="space-y-0.5 text-sm">
      {g.checks.map((c) => (
        <li key={c.id} className="flex flex-wrap items-baseline gap-2">
          {c.ok ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0 self-center text-good" aria-label="met" /> : <XCircle className="h-3.5 w-3.5 shrink-0 self-center text-bad" aria-label="not met" />}
          <span className="text-ink">{c.label}</span>
          <span className="text-xs text-dim">{c.detail}</span>
        </li>
      ))}
      {g.checks.length === 0 && <li className="text-xs text-faint">The gate has no rules: every run meets it.</li>}
    </ul>
  );
}

/** The gate's rules, edited in place, with what the current results would get. */
function Readiness({ programId, suite }: { programId: string; suite: string }) {
  const qc = useQueryClient();
  const gate = useQuery({ queryKey: ['program', programId, 'release-gate'], queryFn: () => testRunsApi.gate(programId) });
  const now = useQuery({ queryKey: ['program', programId, 'release-gate', 'now', suite], queryFn: () => testRunsApi.readiness(programId, suite || undefined) });
  const [edit, setEdit] = useState<ReleaseGate | null>(null);
  const save = useMutation({ mutationFn: (g: ReleaseGate) => testRunsApi.setGate(programId, g), onSuccess: () => { setEdit(null); void qc.invalidateQueries({ queryKey: ['program', programId, 'release-gate'] }); } });
  const g = edit ?? gate.data;
  const numOrNull = (v: string) => (v.trim() === '' ? null : Math.max(0, Math.floor(Number(v)) || 0));
  return (
    <Panel title="Release readiness" action={now.data && <Verdict v={now.data.result.verdict} label={now.data.result.verdict === 'go' ? 'Ready to ship now' : 'Not ready now'} />}>
      <p className="text-xs text-faint">The rules a run must meet to ship. Below: what the current results{suite ? ` (suite ${suite})` : ''} get against them{now.data?.regressions === null ? '' : ', regressions counted against the last saved run'}.</p>
      {now.data && <div className="mt-2"><Checks g={now.data.result} /></div>}
      <ErrorNote error={now.error ?? gate.error} />
      {g && !edit && <Button size="sm" className="mt-3" onClick={() => setEdit(g)}>Change the rules</Button>}
      {edit && (
        <form className="mt-3 space-y-2 rounded-md border border-line bg-raised/40 p-3" aria-label="Release gate rules" onSubmit={(e) => { e.preventDefault(); save.mutate(edit); }}>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <label className="text-xs text-dim">No open defects at or above
              <select value={edit.blockAtOrAbove ?? ''} onChange={(e) => setEdit({ ...edit, blockAtOrAbove: (e.target.value || null) as ReleaseGate['blockAtOrAbove'] })} className="mt-0.5 block w-full rounded border border-line bg-raised px-2 py-1 text-sm text-ink">
                <option value="">no rule</option>{['critical', 'high', 'medium', 'low'].map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
            <label className="text-xs text-dim">Most regressions allowed<input inputMode="numeric" value={edit.maxRegressions ?? ''} onChange={(e) => setEdit({ ...edit, maxRegressions: numOrNull(e.target.value) })} placeholder="no rule" className="mt-0.5 block w-full rounded border border-line bg-raised px-2 py-1 text-sm text-ink" /></label>
            <label className="text-xs text-dim">Most blocked cases allowed<input inputMode="numeric" value={edit.maxBlocked ?? ''} onChange={(e) => setEdit({ ...edit, maxBlocked: numOrNull(e.target.value) })} placeholder="no rule" className="mt-0.5 block w-full rounded border border-line bg-raised px-2 py-1 text-sm text-ink" /></label>
          </div>
          <div className="text-xs font-medium text-dim">Suites that must be run and pass</div>
          {edit.suites.map((s, i) => (
            <div key={i} className="flex flex-wrap items-end gap-2">
              <label className="text-xs text-dim">Suite<input value={s.tag} onChange={(e) => setEdit({ ...edit, suites: edit.suites.map((x, j) => (j === i ? { ...x, tag: e.target.value } : x)) })} className="mt-0.5 block w-36 rounded border border-line bg-raised px-2 py-1 text-sm text-ink" /></label>
              <label className="text-xs text-dim">% run<input inputMode="numeric" value={s.minRunPct} onChange={(e) => setEdit({ ...edit, suites: edit.suites.map((x, j) => (j === i ? { ...x, minRunPct: Math.min(100, Math.max(0, Number(e.target.value) || 0)) } : x)) })} className="mt-0.5 block w-20 rounded border border-line bg-raised px-2 py-1 text-sm text-ink" /></label>
              <label className="text-xs text-dim">% passed<input inputMode="numeric" value={s.minPassPct} onChange={(e) => setEdit({ ...edit, suites: edit.suites.map((x, j) => (j === i ? { ...x, minPassPct: Math.min(100, Math.max(0, Number(e.target.value) || 0)) } : x)) })} className="mt-0.5 block w-20 rounded border border-line bg-raised px-2 py-1 text-sm text-ink" /></label>
              <button type="button" aria-label={`Remove suite rule ${s.tag}`} onClick={() => setEdit({ ...edit, suites: edit.suites.filter((_, j) => j !== i) })} className="mb-1 inline-grid h-7 w-7 place-items-center rounded-md text-faint hover:bg-bad/10 hover:text-bad"><Trash2 className="h-3.5 w-3.5" /></button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={() => setEdit({ ...edit, suites: [...edit.suites, { tag: '', minRunPct: 100, minPassPct: 100 }] })}>Add a suite rule</Button>
            <Button type="submit" size="sm" tone="primary" disabled={save.isPending}>Save rules</Button>
            <Button type="button" size="sm" tone="ghost" onClick={() => setEdit(null)}>Cancel</Button>
          </div>
          <ErrorNote error={save.error} />
        </form>
      )}
    </Panel>
  );
}

function SaveRun({ programId, now, tags, suite, setSuite }: { programId: string; now: Record<TestResult, number> | null; tags: string[]; suite: string; setSuite: (s: string) => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [environment, setEnvironment] = useState('');
  const [assignee, setAssignee] = useState('');
  const [reset, setReset] = useState(false);
  const save = useMutation({
    mutationFn: () => testRunsApi.create(programId, { name: name.trim(), ...(note.trim() && { note: note.trim() }), ...(environment.trim() && { environment: environment.trim() }), ...(assignee.trim() && { assignee: assignee.trim() }), reset, ...(suite && { suite }) }),
    onSuccess: () => {
      setName('');
      setNote('');
      setAssignee('');
      setReset(false);
      void qc.invalidateQueries({ queryKey: ['program', programId] });
    },
  });
  return (
    <Panel title="Save the current results as a run">
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {now && (
          <div className="space-y-1">
            <Bar counts={now} />
            <Counts counts={now} />
          </div>
        )}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <label className="block text-xs text-dim">
            Build or release
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required placeholder="e.g. 2.4.0 (build 1182)" className="mt-0.5 block w-full rounded-md border border-line bg-raised px-2 py-1.5 text-sm text-ink placeholder:text-faint" />
          </label>
          <label className="block text-xs text-dim">
            Test cases
            <select value={suite} onChange={(e) => setSuite(e.target.value)} className="mt-0.5 block w-full rounded-md border border-line bg-raised px-2 py-1.5 text-sm text-ink">
              <option value="">All test cases</option>
              {tags.map((t) => <option key={t} value={t}>Suite: {t}</option>)}
            </select>
          </label>
          <label className="block text-xs text-dim">
            Environment <span className="text-faint">(optional)</span>
            <input value={environment} onChange={(e) => setEnvironment(e.target.value)} maxLength={60} list="run-environments" placeholder="e.g. staging" className="mt-0.5 block w-full rounded-md border border-line bg-raised px-2 py-1.5 text-sm text-ink placeholder:text-faint" />
            <datalist id="run-environments">{['staging', 'production', 'test', 'development', 'UAT'].map((v) => <option key={v} value={v} />)}</datalist>
          </label>
          <label className="block text-xs text-dim">
            Assignee <span className="text-faint">(optional: who owns this run)</span>
            <input value={assignee} onChange={(e) => setAssignee(e.target.value)} maxLength={120} placeholder="e.g. Dana" className="mt-0.5 block w-full rounded-md border border-line bg-raised px-2 py-1.5 text-sm text-ink placeholder:text-faint" />
          </label>
          <label className="block text-xs text-dim">
            Note <span className="text-faint">(optional)</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder="e.g. regression suite, known flaky login" className="mt-0.5 block w-full rounded-md border border-line bg-raised px-2 py-1.5 text-sm text-ink placeholder:text-faint" />
          </label>
        </div>
        <label className="flex items-start gap-2 text-sm text-dim">
          <input type="checkbox" checked={reset} onChange={(e) => setReset(e.target.checked)} className="mt-1" />
          <span>Then start the next run: set every endpoint{suite ? ` and the ${suite} cases` : ' and test case'} back to <span className="text-ink">not tested</span> and release who was testing it. Notes stay; the saved run keeps the results. Confirmed defects keep failing until they are verified fixed.</span>
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" tone="primary" disabled={save.isPending || !name.trim()}>{reset ? 'Save and start the next run' : 'Save run'}</Button>
          {save.isSuccess && <span className="text-xs text-good" role="status">Saved “{save.data.name}”{save.data.reset ? `, ${save.data.reset} endpoints and cases set back to not tested` : ''}.</span>}
        </div>
        <ErrorNote error={save.error} />
      </form>
    </Panel>
  );
}

function SignOff({ programId, t }: { programId: string; t: TestRun }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [decision, setDecision] = useState<'go' | 'no-go'>(t.gate?.verdict ?? 'go');
  const [by, setBy] = useState('');
  const [note, setNote] = useState('');
  const sign = useMutation({ mutationFn: () => testRunsApi.signoff(programId, t.id, { decision, ...(by.trim() && { by: by.trim() }), ...(note.trim() && { note: note.trim() }) }), onSuccess: () => { setOpen(false); void qc.invalidateQueries({ queryKey: ['program', programId, 'test-runs'] }); } });
  const against = decision === 'go' && t.gate?.verdict === 'no-go';
  if (!open) {
    return (
      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
        {t.signoff ? (
          <span className={t.signoff.decision === 'go' ? 'text-good' : 'text-bad'}>
            Signed off: <b>{t.signoff.decision === 'go' ? 'Go' : 'No-go'}</b>{t.signoff.by ? ` by ${t.signoff.by}` : ''}{t.signoff.at ? `, ${fmtTime(t.signoff.at)}` : ''}{t.signoff.note ? ` · ${t.signoff.note}` : ''}
          </span>
        ) : <span className="text-faint">Not signed off</span>}
        <button type="button" onClick={() => setOpen(true)} className="text-accent hover:underline">{t.signoff ? 'Change' : 'Sign off'}</button>
      </div>
    );
  }
  return (
    <form className="mt-2 space-y-2 rounded-md border border-line bg-raised/40 p-2" aria-label={`Sign off ${t.name}`} onSubmit={(e) => { e.preventDefault(); sign.mutate(); }}>
      <div className="flex flex-wrap gap-3 text-sm" role="radiogroup" aria-label="Decision">
        {(['go', 'no-go'] as const).map((d) => <label key={d} className="flex items-center gap-1.5"><input type="radio" name={`d-${t.id}`} checked={decision === d} onChange={() => setDecision(d)} />{d === 'go' ? 'Go: ship it' : 'No-go: do not ship'}</label>)}
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="block text-xs text-dim">Signed off by<input value={by} onChange={(e) => setBy(e.target.value)} maxLength={120} placeholder="your team name when empty" className="mt-0.5 block w-full rounded border border-line bg-raised px-2 py-1 text-sm text-ink" /></label>
        <label className="block text-xs text-dim">{against ? 'Exceptions accepted (required: the gate is not met)' : 'Note (optional)'}<input value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} required={against} minLength={against ? 10 : undefined} className="mt-0.5 block w-full rounded border border-line bg-raised px-2 py-1 text-sm text-ink" /></label>
      </div>
      <div className="flex gap-2"><Button type="submit" size="sm" tone="primary" disabled={sign.isPending}>Record the decision</Button><Button type="button" size="sm" tone="ghost" onClick={() => setOpen(false)}>Cancel</Button></div>
      <ErrorNote error={sign.error} />
    </form>
  );
}

function RunList({ programId, runs }: { programId: string; runs: TestRun[] }) {
  const qc = useQueryClient();
  const [arm, setArm] = useState<string | null>(null);
  const del = useMutation({ mutationFn: (id: string) => testRunsApi.remove(programId, id), onSuccess: () => { setArm(null); void qc.invalidateQueries({ queryKey: ['program', programId] }); } });
  return (
    <Panel title={`Saved runs (${runs.length})`}>
      <ul className="divide-y divide-line">
        {runs.map((t) => (
          <li key={t.id} className="py-2.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-medium text-ink">{t.name}</span>
                  {t.environment && <span className="rounded border border-info/40 bg-info/10 px-1.5 text-[11px] text-info">{t.environment}</span>}
                  <span className="text-xs text-faint">{fmtTime(t.at)}{t.assignee ? ` · owner ${t.assignee}` : ''}{t.author ? ` · saved by ${t.author}` : ''}{t.suite ? ` · suite ${t.suite}` : ''}</span>
                  {t.gate && <Verdict v={t.gate.verdict} />}
                </div>
                {t.note && <div className="text-xs text-dim">{t.note}</div>}
              </div>
              <a href={testRunsApi.junitUrl(programId, t.id)} download className="inline-flex items-center gap-1 text-xs text-accent hover:underline"><Download className="h-3.5 w-3.5" aria-hidden /> JUnit</a>
              {arm === t.id ? (
                <span className="flex items-center gap-2 text-xs">
                  <button type="button" onClick={() => del.mutate(t.id)} disabled={del.isPending} className="text-bad hover:underline">Delete “{t.name}”</button>
                  <button type="button" onClick={() => setArm(null)} className="text-dim hover:text-ink">Keep</button>
                </span>
              ) : (
                <button type="button" onClick={() => setArm(t.id)} aria-label={`Delete run ${t.name}`} className="inline-grid h-7 w-7 place-items-center rounded-md text-faint hover:bg-bad/10 hover:text-bad"><Trash2 className="h-3.5 w-3.5" /></button>
              )}
            </div>
            <div className="mt-1 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div><div className="text-[11px] text-faint">Endpoints ({t.total})</div><Bar counts={t.counts} className="max-w-md" /><Counts counts={t.counts} /></div>
              {(t.caseTotal ?? 0) > 0 && <div><div className="text-[11px] text-faint">Test cases ({t.caseTotal})</div><Bar counts={t.caseCounts ?? empty()} className="max-w-md" /><Counts counts={t.caseCounts ?? empty()} /></div>}
            </div>
            {t.gate && t.gate.verdict === 'no-go' && <details className="mt-1 text-xs"><summary className="cursor-pointer text-dim">Why the gate was not met</summary><div className="mt-1"><Checks g={t.gate} /></div></details>}
            <SignOff programId={programId} t={t} />
          </li>
        ))}
      </ul>
      <ErrorNote error={del.error} />
    </Panel>
  );
}

/** The comparison as Markdown, for release notes or a ticket. */
function diffMarkdown(d: RunDiff): string {
  const part = (title: string, counts: Record<RunChange, number>, rows: RunDiffRow[]) => {
    const lines = [`### ${title}`, '', CHANGES.filter((c) => c !== 'unchanged' && counts[c]).map((c) => `${CHANGE[c].label}: ${counts[c]}`).join(' · ') || 'No changes.', ''];
    for (const c of CHANGES.filter((x) => x !== 'unchanged' && counts[x])) {
      lines.push(`**${CHANGE[c].label}** (${CHANGE[c].hint})`, '');
      for (const r of rows.filter((x) => x.change === c)) {
        const extra = [...r.newDefects.map((x) => `new: ${x}`), ...r.goneDefects.map((x) => `gone: ${x}`)].join('; ');
        lines.push(`- \`${r.endpoint}\`${r.host ? ` (${r.host})` : ''}: ${word(r.before)} → ${word(r.after)}${extra ? ` (${extra})` : ''}`);
      }
      lines.push('');
    }
    return lines;
  };
  const slower = d.slower?.length ? ['### Slower than before', '', ...d.slower.map((r) => `- \`${r.endpoint}\`${r.host ? ` (${r.host})` : ''}: ${r.before} ms → ${r.after} ms`), ''] : [];
  return [`## ${d.a.name} → ${d.b.name}`, '', ...(d.cases ? part('Test cases', d.cases.counts, d.cases.rows) : []), ...part('Endpoints', d.counts, d.rows), ...slower].join('\n');
}

function DiffTable({ rows, counts, a, b, link }: { rows: RunDiffRow[]; counts: Record<RunChange, number>; a: string; b: string; link: (r: RunDiffRow) => string | null }) {
  const [only, setOnly] = useState<RunChange | null>(null);
  const [text, setText] = useState('');
  const needle = text.trim().toLowerCase();
  const shown = rows.filter((r) => (only ? r.change === only : r.change !== 'unchanged') && (!needle || `${r.key} ${r.endpoint} ${r.newDefects.join(' ')} ${r.goneDefects.join(' ')}`.toLowerCase().includes(needle)));
  return (
    <>
      <div className="mt-3 flex flex-wrap gap-1.5 text-xs" role="group" aria-label="Filter by change">
        {CHANGES.map((c) => (
          <button key={c} type="button" title={CHANGE[c].hint} aria-pressed={only === c} disabled={!counts[c]} onClick={() => setOnly(only === c ? null : c)} className={cn('rounded-full border px-2.5 py-0.5 disabled:opacity-40', CHANGE[c].className, only === c && 'ring-2 ring-accent')}>
            {CHANGE[c].label} <span className="font-mono">{counts[c]}</span>
          </button>
        ))}
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Filter" aria-label="Filter the comparison" className="ml-auto w-40 rounded-md border border-line bg-raised px-2 py-1 text-ink" />
      </div>
      {counts.regression > 0 && !only && <p className="mt-2 text-sm text-bad">{counts.regression} passed in {a} and fail{counts.regression === 1 ? 's' : ''} in {b}.</p>}
      <div className="mt-2 max-h-[32rem] overflow-auto">
        <table className="w-full text-sm" aria-label="Changes between the runs">
          <thead className="sticky top-0 bg-panel text-left text-xs text-dim"><tr><th className="pb-1 pr-2 font-normal">What</th><th className="pb-1 pr-2 font-normal">{a}</th><th className="pb-1 pr-2 font-normal">{b}</th><th className="pb-1 pr-2 font-normal">Change</th><th className="pb-1 font-normal">Defects</th></tr></thead>
          <tbody>
            {shown.map((r) => {
              const to = link(r);
              return (
                <tr key={r.key} className="border-t border-line align-top">
                  <td className="py-1 pr-2 font-mono text-xs">
                    {to ? <Link to={to} className="text-ink hover:text-accent">{r.endpoint}</Link> : <span className="text-ink">{r.endpoint}</span>}
                    <div className="font-sans text-[11px] text-faint">{r.host}</div>
                  </td>
                  <td className={cn('pr-2 text-xs', tone(r.before))}>{word(r.before)}</td>
                  <td className={cn('pr-2 text-xs', tone(r.after))}>{word(r.after)}</td>
                  <td className="pr-2"><span className={cn('whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px]', CHANGE[r.change].className)}>{CHANGE[r.change].label}</span></td>
                  <td className="text-xs">
                    {r.newDefects.map((x) => <div key={`n${x}`} className="text-bad">+ {x}</div>)}
                    {r.goneDefects.map((x) => <div key={`g${x}`} className="text-good">− {x}</div>)}
                  </td>
                </tr>
              );
            })}
            {shown.length === 0 && <tr><td colSpan={5} className="py-2 text-sm text-dim">{only || needle ? 'Nothing matches.' : 'Nothing changed result between these two.'}</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Compare({ programId, runs }: { programId: string; runs: TestRun[] }) {
  const [params, setParams] = useSearchParams();
  // Default: the run before the latest against the latest; with one run, that run against now.
  const a = params.get('a') ?? (runs[1]?.id ?? runs[0]!.id);
  const b = params.get('b') ?? (runs.length > 1 ? runs[0]!.id : 'now');
  const set = (k: 'a' | 'b', v: string) => setParams((p) => { const n = new URLSearchParams(p); n.set('a', a); n.set('b', b); n.set(k, v); return n; }, { replace: true });
  const q = useQuery({ queryKey: ['program', programId, 'test-runs', 'compare', a, b], queryFn: () => testRunsApi.compare(programId, a, b) });
  const [view, setView] = useState<'cases' | 'endpoints'>('cases');
  const [copied, setCopied] = useState(false);
  const d = q.data;
  const showCases = Boolean(d?.cases) && view === 'cases';
  const pick = (k: 'a' | 'b', label: string, value: string) => (
    <label className="text-xs text-dim">
      {label}
      <select value={value} onChange={(e) => set(k, e.target.value)} className="mt-0.5 block w-full max-w-full rounded-md border border-line bg-raised px-2 py-1.5 text-sm text-ink sm:w-64">
        {runs.map((t) => <option key={t.id} value={t.id}>{t.name}{t.environment ? ` (${t.environment})` : ''} · {t.at.slice(0, 10)}</option>)}
        <option value="now">Now (current results)</option>
      </select>
    </label>
  );
  const copy = async () => {
    if (!d) return;
    await navigator.clipboard.writeText(diffMarkdown(d)).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <Panel title="Compare two runs" action={d && <Button size="sm" onClick={() => void copy()}><Copy className="h-3.5 w-3.5" aria-hidden /> {copied ? 'Copied' : 'Copy as Markdown'}</Button>}>
      <div className="flex flex-wrap items-end gap-3">
        {pick('a', 'From', a)}
        <span className="pb-2 text-faint" aria-hidden>→</span>
        {pick('b', 'To', b)}
        {d?.cases && (
          <div className="ml-auto flex gap-1 text-xs" role="group" aria-label="Compare">
            {(['cases', 'endpoints'] as const).map((v) => <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={cn('rounded-md border px-2.5 py-1', view === v ? 'border-accent bg-accent/10 text-ink' : 'border-line text-dim')}>{v === 'cases' ? 'Test cases' : 'Endpoints'}</button>)}
          </div>
        )}
      </div>
      <ErrorNote error={q.error} />
      {q.isLoading && <Skeleton className="mt-3" />}
      {d && (showCases && d.cases
        ? <DiffTable key={`c${a}${b}`} rows={d.cases.rows} counts={d.cases.counts} a={d.a.name} b={d.b.name} link={() => `/p/${programId}/test-cases`} />
        : <DiffTable key={`e${a}${b}`} rows={d.rows} counts={d.counts} a={d.a.name} b={d.b.name} link={(r) => (r.endpointId ? `/p/${programId}/endpoints/${r.endpointId}` : null)} />)}
      {d && d.a.environment && d.b.environment && d.a.environment !== d.b.environment && (
        <p className="mt-3 text-xs text-warn">These runs were in different environments ({d.a.environment} and {d.b.environment}): differences may come from the environment, not the build.</p>
      )}
      {d?.slower && d.slower.length > 0 && (
        <div className="mt-4" aria-label="Slower than before">
          <h3 className="text-sm font-medium text-ink">Slower than before ({d.slower.length})</h3>
          <p className="text-xs text-faint">Median response time of each run's traffic, at least 1.5 times and 200 ms slower in {d.b.name}.</p>
          <ul className="mt-1 divide-y divide-line text-sm">
            {d.slower.map((r) => (
              <li key={r.key} className="flex flex-wrap items-baseline gap-2 py-1.5">
                {r.endpointId ? <Link to={`/p/${programId}/endpoints/${r.endpointId}`} className="font-mono text-xs hover:text-accent">{r.endpoint}</Link> : <span className="font-mono text-xs">{r.endpoint}</span>}
                <span className="text-xs text-faint">{r.host}</span>
                <span className="ml-auto font-mono text-xs tabular-nums"><span className="text-dim">{r.before} ms</span> → <span className="text-warn">{r.after} ms</span> <span className="text-faint">(×{(r.after / Math.max(1, r.before)).toFixed(1)})</span></span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  );
}

export function TestRunsPage() {
  const { programId = '' } = useParams();
  const runs = useQuery({ queryKey: ['program', programId, 'test-runs'], queryFn: () => testRunsApi.list(programId) });
  const report = useQuery({ queryKey: ['program', programId, 'report'], queryFn: () => api.report(programId) });
  const cases = useQuery({ queryKey: ['program', programId, 'test-cases'], queryFn: () => testCasesApi.list(programId) });
  const tags = useMemo(() => [...new Set((cases.data ?? []).flatMap((c) => c.tags))].sort(), [cases.data]);
  const [suite, setSuite] = useState('');
  useEffect(() => { if (suite && !tags.includes(suite)) setSuite(''); }, [suite, tags]);
  const now = useMemo(() => {
    if (!report.data) return null;
    const c = empty();
    for (const t of report.data.testResults) c[t.result] += 1;
    for (const t of (cases.data ?? []).filter((x) => !suite || x.tags.includes(suite))) c[t.result] += 1;
    return c;
  }, [report.data, cases.data, suite]);
  return (
    <div className="space-y-5">
      <PageHeader title="Test runs" help="test-runs" subtitle="Save each build's results under its name, check them against your release rules and sign off; then compare any two runs for regressions, fixes and what was not run." />
      <SaveRun programId={programId} now={now} tags={tags} suite={suite} setSuite={setSuite} />
      <Readiness programId={programId} suite={suite} />
      <ErrorNote error={runs.error} />
      {runs.isLoading && <Skeleton />}
      {runs.data && runs.data.length === 0 && (
        <Empty title="No runs saved yet">Mark your test cases and endpoints as you test (on the Test cases page, an endpoint, or Endpoint queue), then save the results above under the build you tested. Save again for the next build to compare the two.</Empty>
      )}
      {runs.data && runs.data.length > 0 && (
        <>
          <Compare programId={programId} runs={runs.data} />
          <RunList programId={programId} runs={runs.data} />
        </>
      )}
    </div>
  );
}

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Plus, Sparkles, Trash2, Upload, UserRound } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { SuggestCases } from '../components/suggest-cases';
import { Button, cn, Empty, ErrorNote, Method, PageHeader, Panel, Skeleton } from '../components/ui';
import { api, type CaseResult, type TestCase, type TestCaseInput, testCasesApi } from '../lib/api';
import { fmtTime } from '../lib/format';
import { RESULT, STATE } from '../lib/results';

/*
 * Test cases: what to do on an endpoint and what should happen, tagged by
 * suite, with the latest result. Fail one with what happened instead, then
 * log its defect in one step. Import from TestRail, Xray or Zephyr CSV.
 */

const CASE_RESULTS: CaseResult[] = ['passed', 'failed', 'blocked', 'skipped', 'not-run'];
const SET_LABEL: Record<CaseResult, string> = { passed: 'Pass', failed: 'Fail', blocked: 'Blocked', skipped: 'Skip', 'not-run': 'Reset' };
const epLabel = (e: { method: string; host: string; pathTemplate: string }) => `${e.method} ${e.host}${e.pathTemplate}`;
const NAME = /^[\w .@-]{0,40}$/;
/** Who to filter by: everyone, the cases assigned to you, the ones nobody has, or one person. */
type Who = { kind: 'all' } | { kind: 'mine' } | { kind: 'none' } | { kind: 'name'; name: string };

/** The names to pick from: everyone already assigned or who ran a case, and you. */
export function teamNames(cases: TestCase[], me: string | null): string[] {
  const out = new Set<string>();
  if (me) out.add(me);
  for (const c of cases) {
    if (c.assignee) out.add(c.assignee);
    if (c.testedBy && !/ import/.test(c.testedBy) && NAME.test(c.testedBy)) out.add(c.testedBy);
  }
  return [...out].sort((a, b) => a.localeCompare(b));
}

function CaseForm({ programId, initial, names, onDone }: { programId: string; initial?: TestCase; names: string[]; onDone: () => void }) {
  const qc = useQueryClient();
  const eps = useQuery({ queryKey: ['program', programId, 'endpoints'], queryFn: () => api.endpoints(programId) });
  const [v, setV] = useState({
    title: initial?.title ?? '',
    endpoint: initial?.endpoint ? epLabel(initial.endpoint) : '',
    preconditions: initial?.preconditions ?? '',
    steps: initial?.steps.join('\n') ?? '',
    expected: initial?.expected ?? '',
    tags: initial?.tags.join(', ') ?? '',
    assignee: initial?.assignee ?? '',
  });
  const badName = !NAME.test(v.assignee.trim());
  const byLabel = useMemo(() => new Map((eps.data ?? []).map((e) => [epLabel(e), e.id])), [eps.data]);
  const endpointId = v.endpoint.trim() ? byLabel.get(v.endpoint.trim()) : null;
  const save = useMutation({
    mutationFn: () => {
      const body: TestCaseInput = { title: v.title.trim(), preconditions: v.preconditions.trim() || null, steps: v.steps.split('\n').map((x) => x.trim()).filter(Boolean), expected: v.expected.trim() || null, tags: v.tags.split(',').map((x) => x.trim()).filter(Boolean), endpointId: endpointId ?? null, ...((!initial || (initial.assignee ?? '') !== v.assignee.trim()) && { assignee: v.assignee.trim() || null }) };
      return initial ? testCasesApi.update(programId, initial.id, body) : testCasesApi.create(programId, body);
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['program', programId, 'test-cases'] }); onDone(); },
  });
  const input = 'mt-0.5 block w-full rounded-md border border-line bg-raised px-2 py-1.5 text-sm text-ink placeholder:text-faint';
  return (
    <form aria-label={initial ? `Edit ${initial.ref}` : 'New test case'} className="space-y-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
        <label className="block text-xs text-dim">Title<input value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} required maxLength={300} placeholder="e.g. A member cannot read another workspace's tasks" className={input} /></label>
        <label className="block text-xs text-dim">
          Endpoint <span className="text-faint">(type to search)</span>
          <input value={v.endpoint} onChange={(e) => setV({ ...v, endpoint: e.target.value })} list={`eps-${initial?.id ?? 'new'}`} placeholder="GET host/api/…" className={cn(input, 'font-mono text-xs')} />
          <datalist id={`eps-${initial?.id ?? 'new'}`}>{(eps.data ?? []).map((e) => <option key={e.id} value={epLabel(e)} />)}</datalist>
          {v.endpoint.trim() && !endpointId && <span className="text-[11px] text-warn">Not an endpoint of this program: pick one from the list, or leave it empty.</span>}
        </label>
        <label className="block text-xs text-dim">Preconditions<textarea value={v.preconditions} onChange={(e) => setV({ ...v, preconditions: e.target.value })} rows={2} placeholder="e.g. Bob is a member of ws-101 only" className={input} /></label>
        <label className="block text-xs text-dim">Steps <span className="text-faint">(one per line)</span><textarea value={v.steps} onChange={(e) => setV({ ...v, steps: e.target.value })} rows={3} placeholder={'Sign in as bob\nOpen a task of ws-102'} className={input} /></label>
        <label className="block text-xs text-dim">Expected result<textarea value={v.expected} onChange={(e) => setV({ ...v, expected: e.target.value })} rows={2} placeholder="e.g. 403 and no task data" className={input} /></label>
        <label className="block text-xs text-dim">Suites <span className="text-faint">(comma separated)</span><input value={v.tags} onChange={(e) => setV({ ...v, tags: e.target.value })} placeholder="smoke, regression" className={input} /></label>
        <label className="block text-xs text-dim">
          Assigned to <span className="text-faint">(a team name; empty for anyone)</span>
          <input value={v.assignee} onChange={(e) => setV({ ...v, assignee: e.target.value })} list={`names-${initial?.id ?? 'new'}`} maxLength={40} placeholder="e.g. ana" className={input} />
          <datalist id={`names-${initial?.id ?? 'new'}`}>{names.map((n) => <option key={n} value={n} />)}</datalist>
          {badName && <span className="text-[11px] text-warn">Letters, digits, spaces, . _ - @ only.</span>}
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" tone="primary" disabled={save.isPending || !v.title.trim() || badName || Boolean(v.endpoint.trim() && !endpointId)}>{initial ? 'Save changes' : 'Add test case'}</Button>
        <Button type="button" tone="ghost" onClick={onDone}>Cancel</Button>
      </div>
      <ErrorNote error={save.error} />
    </form>
  );
}

function CaseRow({ c, programId, names, me }: { c: TestCase; programId: string; names: string[]; me: string | null }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [failing, setFailing] = useState(false);
  const [actual, setActual] = useState(c.actual ?? '');
  const [severity, setSeverity] = useState('medium');
  const [arm, setArm] = useState(false);
  const done = () => void qc.invalidateQueries({ queryKey: ['program', programId] });
  const set = useMutation({ mutationFn: (body: { result: CaseResult; actual?: string }) => testCasesApi.result(programId, c.id, body), onSuccess: () => { setFailing(false); done(); } });
  const log = useMutation({ mutationFn: () => testCasesApi.defect(programId, c.id, severity), onSuccess: done });
  const del = useMutation({ mutationFn: () => testCasesApi.remove(programId, c.id), onSuccess: done });
  const pick = (r: CaseResult) => (r === 'failed' ? setFailing(true) : set.mutate({ result: r }));
  return (
    <li className="py-2.5" aria-label={`${c.ref} ${c.title}`}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-mono text-xs text-faint">{c.ref}</span>
        {c.endpoint && <Link to={`/p/${programId}/card/${c.id}`} className="rounded border border-line px-1.5 text-[11px] text-accent hover:border-accent" aria-label={`Open the test card of ${c.ref}`}>card</Link>}
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="min-w-0 text-left font-medium text-ink hover:text-accent">{c.title}</button>
        {c.tags.map((t) => <span key={t} className="rounded bg-raised px-1.5 py-0.5 text-[10px] text-dim">{t}</span>)}
        {c.assignee && <span className={cn('inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px]', c.assignee === me ? 'border-accent/50 text-accent' : 'border-line text-dim')} title={`Assigned to ${c.assignee}${c.assignedAt ? ` on ${fmtTime(c.assignedAt)}` : ''}`}><UserRound className="h-3 w-3" aria-hidden />{c.assignee === me ? `${c.assignee} (you)` : c.assignee}</span>}
        <span className={cn('ml-auto text-xs font-medium', RESULT[c.result][1])}>{RESULT[c.result][0]}</span>
        {c.testedBy && <span className="text-[11px] text-faint">{c.testedBy}{c.testedAt ? ` · ${fmtTime(c.testedAt)}` : ''}</span>}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        {c.endpoint ? (
          <Link to={`/p/${programId}/endpoints/${c.endpoint.id}`} className="flex min-w-0 items-center gap-1.5 text-xs hover:text-accent"><Method m={c.endpoint.method} /><span className="truncate font-mono">{c.endpoint.host}{c.endpoint.pathTemplate}</span></Link>
        ) : <span className="text-xs text-faint">No endpoint</span>}
        <div className="ml-auto flex flex-wrap gap-1" role="group" aria-label={`Result of ${c.ref}`}>
          {CASE_RESULTS.map((r) => (
            <button key={r} type="button" aria-pressed={c.result === r} disabled={set.isPending} onClick={() => pick(r)} className={cn('rounded-md border px-2 py-0.5 text-xs', c.result === r ? 'border-accent bg-accent/10 text-ink' : 'border-line text-dim hover:text-ink')}>{SET_LABEL[r]}</button>
          ))}
        </div>
      </div>
      {failing && (
        <form className="mt-2 space-y-1.5 rounded-md border border-bad/30 bg-bad/5 p-2" aria-label={`Fail ${c.ref}`} onSubmit={(e) => { e.preventDefault(); set.mutate({ result: 'failed', actual }); }}>
          <label className="block text-xs text-dim">Actual result<textarea value={actual} onChange={(e) => setActual(e.target.value)} rows={2} placeholder={c.expected ? `Expected: ${c.expected}` : 'What happened instead'} className="mt-0.5 block w-full rounded border border-line bg-raised px-2 py-1 text-sm text-ink" /></label>
          <div className="flex gap-2"><Button type="submit" size="sm" tone="danger" disabled={set.isPending}>Mark failed</Button><Button type="button" size="sm" tone="ghost" onClick={() => setFailing(false)}>Cancel</Button></div>
        </form>
      )}
      {c.result === 'failed' && (
        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
          {c.actual && <span className="text-bad">Actual: {c.actual}</span>}
          {c.defect ? (
            <Link to={`/p/${programId}/findings?open=${c.defect.id}`} className="inline-flex items-center gap-1.5 hover:text-accent">Defect: <span className={cn('rounded border px-1.5', STATE[c.defect.state][1])}>{STATE[c.defect.state][0]}</span> {c.defect.title}</Link>
          ) : c.endpoint ? (
            <span className="ml-auto flex items-center gap-1.5">
              <select aria-label={`Severity for ${c.ref}`} value={severity} onChange={(e) => setSeverity(e.target.value)} className="rounded border border-line bg-raised px-1 py-0.5 text-xs text-ink">
                {['critical', 'high', 'medium', 'low', 'info'].map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <Button size="sm" onClick={() => log.mutate()} disabled={log.isPending}>Log defect</Button>
            </span>
          ) : <span className="text-faint">Link an endpoint to log a defect.</span>}
        </div>
      )}
      {open && !editing && (
        <div className="mt-2 grid grid-cols-1 gap-2 rounded-md border border-line bg-raised/40 p-2 text-sm md:grid-cols-3">
          <div><div className="text-xs font-medium text-dim">Preconditions</div><p className="whitespace-pre-wrap text-ink">{c.preconditions || '—'}</p></div>
          <div><div className="text-xs font-medium text-dim">Steps</div>{c.steps.length ? <ol className="ml-4 list-decimal text-ink">{c.steps.map((s, i) => <li key={i}>{s}</li>)}</ol> : <p className="text-faint">—</p>}</div>
          <div><div className="text-xs font-medium text-dim">Expected result</div><p className="whitespace-pre-wrap text-ink">{c.expected || '—'}</p></div>
          <div className="flex flex-wrap items-center gap-2 md:col-span-3">
            {c.externalId && <span className="text-[11px] text-faint">Imported as {c.externalId}</span>}
            <Button size="sm" onClick={() => setEditing(true)}>Edit</Button>
            {arm ? (
              <span className="flex items-center gap-2 text-xs"><button type="button" onClick={() => del.mutate()} className="text-bad hover:underline">Delete {c.ref}</button><button type="button" onClick={() => setArm(false)} className="text-dim">Keep</button></span>
            ) : <button type="button" aria-label={`Delete ${c.ref}`} onClick={() => setArm(true)} className="inline-grid h-7 w-7 place-items-center rounded-md text-faint hover:bg-bad/10 hover:text-bad"><Trash2 className="h-3.5 w-3.5" /></button>}
          </div>
        </div>
      )}
      {editing && <div className="mt-2"><CaseForm programId={programId} initial={c} names={names} onDone={() => setEditing(false)} /></div>}
      <ErrorNote error={set.error ?? log.error ?? del.error} />
    </li>
  );
}

export function TestCasesPage() {
  const { programId = '' } = useParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['program', programId, 'test-cases'], queryFn: () => testCasesApi.list(programId) });
  const [adding, setAdding] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [suite, setSuite] = useState<string | null>(null);
  const [only, setOnly] = useState<CaseResult | null>(null);
  const [text, setText] = useState('');
  const [who, setWho] = useState<Who>({ kind: 'all' });
  const [assignTo, setAssignTo] = useState('');
  const meQ = useQuery({ queryKey: ['program', programId, 'test-cases', 'me'], queryFn: () => testCasesApi.me(programId) });
  const me = meQ.data?.name ?? null;
  const file = useRef<HTMLInputElement>(null);
  const resultsFile = useRef<HTMLInputElement>(null);
  const res = useMutation({ mutationFn: async (f: File) => testCasesApi.results(programId, await f.text()), onSuccess: () => void qc.invalidateQueries({ queryKey: ['program', programId] }) });
  const imp = useMutation({ mutationFn: async (f: File) => testCasesApi.importCsv(programId, await f.text()), onSuccess: () => void qc.invalidateQueries({ queryKey: ['program', programId, 'test-cases'] }) });
  const all = q.data ?? [];
  const names = useMemo(() => teamNames(all, me), [all, me]);
  const tags = [...new Set(all.flatMap((c) => c.tags))].sort();
  const inSuite = all.filter((c) => !suite || c.tags.includes(suite));
  const needle = text.trim().toLowerCase();
  const forWho = (c: TestCase) => who.kind === 'all' || (who.kind === 'mine' ? Boolean(me) && c.assignee === me : who.kind === 'none' ? !c.assignee : c.assignee === who.name);
  const shown = inSuite.filter((c) => forWho(c) && (!only || c.result === only) && (!needle || `${c.ref} ${c.title} ${c.endpoint ? epLabel(c.endpoint) : ''} ${c.externalId ?? ''}`.toLowerCase().includes(needle)));
  const n = (r: CaseResult) => inSuite.filter((c) => c.result === r).length;
  const total = inSuite.length || 1;
  const mine = me ? inSuite.filter((c) => c.assignee === me) : [];
  const assignees = [...new Set(inSuite.map((c) => c.assignee).filter((x): x is string => Boolean(x)))].sort((a, b) => a.localeCompare(b));
  const assign = useMutation({ mutationFn: (name: string | null) => testCasesApi.assign(programId, shown.map((c) => c.id), name), onSuccess: () => { setAssignTo(''); void qc.invalidateQueries({ queryKey: ['program', programId, 'test-cases'] }); } });
  const chip = (on: boolean) => cn('rounded-full border px-2.5 py-0.5', on ? 'border-accent bg-accent/10 text-ink' : 'border-line text-dim');
  return (
    <div className="space-y-5">
      <PageHeader
        title="Test cases"
        help="test-cases"
        subtitle="What to do on each endpoint and what should happen, grouped into suites. Mark each one as you go; a failed case logs its defect in one step."
        action={
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => file.current?.click()} disabled={imp.isPending}><Upload className="h-4 w-4" aria-hidden /> Import CSV</Button>
            <Button onClick={() => resultsFile.current?.click()} disabled={res.isPending} title="Results of an automated run: JUnit XML (pytest, Playwright, Cypress, REST Assured, Jest, Schemathesis, Dredd) or Newman JSON"><Upload className="h-4 w-4" aria-hidden /> Import results</Button>
            <input ref={resultsFile} type="file" accept=".xml,.json,application/xml,application/json,text/xml" className="hidden" aria-label="Test results file (JUnit XML or Newman JSON)" onChange={(e) => { const f = e.target.files?.[0]; if (f) res.mutate(f); e.target.value = ''; }} />
            <input ref={file} type="file" accept=".csv,text/csv" className="hidden" aria-label="Test case CSV file" onChange={(e) => { const f = e.target.files?.[0]; if (f) imp.mutate(f); e.target.value = ''; }} />
            <a href={testCasesApi.exportUrl(programId)} download className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm text-dim hover:border-line-hot hover:text-ink"><Download className="h-4 w-4" aria-hidden /> Export CSV</a>
            <Button onClick={() => setSuggesting(true)} title="Cases worth having for each endpoint, from your traffic and API documentation: you pick the ones to keep"><Sparkles className="h-4 w-4" aria-hidden /> Suggest test cases</Button>
            <Button tone="primary" onClick={() => setAdding(true)}><Plus className="h-4 w-4" aria-hidden /> New test case</Button>
          </div>
        }
      />
      {imp.data && <p role="status" className="rounded-lg border border-good/40 bg-good/5 px-3 py-2 text-sm text-ink">Imported {imp.data.added} test case{imp.data.added === 1 ? '' : 's'}{imp.data.kept ? `, ${imp.data.kept} already here` : ''}{imp.data.unmatched ? `, ${imp.data.unmatched} with an endpoint not found in this program (left without one)` : ''}. Columns read: {Object.entries(imp.data.columns).map(([k, v]) => `${v} → ${k}`).join(', ')}.</p>}
      <ErrorNote error={imp.error} />
      {res.data && <p role="status" className="rounded-lg border border-good/40 bg-good/5 px-3 py-2 text-sm text-ink">Read {res.data.total} {res.data.format === 'junit' ? 'JUnit' : 'Newman'} results: {res.data.passed} passed, {res.data.failed} failed, {res.data.skipped} skipped. {res.data.updated} existing case{res.data.updated === 1 ? '' : 's'} updated, {res.data.created} added (tagged “automated” and with their suite), {res.data.linked} linked to an endpoint.</p>}
      <ErrorNote error={res.error} />
      {suggesting && <SuggestCases programId={programId} onDone={() => setSuggesting(false)} />}
      {adding && <Panel title="New test case"><CaseForm programId={programId} names={names} onDone={() => setAdding(false)} /></Panel>}
      <ErrorNote error={q.error} />
      {q.isLoading && <Skeleton />}
      {q.data && all.length === 0 && !adding && !suggesting && (
        <Empty title="No test cases yet" action={<Button tone="primary" onClick={() => setSuggesting(true)}><Sparkles className="h-4 w-4" aria-hidden /> Suggest test cases from your traffic</Button>}>
          ScopeLace can propose them for every endpoint (it works, another user&apos;s record is refused, invalid input is refused…) for you to pick from. Or add one by hand, or import a CSV from TestRail, Xray, Zephyr or a spreadsheet.
        </Empty>
      )}
      {all.length > 0 && (
        <Panel title={suite ? `Suite: ${suite} (${inSuite.length})` : `All test cases (${all.length})`}>
          <div className="flex h-2.5 overflow-hidden rounded-full bg-raised" aria-hidden>
            {CASE_RESULTS.map((k) => n(k) > 0 && <span key={k} style={{ width: `${(n(k) / total) * 100}%`, background: RESULT[k][2] }} />)}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Suite">
              <button type="button" aria-pressed={!suite} onClick={() => setSuite(null)} className={cn('rounded-full border px-2.5 py-0.5', !suite ? 'border-accent bg-accent/10 text-ink' : 'border-line text-dim')}>All suites</button>
              {tags.map((t) => <button key={t} type="button" aria-pressed={suite === t} onClick={() => setSuite(suite === t ? null : t)} className={cn('rounded-full border px-2.5 py-0.5', suite === t ? 'border-accent bg-accent/10 text-ink' : 'border-line text-dim')}>{t}</button>)}
            </div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by result">
              {CASE_RESULTS.map((k) => <button key={k} type="button" aria-pressed={only === k} onClick={() => setOnly(only === k ? null : k)} className={cn('rounded-full border px-2.5 py-0.5', only === k ? 'border-accent bg-accent/10 text-ink' : 'border-line text-dim')}><span className={RESULT[k][1]}>{RESULT[k][0]}</span> <span className="font-mono">{n(k)}</span></button>)}
            </div>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Filter" aria-label="Filter test cases" className="ml-auto w-44 rounded-md border border-line bg-raised px-2 py-1 text-ink" />
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
            {me && <span className="text-faint" title="The name your results and assignments carry: your team name (Settings → Team and class work), else your sign-in name">You: <span className="text-dim">{me}</span></span>}
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Assigned to">
              <button type="button" aria-pressed={who.kind === 'all'} onClick={() => setWho({ kind: 'all' })} className={chip(who.kind === 'all')}>Everyone</button>
              <button type="button" aria-pressed={who.kind === 'mine'} disabled={!me} title={me ? `Assigned to ${me}` : 'Set your name in Settings → Team and class work first'} onClick={() => setWho({ kind: 'mine' })} className={chip(who.kind === 'mine')}>Mine <span className="font-mono">{mine.length}</span></button>
              <button type="button" aria-pressed={who.kind === 'none'} onClick={() => setWho({ kind: 'none' })} className={chip(who.kind === 'none')}>Unassigned <span className="font-mono">{inSuite.filter((c) => !c.assignee).length}</span></button>
              {assignees.filter((a) => a !== me).map((a) => <button key={a} type="button" aria-pressed={who.kind === 'name' && who.name === a} onClick={() => setWho({ kind: 'name', name: a })} className={chip(who.kind === 'name' && who.name === a)}>{a} <span className="font-mono">{inSuite.filter((c) => c.assignee === a).length}</span></button>)}
            </div>
            <form className="ml-auto flex items-center gap-1.5" aria-label="Assign the cases shown" onSubmit={(e) => { e.preventDefault(); if (assignTo.trim() && NAME.test(assignTo.trim())) assign.mutate(assignTo.trim()); }}>
              <input value={assignTo} onChange={(e) => setAssignTo(e.target.value)} list="assign-names" maxLength={40} placeholder="Team name" aria-label="Assign to" className="w-32 rounded-md border border-line bg-raised px-2 py-1 text-ink" />
              <datalist id="assign-names">{names.map((n) => <option key={n} value={n} />)}</datalist>
              <Button type="submit" size="sm" disabled={assign.isPending || !shown.length || !assignTo.trim() || !NAME.test(assignTo.trim())}>Assign the {shown.length} shown</Button>
              <Button type="button" size="sm" tone="ghost" disabled={assign.isPending || !shown.some((c) => c.assignee)} onClick={() => assign.mutate(null)}>Unassign</Button>
            </form>
          </div>
          {assign.data && <p role="status" className="mt-1.5 text-xs text-dim">{assign.data.updated} test case{assign.data.updated === 1 ? '' : 's'} {assign.data.assignee ? `assigned to ${assign.data.assignee}` : 'left to anyone'}. Share the program (Settings → Team and class work) so they see it under Mine.</p>}
          <ErrorNote error={assign.error} />
          <ul className="mt-2 divide-y divide-line">
            {shown.map((c) => <CaseRow key={c.id} c={c} programId={programId} names={names} me={me} />)}
            {shown.length === 0 && <li className="py-3 text-sm text-dim">Nothing matches.</li>}
          </ul>
        </Panel>
      )}
    </div>
  );
}

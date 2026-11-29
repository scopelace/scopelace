import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Button, cn, Empty, ErrorNote, PageHeader, Panel, Skeleton } from '../components/ui';
import { defectsApi, type DefectState, type QueueRow, type RetestVerdict, testRunsApi } from '../lib/api';
import { fmtTime } from '../lib/format';
import { STATE } from '../lib/results';

/*
 * The retest queue: defects marked fixed wait here for you. Open the proof
 * request, send it again from your proxy as the same user (ScopeLace never
 * sends anything), import, and the comparison shows whether the answer
 * changed; then verify the fix or reopen it with what happens now.
 */

const AUTO: Record<RetestVerdict, [string, string]> = {
  fixed: ['Retest looks fixed', 'text-good'],
  open: ['Retest still shows it', 'text-bad'],
  changed: ['Retest answer changed: check by hand', 'text-warn'],
  'not-retested': ['Not sent again yet', 'text-dim'],
  'no-proof': ['No captured proof to compare', 'text-faint'],
};
const GROUPS: { state: DefectState; title: string; hint: string }[] = [
  { state: 'fixed', title: 'Waiting for retest', hint: 'Marked fixed: send the request again and verify or reopen.' },
  { state: 'reopened', title: 'Reopened', hint: 'Failed a retest: mark fixed again when the next build has the fix.' },
  { state: 'open', title: 'Open', hint: 'Confirmed, not fixed yet: mark fixed when a build has the fix.' },
  { state: 'verified', title: 'Verified fixed', hint: 'Passed a retest.' },
];

function Item({ r, programId, build }: { r: QueueRow; programId: string; build: string }) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<'fixed' | 'verify' | 'reopen' | null>(null);
  const [b, setB] = useState(build);
  const [actual, setActual] = useState('');
  const [note, setNote] = useState('');
  const act = useMutation({
    mutationFn: () => defectsApi.act(programId, r.id, { action: mode!, ...(b.trim() && { build: b.trim() }), ...(mode === 'reopen' && actual.trim() && { actual: actual.trim() }), ...(note.trim() && { note: note.trim() }) }),
    onSuccess: () => { setMode(null); void qc.invalidateQueries({ queryKey: ['program', programId] }); },
  });
  const verbs: Record<'fixed' | 'verify' | 'reopen', string> = { fixed: 'Mark fixed', verify: 'Verify fixed', reopen: 'Reopen' };
  const allowed: ('fixed' | 'verify' | 'reopen')[] = r.state === 'fixed' ? ['verify', 'reopen'] : r.state === 'verified' ? ['reopen'] : ['fixed', 'verify'];
  return (
    <li className="py-3" aria-label={r.title}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn('rounded border px-1.5 text-[11px]', STATE[r.state][1])}>{STATE[r.state][0]}</span>
        <Link to={`/p/${programId}/findings?open=${r.id}`} className="font-medium text-ink hover:text-accent">{r.title}</Link>
        {r.severity && <span className="text-xs uppercase text-dim">{r.severity}</span>}
        {r.reopenCount > 0 && <span className="text-xs text-bad">reopened {r.reopenCount}×</span>}
        <span className="ml-auto text-[11px] text-faint">
          {r.fixedIn && `fixed in ${r.fixedIn}`}{r.fixedAt && ` · ${fmtTime(r.fixedAt)}`}{r.verifiedIn && ` · verified on ${r.verifiedIn}`}
        </span>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <Link to={`/p/${programId}/endpoints/${r.endpoint.id}`} className="font-mono text-dim hover:text-accent">{r.endpoint.label}</Link>
        {r.cases.map((c) => <Link key={c.id} to={`/p/${programId}/test-cases`} className="text-dim hover:text-accent">TC-{c.number}</Link>)}
      </div>
      <div className="mt-2 grid grid-cols-1 gap-2 md:grid-cols-3">
        <div className="min-w-0"><div className="text-xs font-medium text-dim">Steps</div>{r.steps.length ? <ol className="ml-4 list-decimal text-sm text-ink">{r.steps.map((s, i) => <li key={i}>{s}</li>)}</ol> : <p className="text-sm text-faint">—</p>}</div>
        <div className="rounded-md border border-good/30 bg-good/5 px-2 py-1"><div className="text-xs font-medium text-good">Expected</div><p className="whitespace-pre-wrap text-sm text-ink">{r.expected || '—'}</p></div>
        <div className="rounded-md border border-bad/30 bg-bad/5 px-2 py-1"><div className="text-xs font-medium text-bad">Actual</div><p className="whitespace-pre-wrap text-sm text-ink">{r.actual || '—'}</p></div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
        {r.proofExchangeId && <Link to={`/p/${programId}/traffic?open=${r.proofExchangeId}`} className="rounded-md border border-line px-2 py-1 text-accent hover:border-accent">Open the proof request (send it from your proxy)</Link>}
        {r.retest && <span className={AUTO[r.retest.verdict][1]}>{AUTO[r.retest.verdict][0]}{r.retest.exchangeId && <> · <Link to={`/p/${programId}/traffic?open=${r.retest.exchangeId}`} className="text-accent hover:underline">the retest{r.retest.at ? `, ${fmtTime(r.retest.at)}` : ''}</Link></>}</span>}
        <span className="ml-auto flex gap-1.5">{allowed.map((a) => <Button key={a} size="sm" tone={a === 'reopen' ? 'danger' : a === 'verify' ? 'primary' : 'default'} onClick={() => setMode(mode === a ? null : a)} aria-pressed={mode === a}>{verbs[a]}</Button>)}</span>
      </div>
      {mode && (
        <form className="mt-2 grid grid-cols-1 gap-2 rounded-md border border-line bg-raised/40 p-2 md:grid-cols-3" aria-label={`${verbs[mode]}: ${r.title}`} onSubmit={(e) => { e.preventDefault(); act.mutate(); }}>
          <label className="block text-xs text-dim">{mode === 'fixed' ? 'Fixed in build' : 'Retested on build'}<input value={b} onChange={(e) => setB(e.target.value)} maxLength={120} placeholder="e.g. 2.5.1" className="mt-0.5 block w-full rounded border border-line bg-raised px-2 py-1 text-sm text-ink" /></label>
          {mode === 'reopen' && <label className="block text-xs text-dim">What happens now<textarea value={actual} onChange={(e) => setActual(e.target.value)} rows={2} placeholder="The new actual result" className="mt-0.5 block w-full rounded border border-line bg-raised px-2 py-1 text-sm text-ink" /></label>}
          <label className="block text-xs text-dim">Note <span className="text-faint">(optional)</span><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} className="mt-0.5 block w-full rounded border border-line bg-raised px-2 py-1 text-sm text-ink" /></label>
          <div className="flex items-end gap-2 md:col-span-3"><Button type="submit" tone={mode === 'reopen' ? 'danger' : 'primary'} disabled={act.isPending}>{verbs[mode]}</Button><Button type="button" tone="ghost" onClick={() => setMode(null)}>Cancel</Button></div>
          <div className="md:col-span-3"><ErrorNote error={act.error} /></div>
        </form>
      )}
    </li>
  );
}

export function RetestPage() {
  const { programId = '' } = useParams();
  const q = useQuery({ queryKey: ['program', programId, 'retest-queue'], queryFn: () => defectsApi.queue(programId) });
  const runs = useQuery({ queryKey: ['program', programId, 'test-runs'], queryFn: () => testRunsApi.list(programId) });
  const build = runs.data?.[0]?.name ?? '';
  const [showVerified, setShowVerified] = useState(false);
  const rows = q.data?.rows ?? [];
  return (
    <div className="space-y-5">
      <PageHeader
        title="Retest queue"
        help="retest"
        subtitle="Defects marked fixed wait here. Send the proof request again from your proxy as the same user, import it, then verify the fix or reopen it with what happens now."
        action={<Button disabled={q.isFetching} onClick={() => void q.refetch()}><RefreshCw className="h-4 w-4" aria-hidden /> Check again</Button>}
      />
      <ErrorNote error={q.error} />
      {q.isLoading && <Skeleton />}
      {q.data && rows.length === 0 && <Empty title="No confirmed defects yet">Confirm a finding, or fail a test case and log its defect; it shows here when it is marked fixed.</Empty>}
      {q.data && rows.length > 0 && (
        <p className="text-sm text-dim" role="status">
          <span className="text-warn">{q.data.counts.fixed} waiting for retest</span> · <span className="text-bad">{q.data.counts.reopened} reopened</span> · {q.data.counts.open} open · <span className="text-good">{q.data.counts.verified} verified</span>
        </p>
      )}
      {GROUPS.map((g) => {
        const list = rows.filter((r) => r.state === g.state);
        if (!list.length) return null;
        if (g.state === 'verified' && !showVerified) return <button key={g.state} type="button" onClick={() => setShowVerified(true)} className="text-sm text-accent hover:underline">Show {list.length} verified fixed</button>;
        return (
          <Panel key={g.state} title={`${g.title} (${list.length})`}>
            <p className="text-xs text-faint">{g.hint}</p>
            <ul className="divide-y divide-line">{list.map((r) => <Item key={r.id} r={r} programId={programId} build={build} />)}</ul>
          </Panel>
        );
      })}
    </div>
  );
}

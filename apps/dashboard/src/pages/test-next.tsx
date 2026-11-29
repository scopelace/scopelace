import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { SEVERITY_COLOR } from '../components/graph/insight';
import { ReasonChip, useQaMode } from '../components/reason-chip';
import { cn, Empty, ErrorNote, Method, PageHeader, Panel } from '../components/ui';
import { type EndpointInsight, insightApi, type ReviewStatus } from '../lib/api';

/*
 * What to test next: every endpoint scored by what usually leads to bugs
 * (object IDs, state changes, shared IDs, parameters, access-matrix hints,
 * open hypotheses) with the reasons spelled out. Marking one tested moves it
 * out of the queue; the score is a hint for ordering, nothing more.
 */

const ACTIONS: { id: ReviewStatus; label: string }[] = [
  { id: 'testing', label: 'Start' },
  { id: 'tested', label: 'Tested' },
  { id: 'skip', label: 'Skip' },
  { id: 'untested', label: 'Reset' },
];

function Row({ e, programId, max }: { e: EndpointInsight; programId: string; max: number }) {
  const qa = useQaMode();
  const qc = useQueryClient();
  const [note, setNote] = useState(e.reviewNote ?? '');
  const set = useMutation({
    mutationFn: (status: ReviewStatus) => insightApi.review(programId, e.id, { status, note }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['program', programId] }),
  });
  return (
    <li className={cn('py-3', e.review === 'testing' && 'rounded-md bg-warn/5 px-2')}>
      <div className="flex flex-wrap items-center gap-3">
        <div className="w-10 shrink-0 text-right font-mono text-lg text-warn" title="Test-next score">{e.score}</div>
        <div className="h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-raised" aria-hidden><div className="h-full bg-warn" style={{ width: `${max ? (e.score / max) * 100 : 0}%` }} /></div>
        <Link to={`/p/${programId}/endpoints/${e.id}`} className="flex min-w-0 flex-1 items-center gap-1.5 hover:text-accent">
          <Method m={e.method} />
          <span className="truncate font-mono text-sm">{e.pathTemplate}</span>
          <span className="truncate text-xs text-faint">{e.host}</span>
        </Link>
        {e.claimedBy && <span className="rounded-full border border-violet/50 bg-violet/10 px-2 py-0.5 text-[11px] text-violet" title="Claimed through the team folder">{e.claimedBy} is testing</span>}
        {e.worstSeverity && <span className="text-xs" style={{ color: SEVERITY_COLOR[e.worstSeverity] }}>{e.confirmed} confirmed · {e.worstSeverity}</span>}
        <div className="flex gap-1" role="group" aria-label={`Review ${e.pathTemplate}`}>
          {ACTIONS.filter((a) => a.id !== e.review).map((a) => (
            <button key={a.id} type="button" disabled={set.isPending} onClick={() => set.mutate(a.id)} className={cn('rounded px-2 py-0.5 text-[11px]', a.id === 'tested' ? 'bg-good/15 text-good hover:bg-good/25' : 'text-faint hover:text-ink')}>
              {a.label}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-1 flex flex-wrap gap-1 pl-[7.75rem]">
        {e.reasons.map((r) => <ReasonChip key={r} reason={r} qa={qa} />)}
      </div>
      {e.review === 'testing' && (
        <input value={note} onChange={(ev) => setNote(ev.target.value)} placeholder="What you tried (kept with the endpoint)" aria-label="Test note" className="mt-2 ml-[7.75rem] w-[calc(100%-7.75rem)] rounded border border-line bg-raised px-2 py-1 text-xs" />
      )}
      <ErrorNote error={set.error} />
    </li>
  );
}

export function TestNextPage() {
  const { programId = '' } = useParams();
  const q = useQuery({ queryKey: ['program', programId, 'test-next'], queryFn: () => insightApi.testNext(programId) });
  const d = q.data;
  const max = Math.max(1, ...(d?.queue ?? []).map((e) => e.score));
  const pct = d && d.progress.total ? Math.round((d.progress.tested / d.progress.total) * 100) : 0;
  return (
    <div>
      <PageHeader eyebrow="Analyse" title="Endpoint queue" help="test-next" subtitle="Endpoints ranked by how likely they hide a bug. Tap a tag to see what it means and what to check. Start one, test it by hand, then mark it tested." />
      <ErrorNote error={q.error} />
      {d && (
        <>
          <div className="hud mb-4 flex items-center gap-4 px-4 py-3">
            <div className="font-mono text-2xl text-accent">{pct}%</div>
            <div className="flex-1">
              <div className="text-sm text-ink">{d.progress.tested} of {d.progress.total} endpoints tested or skipped</div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-raised" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Endpoints tested"><div className="h-full bg-accent" style={{ width: `${pct}%` }} /></div>
            </div>
          </div>
          <Panel title={`Queue (${d.queue.length})`}>
            {d.queue.length === 0 ? <Empty title="Queue empty">Every endpoint is tested or skipped.</Empty> : (
              <ol className="divide-y divide-line">{d.queue.map((e) => <Row key={e.id} e={e} programId={programId} max={max} />)}</ol>
            )}
          </Panel>
          {d.done.length > 0 && (
            <Panel title={`Done (${d.done.length})`} className="mt-4">
              <ol className="divide-y divide-line opacity-80">{d.done.map((e) => <Row key={e.id} e={e} programId={programId} max={max} />)}</ol>
            </Panel>
          )}
        </>
      )}
    </div>
  );
}

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardCheck, Radar, Users } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { CaseFileView } from '../pages/case-file';
import { aiApi, findingsApi, rulesApi } from '../lib/api';
import { fmtTime } from '../lib/format';
import { useGraphInsight } from './graph/insight';
import { ProgramRules } from './program-rules';
import { cn, ErrorNote } from './ui';

/*
 * The working layout for testing endpoint by endpoint: the list on the left,
 * the endpoint (requests, proof, notes) in the middle, and what surrounds it
 * on the right: program rules, who is testing it, its findings and the
 * watch-rule matches. j / k move through the list.
 */

export function ThreePane({ list, programId, endpointId, middle }: { list: ReactNode; programId: string; endpointId: string | null; middle?: ReactNode }) {
  return (
    <div className="grid gap-4 xl:grid-cols-[17rem_minmax(0,1fr)_17rem]" data-layout="three-pane">
      <div className="min-w-0 xl:sticky xl:top-4 xl:max-h-[calc(100vh-10rem)] xl:overflow-auto">{list}</div>
      <div className="min-w-0">{middle ?? (endpointId ? <CaseFileView key={endpointId} programId={programId} endpointId={endpointId} embedded /> : null)}</div>
      <aside aria-label="Context" className="min-w-0 space-y-3 xl:sticky xl:top-4 xl:max-h-[calc(100vh-10rem)] xl:overflow-auto">
        {endpointId && <EndpointContext programId={programId} endpointId={endpointId} />}
      </aside>
    </div>
  );
}

const box = 'rounded-lg border border-line bg-panel px-3 py-2.5';
const head = 'mb-1.5 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-dim';

export function EndpointContext({ programId, endpointId }: { programId: string; endpointId: string }) {
  const qc = useQueryClient();
  const g = useGraphInsight(programId);
  const e = g.byId.get(endpointId);
  const hyps = useQuery({ queryKey: ['program', programId, 'hypotheses'], queryFn: () => aiApi.hypotheses(programId) });
  const matches = useQuery({ queryKey: ['program', programId, 'rule-matches', 'new'], queryFn: () => rulesApi.matches(programId, { status: 'new' }) });
  const claim = useMutation({ mutationFn: (on: boolean) => findingsApi.claim(programId, endpointId, on), onSuccess: () => qc.invalidateQueries({ queryKey: ['program', programId] }) });
  const mine = (hyps.data ?? []).filter((h) => h.endpointId === endpointId && h.status !== 'refuted');
  const myMatches = (matches.data ?? []).filter((m) => m.endpointId === endpointId);
  return (
    <>
      {e && <ProgramRules programId={programId} host={e.host} path={e.pathTemplate} />}
      <div className={cn(box, 'space-y-2.5 divide-y divide-line [&>section+section]:pt-2.5')}>
      <section aria-label="Who is testing it">
        <div className={head}><Users className="h-3.5 w-3.5" aria-hidden /> Who is testing it</div>
        {e?.claimedBy ? (
          <p className="text-sm"><span className="text-violet">{e.claimedBy}</span>{e.claimedAt ? <span className="text-xs text-faint"> since {fmtTime(e.claimedAt)}</span> : null} <button type="button" onClick={() => claim.mutate(false)} className="ml-1 text-xs text-faint hover:text-ink">Release</button></p>
        ) : (
          <button type="button" onClick={() => claim.mutate(true)} disabled={claim.isPending} className="rounded-md border border-line px-2 py-0.5 text-xs text-dim hover:border-accent hover:text-ink">I&apos;m testing this</button>
        )}
        <ErrorNote error={claim.error} />
      </section>
      {mine.length > 0 && <section aria-label="Findings here">
        <div className={head}><ClipboardCheck className="h-3.5 w-3.5" aria-hidden /> Findings here ({mine.length})</div>
        <ul className="space-y-1 text-sm">
          {mine.map((h) => (
            <li key={h.id} className="flex items-baseline gap-1.5">
              <span className={cn('shrink-0 rounded border px-1 text-[10px]', h.status === 'confirmed' ? 'border-good/50 text-good' : 'border-warn/50 text-warn')}>{h.status === 'confirmed' ? h.severity ?? 'confirmed' : 'to verify'}</span>
              <Link to={`/p/${programId}/findings?open=${h.id}`} className="min-w-0 hover:text-accent">{h.title}</Link>
            </li>
          ))}
        </ul>
      </section>}
      {myMatches.length > 0 && (
        <section aria-label="Watch-rule matches here">
          <div className={head}><Radar className="h-3.5 w-3.5" aria-hidden /> New rule matches ({myMatches.length})</div>
          <ul className="space-y-0.5 text-xs text-dim">{myMatches.slice(0, 8).map((m) => <li key={m.id}>{m.rule.name}</li>)}</ul>
        </section>
      )}
      </div>
    </>
  );
}

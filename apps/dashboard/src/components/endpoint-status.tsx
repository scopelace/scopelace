import type { ReactNode } from 'react';
import { ReasonChip, useQaMode } from './reason-chip';
import { SCORE_WHY } from '../lib/reasons';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { findingsApi, insightApi, type ReviewStatus } from '../lib/api';
import { fmtTime } from '../lib/format';
import { FLAG_TEXT, REVIEW_COLOR, useGraphInsight } from './graph/insight';
import { ErrorNote, Segmented } from './ui';

const LABEL: Record<ReviewStatus, string> = { untested: 'Not tested', testing: 'Testing', tested: 'Tested', skip: 'Skipped' };

/** Test status, test-next reasons and access-matrix hints for one endpoint. */
/** One strip: test status, who is testing, who called it, and (as children) what to do next. */
export function EndpointStatus({ programId, endpointId, showClaim = true, children }: { programId: string; endpointId: string; showClaim?: boolean; children?: ReactNode }) {
  const qc = useQueryClient();
  const g = useGraphInsight(programId);
  const qa = useQaMode();
  const e = g.byId.get(endpointId);
  const set = useMutation({
    mutationFn: (status: ReviewStatus) => insightApi.review(programId, endpointId, { status }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['program', programId] }),
  });
  const claim = useMutation({
    mutationFn: (on: boolean) => findingsApi.claim(programId, endpointId, on),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['program', programId] }),
  });
  if (!e) return null;
  return (
    <div className="space-y-2 rounded-lg border border-line bg-panel px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Segmented label="Test status" hideLabel value={e.review as ReviewStatus} onChange={(s) => set.mutate(s)} options={(Object.keys(LABEL) as ReviewStatus[]).map((s) => ({ value: s, disabled: set.isPending, label: <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full" style={{ background: REVIEW_COLOR[s] }} aria-hidden />{LABEL[s]}</span> }))} />
        {e.reviewedBy && e.review !== 'untested' && <span className="text-xs text-dim">{LABEL[e.review as ReviewStatus]} by <span className="text-ink">{e.reviewedBy}</span></span>}
        <span className="text-xs text-dim" title={SCORE_WHY}>Test-next <span className="font-mono font-medium text-ink">{e.score}</span></span>
        <span className="flex min-w-0 flex-1 basis-full flex-wrap gap-1 sm:basis-0">{e.reasons.map((r) => <ReasonChip key={r} reason={r} qa={qa} />)}</span>
        {showClaim && (
          <section className="flex items-center gap-2 text-xs" aria-label="Who is testing it">
            {e.claimedBy ? (
              <>
                <span className="rounded-full border border-violet/50 bg-violet/10 px-2 py-0.5 text-violet">{e.claimedBy} is testing this{e.claimedAt ? ` since ${fmtTime(e.claimedAt)}` : ''}</span>
                <button type="button" disabled={claim.isPending} onClick={() => claim.mutate(false)} className="text-faint hover:text-ink">Release</button>
              </>
            ) : (
              <button type="button" disabled={claim.isPending} onClick={() => claim.mutate(true)} className="rounded-md border border-line px-2 py-0.5 text-dim hover:border-accent hover:text-ink" title="Your teammates see it through the team folder">I&apos;m testing this</button>
            )}
          </section>
        )}
      </div>
      {e.roles.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 text-xs text-dim">
          <span className="text-[11px] text-faint">Seen as</span>
          {e.roles.map((r) => {
            const i = g.identities.get(r.id);
            return (
              <span key={r.id} className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full" style={i ? { background: i.color } : { border: '1.5px solid var(--color-dim)' }} aria-hidden />
                {i?.label ?? 'no credentials'} <span className="font-mono text-faint">{r.ok} ok / {r.denied} denied</span>
              </span>
            );
          })}
        </div>
      )}
      {children ?? e.flags.map((f) => <p key={f} className="text-xs text-violet">! {FLAG_TEXT[f]}</p>)}
      <ErrorNote error={set.error ?? claim.error} />
    </div>
  );
}

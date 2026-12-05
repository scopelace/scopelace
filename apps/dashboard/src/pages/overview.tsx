import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Grid3x3 } from 'lucide-react';
import { Link, useOutletContext, useParams } from 'react-router';
import { CaptureHealth, InvestigationFlow, MetricRow, NextActions, SurfaceOverview } from '../components/dashboard';
import { DoneToday } from '../components/done-today';
import { FirstSteps } from '../components/first-steps';
import { GetStarted } from '../components/get-started';
import { Heartbeat } from '../components/heartbeat';
import { ModelIdeas } from '../components/model-ideas';
import { SinceLastVisit } from '../components/since-last-visit';
import { Empty, PageHeader } from '../components/ui';
import { Vitals } from '../components/vitals';
import { TeamActivity } from '../components/work-progress';
import { api, insightApi } from '../lib/api';
import { lastPage } from '../lib/last-program';
import type { useLiveEvents } from '../lib/live';

/** The Access Matrix, brought forward: where test users got answers worth comparing. */
function AccessHint({ programId }: { programId: string }) {
  const m = useQuery({ queryKey: ['program', programId, 'auth-matrix'], queryFn: () => insightApi.matrix(programId) });
  const rows = m.data?.rows ?? [];
  const same = rows.filter((r) => r.sameObject || r.flags.includes('shared-object')).length;
  const open = rows.filter((r) => r.flags.includes('anonymous-ok')).length;
  // Endpoints only one user called say nothing about access yet.
  const differs = rows.filter((r) => r.flags.some((f) => f !== 'one-user-only')).length;
  if (!differs) return null;
  return (
    <section aria-label="Access Matrix" className="hud mb-4 flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
      <Grid3x3 className="h-4 w-4 shrink-0 text-accent" aria-hidden />
      <span className="min-w-0 flex-1 text-dim">
        <b className="text-ink">{differs} endpoint{differs === 1 ? '' : 's'}</b> answered your test users differently
        {same ? `, ${same} with the same object reached by several users` : ''}{open ? `, ${open} answering without sign-in` : ''}. The Access Matrix puts what each user got side by side.
      </span>
      <Link to={`/p/${programId}/access`} className="shrink-0 text-accent hover:underline">Open the Access Matrix →</Link>
    </section>
  );
}

/** While the scope is being decided: what Discovery has seen, one click away. */
function DiscoveryBanner({ programId }: { programId: string }) {
  const programs = useQuery({ queryKey: ['programs'], queryFn: api.programs });
  const scope = programs.data?.find((p) => p.id === programId)?.scope;
  const seen = useQuery({ queryKey: ['program', programId, 'scope-suggestions'], queryFn: () => api.scopeSuggestions(programId), enabled: !!scope?.discovery });
  if (!scope?.discovery) return null;
  const n = (seen.data ?? []).filter((h) => !h.thirdParty).length;
  const inScope = scope.rules.filter((r) => r.kind === 'include').length;
  return (
    <section aria-label="Discovery" className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-accent/40 bg-accent/10 px-4 py-3 text-sm">
      <span className="min-w-0 flex-1">
        <b>Discovery:</b> {inScope ? `${inScope} host${inScope === 1 ? '' : 's'} in scope so far.` : 'nothing is in scope yet, so no traffic is stored.'} Your proxy has shown {n} other host{n === 1 ? '' : 's'}.
      </span>
      <Link to={`/p/${programId}/discovery`} className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-on-accent hover:bg-accent-strong">Pick your hosts →</Link>
    </section>
  );
}

/**
 * The dashboard: four numbers that each open their work view, then what to
 * test next, where findings stand and capture health. Ideas, news and the
 * team come after; traffic charts are folded under Traffic and trends.
 */
export function Overview() {
  const { programId = '' } = useParams();
  const live = useOutletContext<ReturnType<typeof useLiveEvents> | undefined>();
  const stats = useQuery({ queryKey: ['program', programId, 'stats'], queryFn: () => api.stats(programId) });
  const s = stats.data;
  const resume = lastPage(programId);
  const act = s?.activity;
  const hasTraffic = Boolean(s && s.exchanges > 0);
  const programs = useQuery({ queryKey: ['programs'], queryFn: api.programs });
  const program = programs.data?.find((p) => p.id === programId);
  const qaWork = program && program.scope.focus !== undefined && program.scope.focus !== 'security';
  const qa = program?.scope.focus === 'qa';

  return (
    <div>
      <PageHeader
        title="Overview"
        subtitle="Capture health, investigation progress and your next useful action, in one place."
        action={
          <Link
            to={resume ?? `/p/${programId}/${hasTraffic ? 'test-next' : 'import'}`}
            className="inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-on-accent shadow-sm hover:bg-accent-strong"
            title={resume ? 'Back to the page you were working on' : undefined}
          >
            {resume ? 'Continue investigation' : hasTraffic ? 'Start testing' : 'Import traffic'} <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        }
      />
      <DiscoveryBanner programId={programId} />
      <FirstSteps programId={programId} />
      {qaWork && hasTraffic && <DoneToday programId={programId} program={program.name} />}
      {s && !hasTraffic ? (
        <div className="space-y-4">
          <Empty title="No traffic yet" action={<GetStarted />}>
            Go to <Link className="text-accent underline" to={`/p/${programId}/import`}>Import</Link> and load a HAR file, or turn on live sync from your proxy.
          </Empty>
          <CaptureHealth programId={programId} live={live} />
        </div>
      ) : (
        // One layout: what to test next, where findings stand and whether capture works; ideas, news and the team below; charts one click away.
        <div className="space-y-4">
          <MetricRow programId={programId} />
          {!qa && <AccessHint programId={programId} />}
          <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(20rem,1fr)]">
            <NextActions programId={programId} />
            <CaptureHealth programId={programId} live={live} />
          </div>
          <SinceLastVisit programId={programId} />
          <details className="group" aria-label="More about this program">
            <summary className="cursor-pointer select-none rounded-lg border border-line bg-panel px-4 py-3 text-sm text-dim hover:text-ink">More about this program: findings pipeline, model ideas and team activity</summary>
            <div className="mt-4 space-y-4">
              {!qa && <InvestigationFlow programId={programId} />}
              <ModelIdeas programId={programId} />
              <TeamActivity programId={programId} />
            </div>
          </details>
          <details className="group" aria-label="Traffic and trends">
            <summary className="cursor-pointer select-none rounded-lg border border-line bg-panel px-4 py-3 text-sm text-dim hover:text-ink">Traffic and trends: requests over time, vitals and the surface by resource</summary>
            <div className="mt-4 space-y-4">
              <Heartbeat programId={programId} className="!px-5 !py-4" history={act && act.buckets.length > 1 ? { bucketMs: act.bucketMs, buckets: act.buckets } : null} />
              <SurfaceOverview programId={programId} />
              <Vitals programId={programId} />
            </div>
          </details>
        </div>
      )}
    </div>
  );
}

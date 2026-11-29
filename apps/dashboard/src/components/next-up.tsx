import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Crosshair, Grid3x3, Lightbulb, Radar } from 'lucide-react';
import { Link } from 'react-router';
import { insightApi, leadsApi, rulesApi } from '../lib/api';
import { reasonsText, useQaMode } from './reason-chip';
import { cn, Method } from './ui';

/** The Overview's cockpit: what to look at now, each line a link to where it is handled. */
export function NextUp({ programId }: { programId: string }) {
  const qa = useQaMode();
  const next = useQuery({ queryKey: ['program', programId, 'test-next'], queryFn: () => insightApi.testNext(programId) });
  const rules = useQuery({ queryKey: ['program', programId, 'rule-matches', 'new'], queryFn: () => rulesApi.matches(programId, { status: 'new' }) });
  const leads = useQuery({ queryKey: ['program', programId, 'leads', 'open'], queryFn: () => leadsApi.list(programId) });
  const matrix = useQuery({ queryKey: ['program', programId, 'auth-matrix'], queryFn: () => insightApi.matrix(programId) });
  const hints = (matrix.data?.rows ?? []).filter((r) => r.flags.length).length;
  const top = (next.data?.queue ?? []).slice(0, 5);
  const tile = 'hud flex items-center gap-3 px-4 py-3 hover:ring-1 hover:ring-line-hot';
  const n = (v: number, tone: string) => <span className={cn('font-mono text-2xl', v ? tone : 'text-faint')}>{v}</span>;
  return (
    <section className="mt-4 grid gap-3 lg:grid-cols-[2fr_1fr]" aria-label="Next up">
      <div className="hud px-4 py-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="eyebrow flex items-center gap-2"><Crosshair className="h-3.5 w-3.5 text-accent" aria-hidden />Test next</span>
          {next.data && <span className="text-xs text-faint">{next.data.progress.tested} of {next.data.progress.total} tested</span>}
        </div>
        {top.length === 0 && <p className="text-sm text-dim">{next.data ? 'Every endpoint is tested or skipped.' : 'Loading…'}</p>}
        <ol className="space-y-1">
          {top.map((e) => (
            <li key={e.id}>
              <Link to={`/p/${programId}/endpoints/${e.id}`} className="group flex items-center gap-2 rounded px-1 py-0.5 hover:bg-raised">
                <span className="w-6 text-right font-mono text-xs text-warn">{e.score}</span>
                <Method m={e.method} />
                <span className="min-w-0 flex-1 truncate font-mono text-xs text-ink">{e.pathTemplate}</span>
                <span className="hidden truncate text-[11px] text-faint sm:block">{reasonsText(e.reasons.slice(0, 2), qa)}</span>
              </Link>
            </li>
          ))}
        </ol>
        <Link to={`/p/${programId}/test-next`} className="mt-2 inline-flex items-center gap-1 text-xs text-accent hover:underline">Whole queue <ArrowRight className="h-3 w-3" aria-hidden /></Link>
      </div>
      <div className="grid gap-3">
        <Link to={`/p/${programId}/rules`} className={tile}>
          <Radar className="h-5 w-5 text-accent" aria-hidden />
          <span className="flex-1 text-sm text-dim">New watch-rule matches</span>
          {n(rules.data?.length ?? 0, 'text-warn')}
        </Link>
        <Link to={`/p/${programId}/access`} className={tile}>
          <Grid3x3 className="h-5 w-5 text-accent" aria-hidden />
          <span className="flex-1 text-sm text-dim">Access-matrix hints</span>
          {n(hints, 'text-violet')}
        </Link>
        <Link to={`/p/${programId}/leads`} className={tile}>
          <Lightbulb className="h-5 w-5 text-accent" aria-hidden />
          <span className="flex-1 text-sm text-dim">Open leads</span>
          {n(leads.data?.counts.open ?? 0, 'text-warn')}
        </Link>
      </div>
    </section>
  );
}

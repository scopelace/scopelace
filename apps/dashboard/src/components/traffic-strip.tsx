import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, BarChart3, CheckCircle2, Info } from 'lucide-react';
import { Link } from 'react-router';
import { api, type Stats } from '../lib/api';
import { fmtInt } from '../lib/format';
import { cn } from './ui';

/*
 * The Traffic's summary, in one strip above the table: how the app
 * answered (a status bar whose segments filter the table), the methods (each
 * a filter), and the strongest note about this traffic. The full charts open
 * on request; the table stays the first thing on the page.
 */

const STATUS = [
  { key: '2xx', label: 'success', color: 'var(--color-good)' },
  { key: '3xx', label: 'redirect', color: 'var(--color-info)' },
  { key: '4xx', label: 'client error', color: 'var(--color-warn)' },
  { key: '5xx', label: 'server error', color: 'var(--color-bad)' },
];
const METHOD_VAR: Record<string, string> = { GET: 'var(--color-m-get)', POST: 'var(--color-m-post)', PUT: 'var(--color-m-put)', PATCH: 'var(--color-m-patch)', DELETE: 'var(--color-m-delete)' };
const TONE = { warn: { icon: AlertTriangle, className: 'text-warn' }, info: { icon: Info, className: 'text-info' }, good: { icon: CheckCircle2, className: 'text-good' } } as const;

export function TrafficStrip({ programId, stats, filters, set, charts, onCharts }: {
  programId: string;
  stats: Stats | undefined;
  filters: { status: string; method: string };
  set: (k: string, v: string) => void;
  charts: boolean;
  onCharts: () => void;
}) {
  const notes = useQuery({ queryKey: ['program', programId, 'traffic-notes'], queryFn: () => api.trafficNotes(programId), refetchInterval: 30_000 });
  if (!stats || !stats.exchanges) return null;
  const total = Object.values(stats.statusClasses).reduce((a, b) => a + b, 0) || stats.exchanges;
  const top = (notes.data ?? []).find((n) => n.tone === 'warn') ?? notes.data?.[0];
  const more = Math.max(0, (notes.data?.length ?? 0) - 1);
  const toggle = (k: 'status' | 'method', v: string, cur: string) => set(k, cur === v ? '' : v);
  return (
    <section aria-label="Traffic summary" className="hud mb-3 px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="flex items-baseline gap-2">
          <span className="font-mono text-xl font-semibold tabular-nums text-ink">{fmtInt(stats.exchanges)}</span>
          <span className="text-xs text-dim">requests · <span className="font-mono text-ink">{fmtInt(stats.endpoints)}</span> endpoints · <span className="font-mono text-ink">{stats.hosts.length}</span> host{stats.hosts.length === 1 ? '' : 's'}</span>
        </div>

        <div className="min-w-56 flex-1" role="group" aria-label="Responses by status class">
          <div className="flex h-2 overflow-hidden rounded-full bg-raised">
            {STATUS.map((s) => {
              const n = stats.statusClasses[s.key] ?? 0;
              return n ? <span key={s.key} style={{ width: `${(n / total) * 100}%`, background: s.color, opacity: filters.status && filters.status !== s.key ? 0.3 : 1 }} className="border-r-2 border-panel last:border-r-0" /> : null;
            })}
          </div>
          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
            {STATUS.map((s) => {
              const n = stats.statusClasses[s.key] ?? 0;
              if (!n) return null;
              const on = filters.status === s.key;
              return (
                <button key={s.key} type="button" aria-pressed={on} onClick={() => toggle('status', s.key, filters.status)} className={cn('inline-flex items-center gap-1.5 rounded text-xs hover:text-ink', on ? 'text-ink underline underline-offset-4' : 'text-dim')}>
                  <span className="h-2 w-2 rounded-sm" style={{ background: s.color }} aria-hidden />
                  {s.key} {s.label} <span className="font-mono text-ink">{fmtInt(n)}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Requests by method">
          {Object.entries(stats.methods).sort((a, b) => b[1] - a[1]).map(([m, n]) => {
            const on = filters.method === m;
            const c = METHOD_VAR[m] ?? 'var(--color-dim)';
            return (
              <button
                key={m}
                type="button"
                aria-pressed={on}
                onClick={() => toggle('method', m, filters.method)}
                className={cn('inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[11px] font-semibold transition', on ? 'ring-1 ring-current' : 'hover:brightness-125')}
                style={{ color: c, borderColor: `color-mix(in oklab, ${c} 40%, transparent)`, background: `color-mix(in oklab, ${c} ${on ? 18 : 7}%, transparent)` }}
              >
                {m} <span className="text-ink">{fmtInt(n)}</span>
              </button>
            );
          })}
        </div>

        <button type="button" aria-expanded={charts} onClick={onCharts} className={cn('ml-auto inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium', charts ? 'border-accent/60 bg-accent/10 text-ink' : 'border-line text-dim hover:border-line-hot hover:text-ink')}>
          <BarChart3 className="h-3.5 w-3.5" aria-hidden /> Charts
        </button>
      </div>
      {top && (
        <p className="mt-3 flex items-start gap-2 border-t border-line pt-2.5 text-xs text-dim">
          {(() => {
            const T = TONE[top.tone];
            return <T.icon className={cn('mt-px h-3.5 w-3.5 shrink-0', T.className)} aria-hidden />;
          })()}
          <span className="min-w-0 flex-1">
            {top.text}
            {top.to && <> <Link to={`/p/${programId}/${top.to}`} className="whitespace-nowrap text-accent hover:underline">Look →</Link></>}
          </span>
          {more > 0 && !charts && <button type="button" onClick={onCharts} className="shrink-0 text-accent hover:underline">{more} more note{more === 1 ? '' : 's'}</button>}
        </p>
      )}
    </section>
  );
}

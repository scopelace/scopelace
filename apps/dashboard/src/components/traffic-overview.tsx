import { useQuery } from '@tanstack/react-query';
import { Activity, Globe, ListOrdered, Timer } from 'lucide-react';
import { api, type Stats } from '../lib/api';
import { fmtInt } from '../lib/format';
import { ChartCard, Donut, Histogram, RankedList } from './charts';
import { Heartbeat } from './heartbeat';
import { TrafficNotes } from './traffic-notes';

/*
 * Traffic at a glance, above the request table: one time chart (live, or
 * all captured), then how the app answered, which methods and which hosts,
 * each shown once. Clicking a status, a method or a host filters the table
 * below. Folds away (remembered).
 */

const STATUS = [
  { key: '2xx', label: '2xx success', color: 'var(--color-good)' },
  { key: '3xx', label: '3xx redirect', color: 'var(--color-info)' },
  { key: '4xx', label: '4xx client error', color: 'var(--color-warn)' },
  { key: '5xx', label: '5xx server error', color: 'var(--color-bad)' },
];
const METHOD_VAR: Record<string, string> = { GET: 'var(--color-m-get)', POST: 'var(--color-m-post)', PUT: 'var(--color-m-put)', PATCH: 'var(--color-m-patch)', DELETE: 'var(--color-m-delete)' };


/** The full charts, opened from the summary strip's Charts button. */
export function TrafficOverview({ programId, stats, filters, set }: { programId: string; stats: Stats | undefined; filters: { host: string; method: string; status: string }; set: (k: string, v: string) => void }) {
  const rows = useQuery({ queryKey: ['program', programId, 'exchanges', 'latest-500'], queryFn: () => api.exchanges(programId, { take: 500 }) });
  if (!stats || !stats.exchanges) return null;
  const total = stats.exchanges;
  const act = stats.activity;
  const hosts = [...stats.hosts].sort((a, b) => b.count - a.count);
  const topHosts = hosts.slice(0, 6);
  const pick = (k: string, v: string, cur: string) => set(k, cur === v ? '' : v);
  const cls = stats.statusClasses;
  const answered = Object.values(cls).reduce((a, b) => a + b, 0) || total;
  const errors = (cls['4xx'] ?? 0) + (cls['5xx'] ?? 0);
  const methods = Object.entries(stats.methods).sort((a, b) => b[1] - a[1]);
  const writes = methods.filter(([m]) => !['GET', 'HEAD', 'OPTIONS'].includes(m)).reduce((n, [, v]) => n + v, 0);
  const durations = (rows.data ?? []).map((r) => r.durationMs).filter((d) => Number.isFinite(d) && d >= 0);
  const sortedD = [...durations].sort((a, b) => a - b);
  const pct = (x: number) => `${Math.round((x / Math.max(1, answered)) * 100)}%`;
  const base = `/p/${programId}`;
  return (
    <section aria-label="Traffic at a glance" className="mb-4 space-y-3">
      <TrafficNotes programId={programId} />
      <Heartbeat programId={programId} history={act && act.buckets.length > 1 ? { bucketMs: act.bucketMs, buckets: act.buckets } : null} />
      <div className="grid gap-3 lg:grid-cols-2 2xl:grid-cols-4">
        <ChartCard
          title="How the app answered"
          icon={Activity}
          footer={[
            { label: 'Success', value: pct(cls['2xx'] ?? 0), note: `${fmtInt(cls['2xx'] ?? 0)} answers`, tone: 'good' },
            { label: 'Errors', value: fmtInt(errors), note: '4xx and 5xx', ...(errors ? { tone: 'warn' as const } : {}) },
            { label: 'Server errors', value: fmtInt(cls['5xx'] ?? 0), note: '5xx', ...((cls['5xx'] ?? 0) ? { tone: 'bad' as const } : {}) },
          ]}
        >
          <Donut label="Responses by status class" center={total.toLocaleString()} active={filters.status || null} onPick={(p) => pick('status', p.key, filters.status)} parts={STATUS.map((s) => ({ ...s, value: cls[s.key] ?? 0 }))} />
        </ChartCard>
        <ChartCard
          title="Methods"
          icon={ListOrdered}
          footer={[
            { label: 'Reads', value: pct(answered - writes), note: 'GET, HEAD, OPTIONS' },
            { label: 'Writes', value: pct(writes), note: `${fmtInt(writes)} change data`, ...(writes ? { tone: 'warn' as const } : {}) },
          ]}
        >
          <RankedList label="Requests by method" active={filters.method || null} onPick={(p) => pick('method', p.key, filters.method)} rows={methods.map(([m, n]) => ({ key: m, label: m, value: n, color: METHOD_VAR[m] ?? 'var(--color-dim)' }))} mono />
        </ChartCard>
        <ChartCard
          title="Busiest hosts"
          icon={Globe}
          more={{ to: `${base}/hosts`, label: 'All hosts' }}
          footer={[
            { label: 'In scope', value: fmtInt(hosts.length), note: 'hosts seen' },
            { label: 'Top host', value: pct(hosts[0]?.count ?? 0), note: 'of all requests' },
          ]}
        >
          <RankedList label="Requests per host" mono active={filters.host || null} onPick={(p) => pick('host', p.key, filters.host)} rows={topHosts.map((h) => ({ key: h.host, label: h.host, value: h.count, color: 'var(--color-accent)' }))} />
          {hosts.length > topHosts.length && <p className="mt-2 text-xs text-faint">and {hosts.length - topHosts.length} more: pick one in the Host filter</p>}
        </ChartCard>
        <ChartCard
          title="Response time"
          icon={Timer}
          footer={sortedD.length ? [
            { label: 'Median', value: `${Math.round(sortedD[Math.floor(sortedD.length / 2)]!)} ms` },
            { label: '95th pct', value: `${Math.round(sortedD[Math.min(sortedD.length - 1, Math.floor(sortedD.length * 0.95))]!)} ms` },
            { label: 'Slowest', value: `${Math.round(sortedD.at(-1)!)} ms`, tone: 'warn' },
          ] : []}
        >
          <Histogram label="Response time of the latest requests" values={durations} unit="ms" color="var(--color-violet)" />
          <p className="mt-2 text-[11px] text-faint">The latest {fmtInt(durations.length)} requests, as recorded by the capturing tool.</p>
        </ChartCard>
      </div>
    </section>
  );
}

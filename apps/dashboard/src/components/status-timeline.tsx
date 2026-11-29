import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api';

/*
 * One endpoint's answers over time: a tick per request on a time line,
 * coloured by status class, so you see at a glance when it started failing,
 * when access changed (a run of 403s) or when it came back. The counts in
 * the legend carry the numbers; colour is never the only cue.
 */

const CLASSES = [
  { k: '2xx', label: '2xx success', color: 'var(--color-good)', test: (s: number) => s >= 200 && s < 300 },
  { k: '3xx', label: '3xx redirect', color: 'var(--color-dim)', test: (s: number) => s >= 300 && s < 400 },
  { k: '4xx', label: '4xx refused', color: 'var(--color-warn)', test: (s: number) => s >= 400 && s < 500 },
  { k: '5xx', label: '5xx error', color: 'var(--color-bad)', test: (s: number) => s >= 500 },
  { k: 'other', label: 'no answer', color: 'var(--color-faint)', test: (s: number) => s < 200 },
] as const;
const cls = (s: number) => CLASSES.find((c) => c.test(s)) ?? CLASSES[4];

export function StatusTimeline({ programId, endpointId }: { programId: string; endpointId: string }) {
  const q = useQuery({ queryKey: ['program', programId, 'exchanges', 'timeline', endpointId], queryFn: () => api.exchanges(programId, { endpointId, take: 500 }) });
  const [hover, setHover] = useState<number | null>(null);
  const data = useMemo(() => {
    const rows = [...(q.data ?? [])].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    if (!rows.length) return null;
    const t0 = new Date(rows[0]!.startedAt).getTime();
    const t1 = new Date(rows.at(-1)!.startedAt).getTime();
    const span = Math.max(1, t1 - t0);
    const counts = Object.fromEntries(CLASSES.map((c) => [c.k, 0])) as Record<string, number>;
    const ticks = rows.map((r) => {
      const c = cls(r.status);
      counts[c.k]!++;
      return { id: r.id, x: rows.length === 1 ? 50 : ((new Date(r.startedAt).getTime() - t0) / span) * 100, status: r.status, at: r.startedAt, color: c.color };
    });
    // The moment the answers changed class, newest first: where to look.
    let change: { at: string; from: string; to: string } | null = null;
    for (let i = rows.length - 1; i > 0; i--) {
      const a = cls(rows[i - 1]!.status).k;
      const b = cls(rows[i]!.status).k;
      if (a !== b) {
        change = { at: rows[i]!.startedAt, from: a, to: b };
        break;
      }
    }
    return { ticks, counts, t0, t1, change };
  }, [q.data]);
  if (!data || data.ticks.length < 2) return null;
  const fmt = (t: number | string) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const h = hover !== null ? data.ticks[hover] : null;
  return (
    <section aria-label="Answers over time" className="hud px-4 py-3">
      <div className="mb-2 flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h2 className="text-xs font-medium text-ink">Answers over time</h2>
        <span className="text-[11px] text-faint">{data.ticks.length === 500 ? 'last 500 requests' : `${data.ticks.length} requests`}</span>
        {data.change && <span className="text-[11px] text-dim">Last change: {data.change.from} → <b className="font-medium text-ink">{data.change.to}</b> at {fmt(data.change.at)}</span>}
      </div>
      <div className="relative h-8 rounded bg-raised/60" onMouseLeave={() => setHover(null)}>
        {data.ticks.map((t, i) => (
          <Link
            key={t.id}
            to={`/p/${programId}/traffic?endpointId=${endpointId}&open=${t.id}`}
            aria-label={`${t.status} at ${fmt(t.at)}`}
            onMouseEnter={() => setHover(i)}
            onFocus={() => setHover(i)}
            className="absolute top-1 bottom-1 w-[3px] -translate-x-1/2 rounded-full"
            style={{ left: `${t.x}%`, background: t.color, opacity: hover === null || hover === i ? 1 : 0.5 }}
          />
        ))}
        {h && (
          <div className="pointer-events-none absolute -top-1 z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md border border-line bg-panel px-2 py-1 text-[11px] shadow-lg" style={{ left: `${Math.min(90, Math.max(10, h.x))}%` }} role="status">
            <span className="font-mono font-medium text-ink">{h.status}</span> <span className="text-dim">{fmt(h.at)}</span>
          </div>
        )}
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-faint" aria-hidden><span>{fmt(data.t0)}</span><span>{fmt(data.t1)}</span></div>
      <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
        {CLASSES.filter((c) => data.counts[c.k]).map((c) => (
          <span key={c.k} className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-[2px]" style={{ background: c.color }} aria-hidden /><span className="text-dim">{c.label}</span><span className="font-mono text-ink">{data.counts[c.k]}</span></span>
        ))}
      </div>
    </section>
  );
}

import { useQuery } from '@tanstack/react-query';
import { Activity } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api';
import { niceMax } from './charts';
import { cn, Segmented } from './ui';

/*
 * Requests over time, like a task manager's activity graph. A line for
 * requests stored, one for error answers among them, and the out-of-scope
 * requests refused, over the last 5 minutes, hour or day; it redraws every
 * few seconds while your proxy sync runs. Given the whole capture's
 * history, it also offers "All captured", which covers imported files too.
 */

type Win = '5m' | '1h' | '24h' | 'all';
export interface History {
  bucketMs: number;
  buckets: { at: string; count: number; errors: number }[];
}
const WINDOWS: { v: Win; l: string; every: number }[] = [
  { v: '5m', l: '5 min', every: 5_000 },
  { v: '1h', l: '1 h', every: 30_000 },
  { v: '24h', l: '24 h', every: 120_000 },
  { v: 'all', l: 'All captured', every: 0 },
];
const KEY = 'scopelace.heartbeat-window';
const W = 600;
const H = 180;

const path = (vals: number[], max: number) =>
  vals.map((v, i) => `${i ? 'L' : 'M'}${((i / (vals.length - 1)) * W).toFixed(1)},${(H - (v / max) * H).toFixed(1)}`).join(' ');

export function Heartbeat({ programId, className, history }: { programId: string; className?: string; history?: History | null }) {
  const windows = WINDOWS.filter((w) => w.v !== 'all' || (history && history.buckets.length > 1));
  const [chosen, setChosen] = useState<Win>(() => {
    try {
      const v = localStorage.getItem(KEY) as Win | null;
      if (v && WINDOWS.some((w) => w.v === v)) return v;
    } catch {
      /* default below */
    }
    return history ? 'all' : '5m';
  });
  const win: Win = windows.some((w) => w.v === chosen) ? chosen : '5m';
  const setWin = (w: Win) => {
    setChosen(w);
    try {
      localStorage.setItem(KEY, w);
    } catch {
      /* this page only */
    }
  };
  const every = WINDOWS.find((w) => w.v === win)!.every;
  const live = win !== 'all';
  const q = useQuery({ queryKey: ['program', programId, 'pulse', win], queryFn: () => api.pulse(programId, win as '5m' | '1h' | '24h'), refetchInterval: every || false, enabled: live });
  const [hover, setHover] = useState<number | null>(null);
  const pts = live ? (q.data?.points ?? []) : (history?.buckets ?? []).map((b) => ({ at: b.at, requests: b.count, errors: b.errors, refused: 0 }));
  const bucketMs = live ? (q.data?.bucketMs ?? 5000) : (history?.bucketMs ?? 3_600_000);
  const req = pts.map((p) => p.requests);
  const err = pts.map((p) => p.errors);
  const max = niceMax(Math.max(4, ...req));
  const total = req.reduce((a, b) => a + b, 0);
  const errors = err.reduce((a, b) => a + b, 0);
  const refused = pts.reduce((a, p) => a + p.refused, 0);
  // The rate now: the last two buckets, per minute.
  const perMin = live && pts.length > 1 ? Math.round(((pts.at(-1)!.requests + pts.at(-2)!.requests) / (2 * bucketMs)) * 60_000) : 0;
  const beating = live && pts.slice(-3).some((p) => p.requests > 0);
  const area = pts.length > 1 ? `${path(req, max)} L${W},${H} L0,${H} Z` : '';
  const fmt = (iso: string) =>
    !live
      ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', ...(bucketMs < 86_400_000 && { hour: '2-digit', minute: '2-digit' }) })
      : new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', ...(win === '5m' && { second: '2-digit' }) });
  const winLabel = win === 'all' ? 'all captured' : `the last ${WINDOWS.find((w) => w.v === win)!.l}`;
  return (
    <section aria-label="Requests over time" className={cn('hud px-4 py-3', className)}>
      <div className="mb-2 flex flex-wrap items-center gap-x-5 gap-y-2">
        <span className="inline-flex items-center gap-2 text-sm font-medium text-ink">
          <span className={cn('relative flex h-2 w-2')} aria-hidden>
            {beating && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-good opacity-60 motion-reduce:animate-none" />}
            <span className={cn('relative inline-flex h-2 w-2 rounded-full', beating ? 'bg-good' : 'bg-line-hot')} />
          </span>
          <Activity className="h-3.5 w-3.5 text-dim" aria-hidden /> Requests over time
        </span>
        {live && <span className="text-sm text-dim"><span className="font-mono text-base font-semibold text-ink">{perMin}</span> req/min now</span>}
        <span className="text-sm text-dim"><span className="font-mono text-ink">{total.toLocaleString()}</span> in {winLabel}</span>
        <span className="text-sm text-dim"><span className={cn('font-mono', errors ? 'text-warn' : 'text-ink')}>{errors}</span> errors</span>
        {live && <span className="text-sm text-dim" title="Out of scope, counted and not stored"><span className="font-mono text-ink">{refused}</span> refused</span>}
        <Segmented label="Time range" hideLabel className="ml-auto" value={win} onChange={setWin} options={windows.map((w) => ({ value: w.v, label: w.l }))} />
      </div>
      {live && !total && q.isSuccess ? (
        // Nothing arrived in this range: one line instead of an empty chart.
        <p className="text-xs text-faint">Nothing arrived in {winLabel}. Turn on your proxy&apos;s live sync (Caido, the Burp extension or ZAP) and browse{windows.some((w) => w.v === 'all') ? ', or pick All captured for imported files' : ''}.</p>
      ) : (
        <>
      <div className="flex">
      <div className="relative h-44 w-9 shrink-0 font-mono text-[11px] text-faint" aria-hidden>
        {[1, 0.5, 0].map((f) => <span key={f} className="absolute right-1.5 -translate-y-1/2" style={{ top: `${(1 - f) * 100}%` }}>{Math.round(max * f)}</span>)}
      </div>
      <div className="relative min-w-0 flex-1" onMouseLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-44 w-full" role="img" aria-label={`Requests over ${winLabel}: ${total} requests, ${errors} errors`}
          onMouseMove={(e) => {
            const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
            setHover(Math.max(0, Math.min(pts.length - 1, Math.round(((e.clientX - r.left) / r.width) * (pts.length - 1)))));
          }}>
          {/* Recessive grid, like a monitor's. */}
          {[0.25, 0.5, 0.75].map((f) => <line key={f} x1={0} x2={W} y1={H * f} y2={H * f} stroke="var(--color-line)" strokeWidth={1} vectorEffect="non-scaling-stroke" />)}
          {Array.from({ length: 11 }, (_, i) => <line key={i} x1={(W / 12) * (i + 1)} x2={(W / 12) * (i + 1)} y1={0} y2={H} stroke="var(--color-line)" strokeWidth={1} vectorEffect="non-scaling-stroke" />)}
          {pts.length > 1 && (
            <>
              <path d={area} fill="var(--color-accent)" opacity={0.12} />
              <path d={path(req, max)} fill="none" stroke="var(--color-accent)" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
              {errors > 0 && <path d={path(err, max)} fill="none" stroke="var(--color-bad)" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />}
            </>
          )}
          {[0.5].map((f) => <line key={`h${f}`} x1={0} x2={W} y1={H * f} y2={H * f} stroke="var(--color-line-hot)" strokeDasharray="4 4" strokeWidth={1} vectorEffect="non-scaling-stroke" />)}
          {hover !== null && <line x1={(hover / (pts.length - 1)) * W} x2={(hover / (pts.length - 1)) * W} y1={0} y2={H} stroke="var(--color-line-hot)" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
        </svg>
        {hover !== null && pts[hover] && (
          <div className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 whitespace-nowrap rounded-md border border-line bg-panel px-2 py-1 text-[11px] shadow-lg" style={{ left: `${(hover / (pts.length - 1)) * 100}%` }} role="status">
            <span className="text-dim">{fmt(pts[hover].at)}</span> · <span className="font-mono text-ink">{pts[hover].requests}</span> req · <span className="font-mono text-ink">{pts[hover].errors}</span> err{pts[hover].refused ? <> · <span className="font-mono text-ink">{pts[hover].refused}</span> refused</> : null}
          </div>
        )}
        {pts.length > 1 && (
          <div className="mt-1 flex justify-between text-[11px] text-faint" aria-hidden>
            <span>{fmt(pts[0]!.at)}</span><span>{fmt(pts[Math.floor(pts.length / 2)]!.at)}</span><span>{live ? 'now' : fmt(pts.at(-1)!.at)}</span>
          </div>
        )}
      </div>
      </div>
      <div className="mt-2 flex items-center gap-4 text-xs text-dim">
        <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 rounded bg-accent" aria-hidden />requests stored</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 rounded bg-bad" aria-hidden />error answers (4xx/5xx)</span>
        {!total && live && <span className="ml-auto text-faint">Quiet. Turn on your proxy&apos;s live sync (Caido, Burp extension or ZAP) and browse: the line moves as requests arrive.</span>}
      </div>
        </>
      )}
    </section>
  );
}

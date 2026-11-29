import { useQuery } from '@tanstack/react-query';
import { ArrowDownRight, ArrowUpRight, Gauge } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, type VitalKey, type Vitals as VitalsData, type VitalsWindow } from '../lib/api';
import { fmtInt } from '../lib/format';
import { cn, Segmented } from './ui';

/*
 * Vitals, laid out like a task manager's performance tab: one tile per
 * signal down the side, each with its own small line, and the chosen one
 * drawn large beside them. Each tile compares with the same window before
 * it. One series per chart, so no legend: the tile names it.
 */

interface Def {
  key: VitalKey;
  label: string;
  color: string;
  /** What the number means, under the big chart. */
  means: string;
  unit?: string;
  /** Where to act on it. */
  to: string;
  toLabel: string;
}

const DEFS: Def[] = [
  { key: 'requests', label: 'Requests stored', color: 'var(--color-accent)', means: 'In-scope requests that reached this workspace from imports and proxy sync, already redacted.', to: 'traffic', toLabel: 'Open Traffic' },
  { key: 'errors', label: 'Error answers', color: 'var(--color-bad)', means: 'Requests the app answered with 4xx or 5xx. A rising share often means a broken flow or a changed API.', to: 'traffic?status=4xx', toLabel: 'See the errors' },
  { key: 'authFail', label: 'Sign-in failures', color: 'var(--color-warn)', means: 'Answers 401 and 403. A sudden climb usually means a test session expired: refresh the account and carry on.', to: 'traffic?status=401', toLabel: 'See them' },
  { key: 'latencyMs', label: 'Response time', color: 'var(--color-steel)', unit: 'ms', means: 'Median time the app took to answer. Useful for QA: a jump after a release is worth a look.', to: 'traffic', toLabel: 'Open Traffic' },
  { key: 'endpoints', label: 'New endpoints', color: 'var(--color-cyan)', means: 'Method + host + path templates, by when they first appear in captured traffic.', to: 'endpoints', toLabel: 'Open Endpoints' },
  { key: 'ideas', label: 'New ideas', color: 'var(--color-violet)', means: 'Ideas to verify, from you, a teammate or the local model.', to: 'findings', toLabel: 'Open Findings' },
  { key: 'confirmed', label: 'Confirmed findings', color: 'var(--color-rose)', means: 'Ideas someone reproduced and confirmed with notes.', to: 'findings?view=list', toLabel: 'Open Findings' },
  { key: 'tested', label: 'Endpoints tested', color: 'var(--color-good)', means: 'Endpoints marked tested: how fast the work is moving through the surface.', to: 'test-next', toLabel: 'Test next' },
  { key: 'refused', label: 'Refused', color: 'var(--color-faint)', means: 'Out-of-scope requests counted and dropped before storage.', to: 'discovery', toLabel: 'Open Discovery' },
];

const WINDOWS: { v: VitalsWindow; l: string; long: string }[] = [
  { v: '24h', l: '24 h', long: 'previous 24 hours' },
  { v: '7d', l: '7 days', long: 'previous 7 days' },
  { v: '30d', l: '30 days', long: 'previous 30 days' },
];

const fmtVal = (d: Def, v: number | null) => (v === null ? '–' : d.unit ? `${fmtInt(v)} ${d.unit}` : fmtInt(v));

function series(data: VitalsData | undefined, key: VitalKey) {
  return (data?.buckets ?? []).map((b) => b[key]);
}

/** Change against the window before, as a short label; null when there is nothing to compare. */
export function change(now: number | null, before: number | null): { pct: number; text: string } | null {
  if (now === null || before === null) return null;
  if (before === 0) return now === 0 ? null : { pct: 100, text: 'new' };
  const pct = Math.round(((now - before) / before) * 100);
  return { pct, text: pct === 0 ? 'same' : `${pct > 0 ? '+' : ''}${pct}%` };
}

function Spark({ vals, color, w = 120, h = 28 }: { vals: (number | null)[]; color: string; w?: number; h?: number }) {
  const nums = vals.map((v) => v ?? 0);
  const max = Math.max(1, ...nums);
  const d = nums.map((v, i) => `${i ? 'L' : 'M'}${((i / Math.max(1, nums.length - 1)) * w).toFixed(1)},${(h - 2 - (v / max) * (h - 5)).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="h-7 w-full" aria-hidden>
      {nums.length > 1 && <><path d={`${d} L${w},${h} L0,${h} Z`} fill={color} opacity={0.12} /><path d={d} fill="none" stroke={color} strokeWidth={1.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" /></>}
    </svg>
  );
}

const W = 640;
const H = 180;

function BigChart({ data, def }: { data: VitalsData; def: Def }) {
  const [hover, setHover] = useState<number | null>(null);
  const vals = series(data, def.key);
  const nums = vals.map((v) => v ?? 0);
  const max = Math.max(def.unit ? 10 : 4, ...nums);
  const x = (i: number) => (i / Math.max(1, nums.length - 1)) * W;
  const y = (v: number) => H - 6 - (v / max) * (H - 18);
  const d = nums.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const day = data.bucketMs >= 86_400_000;
  const fmt = (iso: string) => new Date(iso).toLocaleString(undefined, day ? { month: 'short', day: 'numeric' } : { weekday: data.window === '7d' ? 'short' : undefined, hour: '2-digit', minute: '2-digit' });
  return (
    <div className="relative" onMouseLeave={() => setHover(null)}>
      <div className="pointer-events-none absolute right-0 top-0 font-mono text-[10px] text-faint" aria-hidden>{fmtVal(def, max)}</div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-64 w-full" role="img" aria-label={`${def.label} over the last ${WINDOWS.find((w) => w.v === data.window)!.l}`}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setHover(Math.max(0, Math.min(nums.length - 1, Math.round(((e.clientX - r.left) / r.width) * (nums.length - 1)))));
        }}>
        {[0.25, 0.5, 0.75].map((f) => <line key={f} x1={0} x2={W} y1={H * f} y2={H * f} stroke="var(--color-line)" strokeWidth={1} vectorEffect="non-scaling-stroke" />)}
        {Array.from({ length: 9 }, (_, i) => <line key={i} x1={(W / 10) * (i + 1)} x2={(W / 10) * (i + 1)} y1={0} y2={H} stroke="var(--color-line)" strokeWidth={1} vectorEffect="non-scaling-stroke" />)}
        <line x1={0} x2={W} y1={H - 0.5} y2={H - 0.5} stroke="var(--color-line-hot)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        {nums.length > 1 && <><path d={`${d} L${W},${H} L0,${H} Z`} fill={def.color} opacity={0.14} /><path d={d} fill="none" stroke={def.color} strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" /></>}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={0} y2={H} stroke="var(--color-line-hot)" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
      </svg>
      {hover !== null && data.buckets[hover] && (
        <>
          <span className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-panel" style={{ left: `${(hover / Math.max(1, nums.length - 1)) * 100}%`, top: `${(y(nums[hover]!) / H) * 100}%`, background: def.color }} aria-hidden />
          <div className="pointer-events-none absolute top-1 z-10 -translate-x-1/2 whitespace-nowrap rounded-md border border-line bg-panel px-2 py-1 text-[11px] shadow-lg" style={{ left: `${Math.min(88, Math.max(12, (hover / Math.max(1, nums.length - 1)) * 100))}%` }} role="status">
            <span className="text-dim">{fmt(data.buckets[hover].at)}</span> · <span className="font-mono font-medium text-ink">{fmtVal(def, vals[hover] ?? null)}</span>
          </div>
        </>
      )}
      <div className="mt-1 flex justify-between text-[10px] text-faint" aria-hidden>
        <span>{data.buckets[0] && fmt(data.buckets[0].at)}</span>
        <span>{data.buckets[Math.floor(data.buckets.length / 2)] && fmt(data.buckets[Math.floor(data.buckets.length / 2)]!.at)}</span>
        <span>now</span>
      </div>
      <ul className="sr-only" aria-label={`${def.label}, values`}>
        {data.buckets.map((b) => <li key={b.at}>{fmt(b.at)}: {fmtVal(def, b[def.key])}</li>)}
      </ul>
    </div>
  );
}

/** A short plain sentence when a signal moved enough to matter, so nobody has to read the chart to notice. */
export function vitalNotes(v: VitalsData): { key: VitalKey; text: string }[] {
  const out: { key: VitalKey; text: string }[] = [];
  const t = v.totals;
  const p = v.previous;
  const tail = v.buckets.slice(-Math.max(2, Math.round(v.buckets.length / 8)));
  const recentAuth = tail.reduce((n, b) => n + (b.authFail ?? 0), 0);
  const recentReq = tail.reduce((n, b) => n + (b.requests ?? 0), 0);
  if (recentReq >= 10 && recentAuth / recentReq >= 0.3) out.push({ key: 'authFail', text: `${Math.round((recentAuth / recentReq) * 100)}% of the latest requests were refused with 401/403. A test session has probably expired.` });
  if ((t.requests ?? 0) >= 20 && (t.errors ?? 0) / (t.requests ?? 1) >= 0.4) out.push({ key: 'errors', text: `${Math.round(((t.errors ?? 0) / (t.requests ?? 1)) * 100)}% of requests got an error answer in this window.` });
  if (t.latencyMs !== null && p.latencyMs !== null && p.latencyMs >= 20 && t.latencyMs >= p.latencyMs * 1.5) out.push({ key: 'latencyMs', text: `Responses are slower: median ${t.latencyMs} ms against ${p.latencyMs} ms before.` });
  if ((t.endpoints ?? 0) >= 5 && (p.endpoints ?? 0) === 0 && (p.requests ?? 0) > 0) out.push({ key: 'endpoints', text: `${t.endpoints} new endpoints appeared after a quiet window: new features, or a new area of the app.` });
  return out;
}

export function Vitals({ programId, className }: { programId: string; className?: string }) {
  const [win, setWin] = useState<VitalsWindow>(() => {
    try {
      const v = localStorage.getItem('scopelace.vitals-window');
      return v === '24h' || v === '30d' ? v : '7d';
    } catch {
      return '7d';
    }
  });
  const [pick, setPick] = useState<VitalKey>('requests');
  const q = useQuery({ queryKey: ['program', programId, 'vitals', win], queryFn: () => api.vitals(programId, win), refetchInterval: win === '24h' ? 30_000 : 120_000 });
  const choose = (w: VitalsWindow) => {
    setWin(w);
    try {
      localStorage.setItem('scopelace.vitals-window', w);
    } catch {
      // not remembered
    }
  };
  const def = DEFS.find((d) => d.key === pick)!;
  const long = WINDOWS.find((w) => w.v === win)!.long;
  const notes = q.data ? vitalNotes(q.data) : [];
  return (
    <section aria-label="Vitals" className={cn('hud p-0', className)}>
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-2.5">
        <span className="inline-flex items-center gap-2 text-xs font-medium text-ink"><Gauge className="h-3.5 w-3.5 text-dim" aria-hidden /> Vitals</span>
        <span className="text-xs text-faint">each compared with the {long}</span>
        <Segmented label="Vitals window" hideLabel className="ml-auto" value={win} onChange={choose} options={WINDOWS.map((w) => ({ value: w.v, label: w.l }))} />
      </div>
      <div className="grid md:grid-cols-[minmax(13rem,17rem)_1fr]">
        <div role="radiogroup" aria-label="Signal" className="grid grid-cols-2 border-line sm:grid-cols-3 md:block md:border-r">
          {DEFS.map((d) => {
            const now = q.data?.totals[d.key] ?? null;
            const c = change(now, q.data?.previous[d.key] ?? null);
            const flagged = notes.some((n) => n.key === d.key);
            return (
              <button key={d.key} type="button" role="radio" aria-checked={pick === d.key} onClick={() => setPick(d.key)}
                className={cn('relative grid w-full grid-cols-[1fr_4.5rem] items-center gap-x-2 border-b border-line px-3 py-1.5 text-left hover:bg-raised', pick === d.key && 'bg-raised')}>
                {pick === d.key && <span className="absolute inset-y-0 left-0 w-0.5" style={{ background: d.color }} aria-hidden />}
                <span className="min-w-0">
                  <span className="block truncate text-[11px] text-dim">{d.label}{flagged && <span className="ml-1 text-warn" title="Worth a look">●</span>}</span>
                  <span className="flex items-baseline gap-1.5">
                    <span className="font-mono text-sm font-semibold tabular-nums text-ink">{q.data ? fmtVal(d, now) : '…'}</span>
                    {c && (
                      <span className="inline-flex items-center text-[10px] text-faint" title={`Against the ${long}`}>
                        {c.pct > 0 ? <ArrowUpRight className="h-3 w-3" aria-hidden /> : c.pct < 0 ? <ArrowDownRight className="h-3 w-3" aria-hidden /> : null}{c.text}
                      </span>
                    )}
                  </span>
                </span>
                <Spark vals={series(q.data, d.key)} color={d.color} />
              </button>
            );
          })}
        </div>
        <div className="min-w-0 px-4 py-3">
          <div className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h3 className="text-sm font-semibold text-ink">{def.label}</h3>
            <span className="font-mono text-lg font-semibold tabular-nums text-ink">{q.data ? fmtVal(def, q.data.totals[def.key]) : '…'}</span>
            {q.data && <span className="text-xs text-faint">{def.key === 'latencyMs' ? 'median' : 'total'} · before: {fmtVal(def, q.data.previous[def.key])}</span>}
            <Link to={`/p/${programId}/${def.to}`} className="ml-auto text-xs text-accent hover:underline">{def.toLabel} →</Link>
          </div>
          {q.data ? <BigChart data={q.data} def={def} /> : <div className="h-64 animate-pulse rounded bg-raised/50 motion-reduce:animate-none" />}
          <p className="mt-2 text-xs text-dim">{def.means}</p>
          {notes.length > 0 && (
            <ul className="mt-2 space-y-1" aria-label="Worth a look">
              {notes.map((n) => (
                <li key={n.key} className="flex gap-2 rounded-md border border-warn/40 bg-warn/10 px-2 py-1 text-xs text-ink">
                  <button type="button" className="text-left hover:underline" onClick={() => setPick(n.key)}>{n.text}</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

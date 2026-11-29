import { ArrowRight } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { cn } from './ui';

/*
 * Small charts shared by Traffic, Bounties and the programs dashboard.
 * Thin marks with rounded data ends, a 2px surface gap between fills, a
 * recessive baseline, a hover tooltip on every mark, and the numbers in a
 * screen-reader table, so nothing is told by colour alone.
 */

export interface BarPoint {
  key: string;
  /** Axis label (shown for the first, last and every few in between). */
  label: string;
  value: number;
  /** Tooltip text; defaults to "label: value". */
  tip?: string;
}

/** Round a maximum up to a readable axis value (1, 2, 5 × 10^n). */
export function niceMax(v: number) {
  if (v <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  return ([1, 2, 5, 10].find((m) => m * p >= v) ?? 10) * p;
}

/**
 * Bars over time or over categories on a shared baseline, with a y axis.
 * With `part`, the bottom of each bar is a second series (for example the
 * error answers among the requests), named in a legend.
 */
export function Columns({ data, height = 160, label, format = String, color = 'var(--color-accent)', onPick, part }: { data: BarPoint[]; height?: number; label: string; format?: (n: number) => string; color?: string; onPick?: (p: BarPoint) => void; part?: { label: string; color: string; values: number[]; restLabel: string } }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = niceMax(Math.max(1, ...data.map((d) => d.value)));
  const every = Math.max(1, Math.ceil(data.length / 8));
  return (
    <figure className="relative" aria-label={label}>
      {part && (
        <div className="mb-2 flex gap-4 text-xs text-dim">
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[2px]" style={{ background: color }} aria-hidden />{part.restLabel}</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[2px]" style={{ background: part.color }} aria-hidden />{part.label}</span>
        </div>
      )}
      <div className="flex">
        <div className="relative w-9 shrink-0 text-right font-mono text-[11px] text-faint" style={{ height }} aria-hidden>
          {[1, 0.5, 0].map((f) => <span key={f} className="absolute right-1.5 -translate-y-1/2" style={{ top: `${(1 - f) * 100}%` }}>{format(Math.round(max * f))}</span>)}
        </div>
        <div className="relative min-w-0 flex-1">
          {[0, 0.5].map((f) => <span key={f} className="pointer-events-none absolute inset-x-0 border-t border-dashed border-line" style={{ top: `${f * 100}%` }} aria-hidden />)}
          <div className="relative flex items-end gap-[2px] border-b border-line-hot" style={{ height }} onMouseLeave={() => setHover(null)}>
            {data.map((d, i) => {
              const sub = part?.values[i] ?? 0;
              return (
                <button
                  key={d.key}
                  type="button"
                  tabIndex={onPick ? 0 : -1}
                  onMouseEnter={() => setHover(i)}
                  onFocus={() => setHover(i)}
                  onClick={() => onPick?.(d)}
                  aria-label={d.tip ?? `${d.label}: ${format(d.value)}`}
                  className={cn('group relative flex h-full min-w-0 flex-1 flex-col justify-end', onPick ? 'cursor-pointer' : 'cursor-default', hover === i && 'bg-raised/60')}
                >
                  <span className="flex w-full flex-col overflow-hidden rounded-t-[4px] transition-opacity" style={{ height: d.value ? `${Math.max(2, (d.value / max) * 100)}%` : 0, opacity: hover === null || hover === i ? 1 : 0.55 }}>
                    <span className="block w-full flex-1" style={{ background: color }} />
                    {sub > 0 && <span className="block w-full" style={{ height: `${(sub / d.value) * 100}%`, background: part!.color }} />}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="mt-1.5 flex gap-[2px] text-[11px] text-faint" aria-hidden>
            {data.map((d, i) => (
              <span key={d.key} className="min-w-0 flex-1 overflow-visible whitespace-nowrap text-center">{i % every === 0 || i === data.length - 1 ? d.label : ''}</span>
            ))}
          </div>
          {hover !== null && data[hover] && (
            <div className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md border border-line bg-panel px-2.5 py-1.5 text-xs text-ink shadow-lg" style={{ left: `${Math.min(90, Math.max(10, ((hover + 0.5) / data.length) * 100))}%` }} role="status">
              {data[hover].tip ?? <><span className="text-dim">{data[hover].label}</span> <span className="font-mono font-medium">{format(data[hover].value)}</span></>}
            </div>
          )}
        </div>
      </div>
      <ul className="sr-only" aria-label={`${label}, values`}>
        {data.map((d) => <li key={d.key}>{d.label}: {format(d.value)}</li>)}
      </ul>
    </figure>
  );
}

export interface Part {
  key: string;
  label: string;
  value: number;
  color: string;
}

/** Parts of one whole as a single horizontal bar, with a legend that carries the numbers. */
export function SplitBar({ parts, label, onPick, active }: { parts: Part[]; label: string; onPick?: (p: Part) => void; active?: string | null }) {
  const total = parts.reduce((n, p) => n + p.value, 0);
  const shown = parts.filter((p) => p.value > 0);
  const [hover, setHover] = useState<string | null>(null);
  return (
    <figure aria-label={label}>
      <div className="flex h-4 gap-[2px] overflow-hidden rounded-[4px] bg-raised" onMouseLeave={() => setHover(null)}>
        {shown.map((p) => (
          <span
            key={p.key}
            title={`${p.label}: ${p.value} (${Math.round((p.value / total) * 100)}%)`}
            onMouseEnter={() => setHover(p.key)}
            className="h-full transition-opacity"
            style={{ width: `${(p.value / total) * 100}%`, background: p.color, opacity: (hover ?? active) && (hover ?? active) !== p.key ? 0.4 : 1 }}
          />
        ))}
      </div>
      <figcaption className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {shown.map((p) => {
          const body = (
            <>
              <span className="h-2.5 w-2.5 shrink-0 rounded-[2px]" style={{ background: p.color }} aria-hidden />
              <span className="text-dim">{p.label}</span>
              <span className="font-mono text-ink">{p.value}</span>
            </>
          );
          return onPick ? (
            <button key={p.key} type="button" aria-pressed={active === p.key} onMouseEnter={() => setHover(p.key)} onMouseLeave={() => setHover(null)} onClick={() => onPick(p)} className={cn('inline-flex items-center gap-1.5 rounded px-1 hover:bg-raised', active === p.key && 'bg-raised ring-1 ring-line-hot')}>{body}</button>
          ) : (
            <span key={p.key} className="inline-flex items-center gap-1.5">{body}</span>
          );
        })}
        {!shown.length && <span className="text-faint">Nothing yet</span>}
      </figcaption>
    </figure>
  );
}

/** Parts of a whole as a ring, the total in the middle, a legend with counts and shares. */
export function Donut({ parts, label, center, onPick, active }: { parts: Part[]; label: string; center: string; onPick?: (p: Part) => void; active?: string | null }) {
  const [hover, setHover] = useState<string | null>(null);
  const total = parts.reduce((n, p) => n + p.value, 0);
  const shown = parts.filter((p) => p.value > 0);
  const R = 42;
  const C = 2 * Math.PI * R;
  const gap = shown.length > 1 ? 1.5 : 0;
  let at = 0;
  const lit = hover ?? active;
  return (
    <figure aria-label={label} className="flex flex-wrap items-center gap-5">
      <svg viewBox="0 0 100 100" className="h-36 w-36 shrink-0 -rotate-90" role="img" aria-label={`${label}: ${shown.map((p) => `${p.label} ${p.value}`).join(', ')}`}>
        <circle cx={50} cy={50} r={R} fill="none" stroke="var(--color-raised)" strokeWidth={12} />
        {shown.map((p) => {
          const len = (p.value / Math.max(1, total)) * C;
          const el = <circle key={p.key} cx={50} cy={50} r={R} fill="none" stroke={p.color} strokeWidth={lit === p.key ? 15 : 12} strokeDasharray={`${Math.max(0.5, len - gap)} ${C}`} strokeDashoffset={-at} opacity={lit && lit !== p.key ? 0.4 : 1} onMouseEnter={() => setHover(p.key)} onMouseLeave={() => setHover(null)} className="transition-all" />;
          at += len;
          return el;
        })}
        <text x={50} y={50} transform="rotate(90 50 50)" textAnchor="middle" dominantBaseline="central" className="fill-ink font-mono" fontSize={15} fontWeight={600}>{center}</text>
      </svg>
      <ul className="min-w-[11rem] flex-1 space-y-1" aria-label={`${label}, values`}>
        {shown.map((p) => {
          const body = (
            <>
              <span className="h-3 w-3 shrink-0 rounded-[3px]" style={{ background: p.color }} aria-hidden />
              <span className="min-w-0 flex-1 truncate text-sm text-dim">{p.label}</span>
              <span className="font-mono text-sm text-ink">{p.value.toLocaleString()}</span>
              <span className="w-10 text-right font-mono text-xs text-faint">{Math.round((p.value / Math.max(1, total)) * 100)}%</span>
            </>
          );
          return (
            <li key={p.key}>
              {onPick ? (
                <button type="button" aria-pressed={active === p.key} onMouseEnter={() => setHover(p.key)} onMouseLeave={() => setHover(null)} onClick={() => onPick(p)} className={cn('flex w-full items-center gap-2 rounded px-1.5 py-1 text-left hover:bg-raised', active === p.key && 'bg-raised ring-1 ring-line-hot')}>{body}</button>
              ) : (
                <div className="flex items-center gap-2 px-1.5 py-1">{body}</div>
              )}
            </li>
          );
        })}
        {!shown.length && <li className="text-sm text-faint">Nothing yet</li>}
      </ul>
    </figure>
  );
}

/** Ranked horizontal bars with the count and share on each row. */
export function HBars({ rows, label, onPick, active, mono }: { rows: Part[]; label: string; onPick?: (p: Part) => void; active?: string | null; mono?: boolean }) {
  const total = rows.reduce((n, p) => n + p.value, 0);
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-2" aria-label={label}>
      {rows.map((r) => {
        const body = (
          <>
            <span className="flex items-baseline gap-2 text-sm">
              <span className={cn('min-w-0 flex-1 truncate text-dim', mono && 'font-mono text-xs')}>{r.label}</span>
              <span className="font-mono text-ink">{r.value.toLocaleString()}</span>
              <span className="w-10 text-right font-mono text-xs text-faint">{Math.round((r.value / Math.max(1, total)) * 100)}%</span>
            </span>
            <span className="mt-1 block h-2.5 rounded-[4px] bg-raised"><span className="block h-full rounded-[4px]" style={{ width: `${Math.max(1.5, (r.value / max) * 100)}%`, background: r.color }} /></span>
          </>
        );
        return (
          <li key={r.key}>
            {onPick ? <button type="button" aria-pressed={active === r.key} onClick={() => onPick(r)} className={cn('w-full rounded px-1.5 py-1 text-left hover:bg-raised', active === r.key && 'bg-raised ring-1 ring-line-hot')}>{body}</button> : <div className="px-1.5 py-1">{body}</div>}
          </li>
        );
      })}
    </ul>
  );
}

/** A labelled number for a chart card's corner. */
export function Figure({ label, value, hint, tone }: { label: string; value: string; hint?: string | undefined; tone?: 'good' | 'warn' | 'bad' | undefined }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-faint">{label}</div>
      <div className={cn('font-mono text-2xl font-semibold tabular-nums', tone === 'good' ? 'text-good' : tone === 'warn' ? 'text-warn' : tone === 'bad' ? 'text-bad' : 'text-ink')}>{value}</div>
      {hint && <div className="text-xs text-faint">{hint}</div>}
    </div>
  );
}

/* ---------- chart cards (visual direction V2) ---------- */

/**
 * A chart in a card: an uppercase title with its icon, a "view more" link to
 * the work view, the chart, and an optional footer of up to three figures
 * (label, value, what the value counts).
 */
export function ChartCard({ title, icon: Icon, more, footer, children, className, label }: {
  title: string;
  icon?: React.ComponentType<{ className?: string }>;
  more?: { to: string; label?: string };
  footer?: { label: string; value: string; note?: string; tone?: 'warn' | 'bad' | 'good' }[];
  children: React.ReactNode;
  className?: string;
  label?: string;
}) {
  return (
    <section aria-label={label ?? title} className={cn('hud flex flex-col px-5 py-4', className)}>
      <header className="mb-4 flex items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-ink">
          {Icon && <Icon className="h-4 w-4 text-dim" />}
          {title}
        </h3>
        {more && <Link to={more.to} className="inline-flex shrink-0 items-center gap-1 text-xs text-dim hover:text-accent">{more.label ?? 'View more'} <ArrowRight className="h-3 w-3" aria-hidden /></Link>}
      </header>
      <div className="flex-1">{children}</div>
      {footer && footer.length > 0 && (
        <dl className="mt-4 grid divide-x divide-line rounded-lg border border-line" style={{ gridTemplateColumns: `repeat(${footer.length}, minmax(0, 1fr))` }}>
          {footer.map((f) => (
            <div key={f.label} className="min-w-0 px-3 py-2.5">
              <dt className="truncate text-[10px] font-semibold uppercase tracking-[0.12em] text-faint">{f.label}</dt>
              <dd className={cn('mt-0.5 truncate font-mono text-lg', f.tone === 'warn' ? 'text-warn' : f.tone === 'bad' ? 'text-bad' : f.tone === 'good' ? 'text-good' : 'text-ink')}>{f.value}</dd>
              {f.note && <dd className="truncate text-[11px] text-faint">{f.note}</dd>}
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

/** A numbered ranking: position, name, count, share; the leader is highlighted. Rows can filter. */
export function RankedList({ rows, label, onPick, active, mono }: { rows: Part[]; label: string; onPick?: (p: Part) => void; active?: string | null; mono?: boolean }) {
  const total = rows.reduce((n, p) => n + p.value, 0);
  return (
    <ol className="space-y-1" aria-label={label}>
      {rows.map((r, i) => {
        const share = (r.value / Math.max(1, total)) * 100;
        const body = (
          <>
            <span className="w-4 shrink-0 text-right font-mono text-[11px] text-faint">{i + 1}</span>
            <span className="h-6 w-0.5 shrink-0 rounded-full" style={{ background: r.color, opacity: i === 0 ? 1 : 0.45 }} aria-hidden />
            <span className={cn('min-w-0 flex-1 truncate text-sm', i === 0 ? 'text-ink' : 'text-dim', mono && 'font-mono text-xs')}>{r.label}</span>
            <span className="font-mono text-sm text-ink">{r.value.toLocaleString()}</span>
            <span className="w-10 text-right font-mono text-xs text-faint">{share < 1 && share > 0 ? '<1' : Math.round(share)}%</span>
          </>
        );
        const cls = cn('flex w-full items-center gap-2.5 rounded-md px-2 py-1 text-left', i === 0 && 'bg-raised', active === r.key && 'ring-1 ring-accent/60');
        return <li key={r.key}>{onPick ? <button type="button" aria-pressed={active === r.key} onClick={() => onPick(r)} className={cn(cls, 'hover:bg-raised')}>{body}</button> : <div className={cls}>{body}</div>}</li>;
      })}
      {!rows.length && <li className="text-sm text-faint">Nothing yet</li>}
    </ol>
  );
}

/** A histogram of values with the median marked; bins are labelled on the axis. */
export function Histogram({ values, bins = 16, label, unit, color = 'var(--color-accent)' }: { values: number[]; bins?: number; label: string; unit: string; color?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  if (!values.length) return <p className="text-sm text-faint">Nothing yet</p>;
  const sorted = [...values].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]!;
  // Cut the long tail at the 95th percentile so the bulk stays readable.
  const top = Math.max(1, p95);
  const width = top / bins;
  const counts = Array.from({ length: bins }, () => 0);
  for (const v of values) counts[Math.min(bins - 1, Math.floor(v / width))]!++;
  const max = Math.max(1, ...counts);
  const medX = Math.min(100, (median / top) * 100);
  return (
    <figure aria-label={label}>
      <div className="relative h-32" onMouseLeave={() => setHover(null)}>
        <div className="absolute inset-0 flex items-end gap-[2px]" role="img" aria-label={`${label}: median ${Math.round(median)} ${unit}, 95th percentile ${Math.round(p95)} ${unit}`}>
          {counts.map((c, i) => (
            <span key={i} onMouseEnter={() => setHover(i)} className="flex-1 rounded-t-[3px]" style={{ height: `${Math.max(c ? 4 : 1, (c / max) * 100)}%`, background: color, opacity: hover === null || hover === i ? (c ? 0.85 : 0.2) : 0.35 }} />
          ))}
        </div>
        <div className="pointer-events-none absolute inset-y-0 border-l border-dashed border-ink/60" style={{ left: `${medX}%` }}>
          <span className="absolute -top-1 left-1.5 whitespace-nowrap font-mono text-[11px] text-ink">Median {Math.round(median)} {unit}</span>
        </div>
        {hover !== null && (
          <span className="pointer-events-none absolute right-0 top-4 rounded-md border border-line bg-panel px-2 py-1 text-[11px] text-dim shadow-lg" role="status">
            {Math.round(hover * width)}–{Math.round((hover + 1) * width)} {unit}: <span className="font-mono text-ink">{counts[hover]}</span>
          </span>
        )}
      </div>
      <figcaption className="mt-1.5 flex justify-between border-t border-line pt-1 font-mono text-[11px] text-faint">
        <span>0</span><span>{Math.round(top / 2)}</span><span>{Math.round(top)}{values.some((v) => v > top) ? '+' : ''} {unit}</span>
      </figcaption>
    </figure>
  );
}

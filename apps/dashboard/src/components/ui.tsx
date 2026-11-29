import { Check, ClipboardCopy } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { NAV, navItem, QA_LABEL, TAB_GROUPS } from './nav';

export const cn = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

export function Panel({ title, action, children, className }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('hud min-w-0', className)}>
      {title && (
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold text-ink">{title}</h2>
          {action}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

/** Help topic for each program page (the first path segment after /p/:programId/). */
const HELP_FOR: Record<string, string> = {
  overview: 'overview', traffic: 'traffic', endpoints: 'traffic', map: 'api-map', surface: 'surface', relations: 'relations',
  operations: 'operations', ai: 'ai', findings: 'findings', leads: 'leads', coverage: 'coverage', report: 'report', scorecard: 'scorecard',
  import: 'import', scope: 'scope', audit: 'settings', notifications: 'notifications', settings: 'settings',
  journal: 'journal', discovery: 'discovery', tracking: 'tracking', 'test-next': 'test-next', access: 'access', compare: 'compare', rules: 'rules',
};

function HelpLink({ topic }: { topic?: string | undefined }) {
  const { programId } = useParams();
  const { pathname } = useLocation();
  const page = pathname.split('/')[3] ?? '';
  const id = topic ?? HELP_FOR[page];
  if (!programId || !id || page === 'help') return null;
  return (
    <Link to={`/p/${programId}/help#${id}`} title="Help for this page" aria-label="Help for this page" className="ml-2 inline-flex h-5 w-5 items-center justify-center rounded-full border border-line align-middle text-[11px] font-semibold text-dim hover:border-accent hover:text-accent">
      ?
    </Link>
  );
}

/** `eyebrow` is accepted for older callers; the top bar's breadcrumb now names the place. */
export function PageHeader({ title, subtitle, action, help }: { title: string; subtitle?: ReactNode; action?: ReactNode; eyebrow?: string; help?: string }) {
  const { pathname, search } = useLocation();
  const page = pathname.split('/')[3] ?? '';
  const programId = pathname.split('/')[2] ?? '';
  // Security-only pages (OAST callbacks) leave the tabs of a program set up for QA alone.
  const programs = useQuery({ queryKey: ['programs'], queryFn: api.programs, enabled: pathname.startsWith('/p/') });
  const qaOnly = programs.data?.find((p) => p.id === programId)?.scope.focus === 'qa';
  const securityOnly = new Set(NAV.flatMap((g) => g.items).filter((i) => i.securityOnly).map((i) => i.to));
  // QA mode: a page titled with its sidebar name (Traffic, Endpoint queue) takes the QA name (Requests, Endpoints to test).
  const entry = navItem(page);
  const qaTitle = qaOnly && entry && entry.label === title ? QA_LABEL[page] : undefined;
  // A page drawn as a view of another (the Map's tree) lights that page's tab.
  const here = entry?.inPage && entry.tabOf ? entry.tabOf : page;
  // The focused endpoint stays when you switch tab (the Map and Relationships share it).
  const focus = new URLSearchParams(search).get('focus');
  const focusQuery = focus ? `?focus=${encodeURIComponent(focus)}` : '';
  const tabs = TAB_GROUPS.find((t) => t.some((x) => x.to === here))?.filter((t) => !(qaOnly && securityOnly.has(t.to) && t.to !== here));
  // On a narrow screen the tab row scrolls: keep the current tab in view instead of cut at the edge.
  const tabRow = useRef<HTMLElement>(null);
  useEffect(() => {
    const row = tabRow.current;
    const cur = row?.querySelector<HTMLElement>('[aria-current="page"]');
    if (row && cur && (cur.offsetLeft + cur.offsetWidth > row.scrollLeft + row.clientWidth || cur.offsetLeft < row.scrollLeft)) row.scrollLeft = cur.offsetLeft - 16;
  }, [here]);
  return (
    <div className="mb-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center">
            <h1 className="text-[26px] font-semibold leading-tight tracking-tight text-ink">{qaTitle ?? title}</h1>
            <HelpLink topic={help} />
          </div>
          {subtitle && <Subtitle text={subtitle} />}
        </div>
        {action}
      </div>
      {tabs && pathname.startsWith('/p/') && (
        <nav ref={tabRow} className="mt-4 flex gap-1 overflow-x-auto border-b border-line [scrollbar-width:none]" aria-label={`${tabs[0]!.label} views`}>
          {tabs.map((t) => (
            <Link
              key={t.to}
              to={`/p/${programId}/${t.to}${focusQuery}`}
              aria-current={t.to === here ? 'page' : undefined}
              className={cn('-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-1.5 text-sm', t.to === here ? 'border-accent text-ink' : 'border-transparent text-dim hover:text-ink')}
            >
              {qaOnly ? QA_LABEL[t.to] ?? t.label : t.label}
            </Link>
          ))}
        </nav>
      )}
    </div>
  );
}

/** A page's description: the first sentence, the rest one click away, so pages open with their content, not a paragraph. */
function Subtitle({ text }: { text: ReactNode }) {
  const [open, setOpen] = useState(false);
  if (typeof text !== 'string') return <p className="mt-1.5 max-w-3xl text-sm text-dim">{text}</p>;
  const cut = text.search(/[.!?]\s+[A-Z]/);
  if (cut === -1 || text.length < 150) return <p className="mt-1.5 max-w-3xl text-sm text-dim">{text}</p>;
  return (
    <p className="mt-1.5 max-w-3xl text-sm text-dim">
      {open ? text : text.slice(0, cut + 1)}{' '}
      <button type="button" onClick={() => setOpen(!open)} className="text-xs text-accent hover:underline">{open ? 'Less' : 'More'}</button>
    </p>
  );
}

const STAT_TONE = { good: 'text-good', warn: 'text-warn', bad: 'text-bad', accent: 'text-ink' } as const;

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: keyof typeof STAT_TONE | undefined }) {
  return (
    <div className="hud overflow-hidden px-4 py-3.5" role="group" aria-label={label}>
      <div className="text-xs font-medium text-dim">{label}</div>
      <div className={cn('mt-2 text-[1.75rem] leading-none font-semibold tracking-tight tabular-nums', tone ? STAT_TONE[tone] : 'text-ink')}>{value}</div>
      {hint && <div className="mt-1.5 text-xs text-faint">{hint}</div>}
    </div>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-line-hot px-6 py-12 text-center">
      <div className="font-medium text-ink">{title}</div>
      {children && <div className="mx-auto mt-2 max-w-md text-sm text-dim">{children}</div>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

/** Placeholder lines while data loads, instead of an empty page. */
export function Skeleton({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <div className={cn('space-y-2.5', className)} aria-busy="true" aria-label="Loading">
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="sl-skeleton h-4" style={{ width: `${92 - ((i * 17) % 35)}%` }} />
      ))}
    </div>
  );
}

/** Colour per HTTP method, shared by badges, graph cards and charts. */
export const METHOD_COLOR: Record<string, string> = {
  GET: 'var(--color-m-get)',
  POST: 'var(--color-m-post)',
  PUT: 'var(--color-m-put)',
  PATCH: 'var(--color-m-patch)',
  DELETE: 'var(--color-m-delete)',
};

export function Method({ m }: { m: string }) {
  const color = METHOD_COLOR[m] ?? 'var(--color-dim)';
  return (
    <span
      className="inline-block min-w-14 rounded-sm border px-1.5 py-0.5 text-center font-mono text-[11px] font-semibold"
      style={{ color, borderColor: `color-mix(in oklab, ${color} 45%, transparent)`, background: `color-mix(in oklab, ${color} 8%, transparent)` }}
    >
      {m}
    </span>
  );
}

/** Severity as a chip: the first thing a reviewer scans for. */
const SEVERITY_CHIP: Record<string, string> = {
  critical: 'bg-bad text-base border-bad',
  high: 'bg-bad/15 text-bad border-bad/50',
  medium: 'bg-warn/15 text-warn border-warn/50',
  low: 'bg-info/12 text-info border-info/45',
  info: 'bg-raised text-dim border-line',
};

export function Severity({ s }: { s: string }) {
  return <span className={cn('inline-flex items-center rounded border px-1.5 py-px text-[11px] font-semibold uppercase tracking-wide', SEVERITY_CHIP[s] ?? SEVERITY_CHIP.info)}>{s}</span>;
}

export function StatusCode({ s }: { s: number }) {
  const tone = s >= 500 ? 'text-bad' : s >= 400 ? 'text-warn' : s >= 300 ? 'text-dim' : 'text-good';
  return <span className={cn('font-mono text-xs font-semibold tabular-nums', tone)}>{s}</span>;
}

/**
 * The one button. Tones: default (secondary), primary (the main action of a
 * view, one per view), danger, ghost (quiet, for toolbars). Sizes: md, sm.
 */
export function Button({ children, tone = 'default', size = 'md', ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'default' | 'primary' | 'danger' | 'ghost'; size?: 'sm' | 'md' }) {
  const styles = {
    default: 'border-line bg-raised text-ink shadow-sm hover:border-line-hot',
    primary: 'border-accent bg-accent text-on-accent shadow-sm hover:bg-accent-strong',
    danger: 'border-bad/60 bg-bad/10 text-bad hover:bg-bad/20',
    ghost: 'border-transparent bg-transparent text-dim hover:bg-raised hover:text-ink',
  }[tone];
  return (
    <button
      type="button"
      {...props}
      className={cn('inline-flex items-center gap-2 rounded-lg border font-medium transition disabled:cursor-not-allowed disabled:opacity-50', size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3 py-1.5 text-sm', styles, props.className)}
    >
      {children}
    </button>
  );
}

/** A pill that filters or toggles something on and off. */
export function Chip({ active, onClick, children, title, className }: { active: boolean; onClick: () => void; children: ReactNode; title?: string; className?: string }) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick} title={title} className={cn('inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition', active ? 'border-accent/60 bg-accent/10 text-ink' : 'border-line text-dim hover:border-line-hot hover:text-ink', className)}>
      {children}
    </button>
  );
}

/** A small button with only an icon; the label is for screen readers and the tooltip. */
export function IconButton({ label, onClick, children, tone = 'default', disabled }: { label: string; onClick: () => void; children: ReactNode; tone?: 'default' | 'danger'; disabled?: boolean }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled} className={cn('inline-grid h-6 w-6 shrink-0 place-items-center rounded-md text-faint transition disabled:opacity-40', tone === 'danger' ? 'hover:bg-bad/10 hover:text-bad' : 'hover:bg-raised hover:text-ink')}>
      {children}
    </button>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  const e = error as { message?: string; issues?: { path: string; message: string }[]; cancelled?: boolean };
  if (e.cancelled) return <div role="status" className="rounded-lg border border-line px-3 py-2 text-sm text-dim">{e.message}</div>;
  return (
    <div role="alert" className="rounded-lg border border-bad/40 bg-bad/10 px-3 py-2 text-sm text-bad">
      {e.message ?? 'Something went wrong'}
      {e.issues && e.issues.length > 0 && (
        <ul className="mt-1 list-disc pl-5 text-xs">
          {e.issues.map((i) => (
            <li key={`${i.path}:${i.message}`}>
              <span className="font-mono">{i.path || '(root)'}</span>: {i.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Bar({ parts }: { parts: { label: string; value: number; className?: string; color?: string }[] }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  if (total === 0) return <div className="h-2 rounded-full bg-raised" />;
  return (
    <div>
      <div className="flex h-2 gap-px overflow-hidden rounded-full bg-raised" role="img" aria-label={parts.map((p) => `${p.label}: ${p.value}`).join(', ')}>
        {parts.filter((p) => p.value > 0).map((p) => (
          <div key={p.label} className={p.className} style={{ width: `${(p.value / total) * 100}%`, ...(p.color && { background: p.color }) }} />
        ))}
      </div>
      <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-dim">
        {parts.map((p) => (
          <span key={p.label} className="inline-flex items-center gap-1.5">
            <span className={cn('inline-block h-2 w-2 rounded-full', p.className)} style={p.color ? { background: p.color } : undefined} />
            {p.label} <span className="font-mono tabular-nums text-ink">{p.value}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * A row of mutually exclusive choices that reads as one control: the label,
 * then the options in one rounded box, the chosen one lifted. Use for
 * "Size by", "Colour by", "View" and similar switches.
 */
export function Segmented<T extends string>({ label, hideLabel, value, options, onChange, className }: {
  label?: string;
  /** The label is for screen readers only (the context already says what it is). */
  hideLabel?: boolean;
  value: T;
  options: readonly { value: T; label: ReactNode; hint?: string; disabled?: boolean }[];
  onChange: (v: T) => void;
  className?: string;
}) {
  return (
    <div className={cn('inline-flex shrink-0 items-center gap-2 text-xs text-dim', className)}>
      {label && !hideLabel && <span>{label}</span>}
      <div className="inline-flex rounded-lg border border-line bg-panel p-0.5" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            title={o.hint}
            disabled={o.disabled}
            onClick={() => value !== o.value && onChange(o.value)}
            className={cn('rounded-md px-2.5 py-1 transition disabled:opacity-40', value === o.value ? 'bg-raised text-ink shadow-sm ring-1 ring-line-hot' : 'text-dim hover:text-ink')}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Copies text and says so for a moment. */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={() => void navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); })}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs text-dim hover:border-accent hover:text-ink"
    >
      {done ? <Check className="h-3.5 w-3.5 text-good" aria-hidden /> : <ClipboardCopy className="h-3.5 w-3.5" aria-hidden />}
      {done ? 'Copied' : label}
    </button>
  );
}

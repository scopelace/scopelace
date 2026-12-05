import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Crosshair, Grid3x3, Lightbulb, Radar } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { reasonsText, useQaMode } from './reason-chip';
import { api, insightApi, leadsApi, rulesApi, type EndpointInsight } from '../lib/api';
import { ago, CAPTURE_LABEL, CAPTURE_TONE, useCapture, useNow } from '../lib/capture';
import { fmtInt, reasonLabel } from '../lib/format';
import type { useLiveEvents } from '../lib/live';
import { cn, Method } from './ui';

/*
 * The Overview as a research dashboard (visual direction V2): a top row of
 * four numbers, each opening its work view; traffic history beside capture
 * health; then coverage gaps, next actions and investigation progress.
 * Every number states its unit and denominator; unknown is shown as unknown.
 */

type Tone = 'accent' | 'violet' | 'warn' | 'good';
const BAR: Record<Tone, string> = { accent: 'bg-accent', violet: 'bg-violet', warn: 'bg-warn', good: 'bg-good' };
const EDGE: Record<Tone, string> = { accent: 'before:bg-accent', violet: 'before:bg-violet', warn: 'before:bg-warn', good: 'before:bg-good' };

/** Small interval bars: the last N buckets of one measure. Decorative; the number beside it is the data. */
function MiniBars({ values, tone }: { values: number[]; tone: Tone }) {
  const max = Math.max(1, ...values);
  return (
    <span className="flex h-9 items-end gap-[3px]" aria-hidden>
      {values.map((v, i) => (
        <span key={i} className={cn('w-[5px] rounded-t-[2px]', BAR[tone], v ? 'opacity-90' : 'opacity-25')} style={{ height: `${Math.max(10, (v / max) * 100)}%` }} />
      ))}
    </span>
  );
}

export function MetricCard({ label, value, detail, tone, to, bars }: { label: string; value: string; detail: string; tone: Tone; to: string; bars?: number[] }) {
  return (
    <Link
      to={to}
      role="group"
      aria-label={label}
      className={cn(
        'hud relative flex items-end justify-between gap-3 overflow-hidden px-5 py-4 transition-colors hover:border-line-hot',
        'before:absolute before:inset-y-0 before:left-0 before:w-[3px]',
        EDGE[tone],
      )}
    >
      <span className="min-w-0">
        <span className="block whitespace-nowrap text-[11px] font-medium uppercase tracking-[0.12em] text-dim">{label}</span>
        <span className="mt-1 block font-mono text-[32px] font-semibold leading-tight tabular-nums text-ink">{value}</span>
        <span className="mt-1 line-clamp-2 block text-xs text-dim">{detail}</span>
      </span>
      {bars && bars.filter(Boolean).length > 1 && <MiniBars values={bars} tone={tone} />}
    </Link>
  );
}

export function MetricRow({ programId }: { programId: string }) {
  const stats = useQuery({ queryKey: ['program', programId, 'stats'], queryFn: () => api.stats(programId) });
  const progress = useQuery({ queryKey: ['program', programId, 'progress'], queryFn: () => api.progress(programId) });
  const vitals = useQuery({ queryKey: ['program', programId, 'vitals', '7d'], queryFn: () => api.vitals(programId, '7d') });
  const rules = useQuery({ queryKey: ['program', programId, 'rules'], queryFn: () => rulesApi.list(programId) });
  const leads = useQuery({ queryKey: ['program', programId, 'leads', 'open'], queryFn: () => leadsApi.list(programId) });
  const s = stats.data;
  const p = progress.data;
  const b = (vitals.data?.buckets ?? []).slice(-12);
  const series = (k: 'requests' | 'endpoints' | 'ideas' | 'tested') => b.map((x) => x[k] ?? 0);
  const newReq = vitals.data?.totals.requests ?? null;
  const newEp = vitals.data?.totals.endpoints ?? null;
  const ruleMatches = (rules.data ?? []).reduce((a, r) => a + r.matches.new, 0);
  const openLeads = leads.data?.counts.open ?? 0;
  const ideas = p?.findings.ideas ?? 0;
  const tested = p ? p.review.tested + p.review.skip : 0;
  // The same things Next to test lists: endpoints not yet tested, then ideas, rule matches and leads.
  const untested = p ? Math.max(0, p.endpoints - tested) : 0;
  const toReview = untested + ruleMatches + openLeads + ideas;
  const pct = p && p.endpoints ? Math.round((tested / p.endpoints) * 100) : 0;
  return (
    <section aria-label="At a glance" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <MetricCard label="Requests stored" tone="accent" to={`/p/${programId}/traffic`} value={s ? fmtInt(s.exchanges) : '…'} detail={newReq === null ? 'In scope, redacted' : `+${fmtInt(newReq)} in the last 7 days`} bars={series('requests')} />
      <MetricCard label="Endpoints" tone="violet" to={`/p/${programId}/endpoints`} value={s ? fmtInt(s.endpoints) : '…'} detail={newEp === null ? 'Method + host + path' : `${fmtInt(newEp)} new in the last 7 days`} bars={series('endpoints')} />
      <MetricCard label="Next to test" tone="warn" to={`/p/${programId}/review`} value={p && rules.data && leads.data ? fmtInt(toReview) : '…'} detail={`${untested} endpoint${untested === 1 ? '' : 's'} · ${ideas} idea${ideas === 1 ? '' : 's'} · ${ruleMatches} match${ruleMatches === 1 ? '' : 'es'} · ${openLeads} lead${openLeads === 1 ? '' : 's'}`} bars={series('ideas')} />
      <MetricCard label="Test coverage" tone="good" to={`/p/${programId}/test-next`} value={p ? `${pct}%` : '…'} detail={p ? `${tested} of ${p.endpoints} endpoints tested or skipped` : '…'} bars={series('tested')} />
    </section>
  );
}

/* ---------- capture health ---------- */

const TRACE_W = 300;
const TRACE_H = 56;

/**
 * The transport heartbeat: one blip per keep-alive or event the dashboard
 * actually received, over the last 90 seconds. It goes flat when the stream
 * is lost; it is a connection trace, not a measure of traffic.
 */
function TransportTrace({ beats, now, alive }: { beats: number[]; now: number; alive: boolean }) {
  const span = 90_000;
  const mid = TRACE_H / 2;
  const xs = beats.filter((t) => now - t < span).map((t) => TRACE_W - ((now - t) / span) * TRACE_W);
  let d = `M0,${mid}`;
  for (const x of xs.sort((a, b) => a - b)) {
    d += ` L${Math.max(0, x - 9)},${mid} L${x - 5},${mid - 4} L${x - 2},${mid + 6} L${x + 1},${mid - 20} L${x + 4},${mid + 10} L${x + 7},${mid} `;
  }
  d += ` L${TRACE_W},${mid}`;
  return (
    <svg viewBox={`0 0 ${TRACE_W} ${TRACE_H}`} className="h-14 w-full" preserveAspectRatio="none" aria-hidden>
      <line x1={0} x2={TRACE_W} y1={mid} y2={mid} stroke="var(--color-line)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
      <path d={d} fill="none" stroke={alive ? 'var(--color-good)' : 'var(--color-faint)'} strokeWidth={1.75} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** How each way in is called on screen; tool readers show under their own name. */
const SOURCE_LABEL: Record<string, string> = {
  browser: 'Browser extension', burp: 'Burp extension', 'burp-repeater': 'Burp Repeater', 'caido-send': 'Sent from Caido', 'burp-send': 'Sent from Burp', 'zap-send': 'Sent from ZAP', 'zap-manual': 'ZAP (manual requests)',
  har: 'HAR file', 'burp-xml': 'Burp file', openapi: 'OpenAPI', postman: 'Postman', insomnia: 'Insomnia', bruno: 'Bruno', curl: 'curl', 'url-list': 'URL list', js: 'JavaScript files',
};

export function CaptureHealth({ programId, live }: { programId: string; live: ReturnType<typeof useLiveEvents> | undefined }) {
  const cap = useCapture(programId, live);
  const stats = useQuery({ queryKey: ['program', programId, 'stats'], queryFn: () => api.stats(programId) });
  const now = useNow(1000);
  const [beats, setBeats] = useState<number[]>([]);
  const lastSeen = useRef<number | null>(null);
  useEffect(() => {
    const t = live?.lastBeat ?? null;
    if (t && t !== lastSeen.current) {
      lastSeen.current = t;
      setBeats((prev) => [...prev.filter((x) => Date.now() - x < 120_000), t]);
    }
  }, [live?.lastBeat]);
  const alive = cap.transport === 'live';
  const refused = stats.data?.refused.total ?? null;
  // Every other way traffic came in (extensions, files, tool results), newest first.
  const imports = useQuery({ queryKey: ['program', programId, 'imports'], queryFn: () => api.imports(programId) });
  const used = new Map<string, string>();
  for (const r of imports.data ?? []) if (!['caido', 'zap'].includes(r.adapter) && (!used.has(r.adapter) || used.get(r.adapter)! < r.startedAt)) used.set(r.adapter, r.startedAt);
  const received = [...used].sort((a, b) => b[1].localeCompare(a[1]));
  const row = 'flex items-baseline justify-between gap-3 py-1.5 text-sm';
  return (
    <section id="capture-health" aria-label="Capture health" className="hud flex flex-col px-5 py-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-ink">Capture health</h2>
        <span className="inline-flex items-center gap-2 rounded-full border border-line bg-raised px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-[0.12em]">
          <span className={cn('h-1.5 w-1.5 rounded-full bg-current', CAPTURE_TONE[cap.state])} aria-hidden />
          <span className={CAPTURE_TONE[cap.state]}>{CAPTURE_LABEL[cap.state]}</span>
        </span>
      </div>
      <div className="mt-3 text-xs text-faint">Connection heartbeat (keep-alives received)</div>
      <TransportTrace beats={beats} now={now} alive={alive} />
      <div className="mt-1 divide-y divide-line">
        <div className={row}><span className="text-dim">Connection</span><span className={alive ? 'text-good' : 'text-warn'}>{alive ? 'Connected' : cap.transport === 'disconnected' ? 'Lost' : 'Reconnecting…'}</span></div>
        <div className={row}><span className="text-dim">Last keep-alive</span><span className="font-mono text-ink">{ago(cap.lastBeat, now)}</span></div>
        <div className={row}><span className="text-dim">Newest stored request</span><span className="font-mono text-ink">{cap.loaded ? (cap.lastStoredAt ? ago(cap.lastStoredAt, now) : 'over 5 min ago') : '…'}</span></div>
        <div className={row}><span className="text-dim">Last minute</span><span className="font-mono text-ink">{cap.loaded ? <>{cap.lastMinute} stored · <span className={cap.lastMinuteErrors ? 'text-bad' : ''}>{cap.lastMinuteErrors} errors</span></> : '…'}</span></div>
        <div role="group" aria-label="Refused" className={row}>
          <span className="text-dim" title="Requests to hosts outside your scope (CDNs, analytics, other sites) are dropped before anything is stored. This is normal while browsing.">Not stored: outside scope</span>
          <Link to={`/p/${programId}/discovery`} title="See which hosts they went to, and add one to scope if it belongs" className="font-mono text-ink hover:underline">{refused === null ? '…' : fmtInt(refused)}</Link>
        </div>
        <div className={cn(row, 'flex-wrap')}>
          <span className="text-dim">Sources</span>
          <span className="flex flex-wrap justify-end gap-1.5">
            {cap.sources.map((src) => (
              <Link key={src.id} to={`/p/${programId}/import`} title={src.error ?? (src.last ? `Last sync ${new Date(src.last).toLocaleString()}` : undefined)} className={cn('inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px]', src.error ? 'border-warn/40 text-warn' : src.on ? 'border-good/40 text-good' : 'border-line text-faint')}>
                <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />
                {src.label} {src.error ? 'error' : src.on ? 'on' : 'off'}
              </Link>
            ))}
          </span>
        </div>
        <div className={cn(row, 'flex-wrap')}>
          <span className="text-dim">Also received from</span>
          <span className="flex flex-wrap justify-end gap-1.5">
            {received.length === 0 && <Link to={`/p/${programId}/import`} className="text-[11px] text-accent hover:underline">Nothing else yet: add the browser or Burp extension, or import a file</Link>}
            {received.map(([adapter, at]) => (
              <Link key={adapter} to={`/p/${programId}/import`} title={`Last import ${new Date(at).toLocaleString()}`} className="inline-flex items-center gap-1.5 rounded-full border border-line px-2 py-0.5 text-[11px] text-dim hover:text-ink">
                {SOURCE_LABEL[adapter] ?? adapter} <span className="text-faint">{ago(new Date(at).getTime(), now)}</span>
              </Link>
            ))}
          </span>
        </div>
      </div>
      {!!stats.data?.refused.total && (
        <p className="mt-2 text-[11px] text-faint">
          Refused before storage: {Object.entries(stats.data.refused.byReason).sort((a, b) => b[1] - a[1]).map(([r, n]) => `${reasonLabel[r] ?? r} ${fmtInt(n)}`).join(' · ')}
        </p>
      )}
    </section>
  );
}

/* ---------- surface overview ---------- */

/** The resource an endpoint belongs to: its first path segment that is not a prefix or an ID. */
export function resourceOf(path: string): string {
  const parts = path.split('/').filter(Boolean);
  const skip = /^(api|v\d+|rest|graphql|public|internal)$/i;
  const seg = parts.find((p) => !skip.test(p) && !p.startsWith('{') && !p.startsWith(':'));
  return seg ? seg.toLowerCase() : '/';
}

export function SurfaceOverview({ programId }: { programId: string }) {
  const q = useQuery({ queryKey: ['program', programId, 'insight-endpoints'], queryFn: () => insightApi.endpoints(programId) });
  const rows = q.data ?? [];
  const groups = new Map<string, { total: number; tested: number }>();
  for (const e of rows) {
    const g = groups.get(resourceOf(e.pathTemplate)) ?? { total: 0, tested: 0 };
    g.total++;
    if (e.review === 'tested' || e.review === 'skip') g.tested++;
    groups.set(resourceOf(e.pathTemplate), g);
  }
  const sorted = [...groups.entries()].sort((a, b) => b[1].total - a[1].total);
  const top = sorted.slice(0, 5);
  const rest = sorted.slice(5).reduce((a, [, g]) => ({ total: a.total + g.total, tested: a.tested + g.tested }), { total: 0, tested: 0 });
  const shown = rest.total ? [...top, ['other', rest] as [string, { total: number; tested: number }]] : top;
  const tones = ['bg-violet', 'bg-accent', 'bg-good', 'bg-info', 'bg-warn', 'bg-faint'];
  return (
    <section aria-label="Surface overview" className="hud px-5 py-4">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold text-ink">Surface overview</h2>
        <Link to={`/p/${programId}/map`} className="text-xs text-accent hover:underline">Open map</Link>
      </div>
      <p className="mb-3 text-xs text-faint">Endpoints tested or skipped, by resource</p>
      {q.isSuccess && rows.length === 0 && <p className="text-sm text-dim">No endpoints yet. Import traffic to map the surface.</p>}
      <ul className="space-y-3">
        {shown.map(([name, g], i) => (
          <li key={name}>
            <Link to={`/p/${programId}/endpoints${name === 'other' || name === '/' ? '' : `?q=${encodeURIComponent(name)}`}`} className="grid grid-cols-[6.5rem_1fr_3.5rem] items-center gap-3 text-sm hover:text-ink">
              <span className="truncate capitalize text-dim">{name === '/' ? 'Root' : name}</span>
              <span className="h-1.5 overflow-hidden rounded-full bg-raised" role="img" aria-label={`${name}: ${g.tested} of ${g.total} tested`}>
                <span className={cn('block h-full rounded-full', tones[i] ?? 'bg-faint')} style={{ width: `${g.total ? Math.max(g.tested ? 6 : 0, (g.tested / g.total) * 100) : 0}%` }} />
              </span>
              <span className="text-right font-mono text-xs text-dim">{g.tested}/{g.total}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ---------- next actions ---------- */

export function NextActions({ programId }: { programId: string }) {
  const qa = useQaMode();
  const next = useQuery({ queryKey: ['program', programId, 'test-next'], queryFn: () => insightApi.testNext(programId) });
  const rules = useQuery({ queryKey: ['program', programId, 'rule-matches', 'new'], queryFn: () => rulesApi.matches(programId, { status: 'new' }) });
  const leads = useQuery({ queryKey: ['program', programId, 'leads', 'open'], queryFn: () => leadsApi.list(programId) });
  const matrix = useQuery({ queryKey: ['program', programId, 'auth-matrix'], queryFn: () => insightApi.matrix(programId) });
  const hints = (matrix.data?.rows ?? []).filter((r) => r.flags.length).length;
  const top: EndpointInsight[] = (next.data?.queue ?? []).slice(0, 3);
  const counters = [
    { label: 'Rule matches', n: rules.data?.length ?? 0, to: 'rules', icon: Radar, title: 'New watch-rule matches' },
    { label: 'Matrix hints', n: hints, to: 'access', icon: Grid3x3, title: 'Access-matrix hints' },
    { label: 'Open leads', n: leads.data?.counts.open ?? 0, to: 'leads', icon: Lightbulb, title: 'Open leads' },
  ];
  return (
    <section aria-label="Next up" className="hud flex flex-col px-5 py-4">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold text-ink">Next actions</h2>
        {next.data && <span className="rounded-full border border-line bg-raised px-2 py-0.5 text-[11px] text-dim">{next.data.progress.tested} of {next.data.progress.total} tested</span>}
      </div>
      <p className="mb-2 text-xs text-faint">Ranked by the endpoint queue score; the reasons say why</p>
      {top.length === 0 && <p className="text-sm text-dim">{next.data ? 'Every endpoint is tested or skipped.' : 'Loading…'}</p>}
      <ol className="space-y-1">
        {top.map((e) => (
          <li key={e.id}>
            <Link to={`/p/${programId}/endpoints/${e.id}`} className="group -mx-2 flex items-start gap-3 rounded-lg px-2 py-1.5 hover:bg-raised">
              <Crosshair className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2"><Method m={e.method} /><span className="truncate font-mono text-xs text-ink">{e.pathTemplate}</span></span>
                <span className="mt-0.5 block truncate text-[11px] text-faint">Score {e.score} · {reasonsText(e.reasons.slice(0, 2), qa) || 'not tested yet'}</span>
              </span>
            </Link>
          </li>
        ))}
      </ol>
      <div className="mt-auto grid grid-cols-3 gap-2 pt-3">
        {counters.map(({ label, n, to, icon: Icon, title }) => (
          <Link key={to} to={`/p/${programId}/${to}`} className="rounded-lg border border-line px-2.5 py-2 hover:border-line-hot" title={title} aria-label={`${title}: ${n}`}>
            <span className="flex items-center gap-1.5 text-[11px] text-dim"><Icon className="h-3 w-3" aria-hidden /><span className="truncate">{label}</span></span>
            <span className={cn('font-mono text-lg font-semibold', n ? 'text-warn' : 'text-faint')}>{n}</span>
          </Link>
        ))}
      </div>
      <Link to={`/p/${programId}/test-next`} className="mt-3 inline-flex items-center gap-1 text-xs text-accent hover:underline">Whole queue <ArrowRight className="h-3 w-3" aria-hidden /></Link>
    </section>
  );
}

/* ---------- investigation flow ---------- */

export function InvestigationFlow({ programId }: { programId: string }) {
  const progress = useQuery({ queryKey: ['program', programId, 'progress'], queryFn: () => api.progress(programId) });
  const f = progress.data?.findings;
  const steps = f
    ? [
        { label: 'Ideas to verify', n: f.ideas - f.checking, tone: 'bg-accent', to: 'findings?view=list' },
        { label: 'Being checked', n: f.checking, tone: 'bg-violet', to: 'findings' },
        { label: 'Confirmed', n: f.confirmed, tone: 'bg-good', to: 'findings' },
        { label: 'Reported', n: f.reported, tone: 'bg-info', to: 'tracking' },
        { label: 'Ruled out', n: f.refuted, tone: 'bg-faint', to: 'findings' },
      ]
    : [];
  const max = Math.max(1, ...steps.map((s) => s.n));
  return (
    <section aria-label="Investigation flow" className="hud px-5 py-4">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold text-ink">Investigation flow</h2>
        <Link to={`/p/${programId}/findings`} className="text-xs text-accent hover:underline">Findings</Link>
      </div>
      <p className="mb-3 text-xs text-faint">From idea to reported finding; only you confirm</p>
      <ul aria-label="Findings pipeline" className="space-y-3">
        {steps.map((s) => (
          <li key={s.label}>
            <Link to={`/p/${programId}/${s.to}`} className="block hover:text-ink">
              <span className="flex items-baseline justify-between text-sm"><span className="text-dim">{s.label}</span><span className="font-mono text-ink">{s.n}</span></span>
              <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-raised">
                <span className={cn('block h-full rounded-full', s.tone)} style={{ width: `${s.n ? Math.max(4, (s.n / max) * 100) : 0}%` }} />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

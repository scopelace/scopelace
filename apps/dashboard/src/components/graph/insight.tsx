import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowRight, Bug, Clock, GitCompareArrows, Lightbulb, Route, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { aiApi, type EdgeKind, type EndpointInsight, type Identity, insightApi, type RelationEdge, type ReviewStatus } from '../../lib/api';
import { fmtTime } from '../../lib/format';
import { Button, cn, ErrorNote, Method, Segmented, StatusCode } from '../ui';

/*
 * What the graphs know about each endpoint beyond its traffic: findings,
 * review status, which test users reached it, and the test-next score.
 * One query feeds every overlay so all graphs agree.
 */

export type Overlay = 'method' | 'risk' | 'roles' | 'review';

export const OVERLAYS: { id: Overlay; label: string; hint: string }[] = [
  { id: 'method', label: 'Method', hint: 'Cards coloured by HTTP method' },
  { id: 'risk', label: 'Risk', hint: 'Border by worst confirmed severity; the badge is the test-next score' },
  { id: 'roles', label: 'Roles', hint: 'Dots for each test user that reached the endpoint; ! marks an access-control hint' },
  { id: 'review', label: 'Tested', hint: 'Solid green = tested, amber = in progress, dashed = not tested yet' },
];

export const SEVERITY_COLOR: Record<string, string> = {
  critical: 'var(--color-bad)',
  high: 'var(--color-bad)',
  medium: 'var(--color-warn)',
  low: 'var(--color-accent)',
  info: 'var(--color-dim)',
};

export const REVIEW_COLOR = { tested: 'var(--color-good)', testing: 'var(--color-warn)', untested: 'var(--color-line-hot)', skip: 'var(--color-faint)' } as const;

export const FLAG_TEXT: Record<string, string> = {
  'same-object': 'The same object (the same URL) answered 2xx to two or more test users: check whether each of them should see it.',
  'shared-object': 'Several test users reach this object route: check that each sees only their own objects.',
  'one-user-only': 'Only one test user called this so far: replay it as the other users.',
  'anonymous-ok': 'Answers 2xx without credentials as well: check whether login is enforced.',
  'denied-for-some': 'Allowed for some users and denied for others: check the rule is right for every role.',
};

/** Extra marks an endpoint card draws on top of its normal look. */
export type CardMarks = {
  ring?: string | undefined;
  dashed?: boolean | undefined;
  faded?: boolean | undefined;
  dots?: { color: string; label: string; hollow?: boolean }[] | undefined;
  flag?: string | undefined;
  score?: number | undefined;
  /** Position on a numbered flow (1, 2, 3…), drawn as a filled step badge. */
  step?: number | undefined;
  /** The at-a-glance row every endpoint card carries, whatever the overlay. */
  glance?: Glance | undefined;
};

/** What a researcher wants to read off a card without opening it. */
export type Glance = {
  review: ReviewStatus;
  confirmed: number;
  worst: string | null;
  unverified: number;
  users: { color: string; label: string; hollow?: boolean }[];
};

export function glanceFor(e: EndpointInsight | undefined, identities: Map<string, Identity>): Glance | undefined {
  if (!e) return undefined;
  const users = e.roles
    .filter((r) => r.id === 'anonymous' || identities.has(r.id))
    .map((r) => (r.id === 'anonymous' ? { color: 'var(--color-dim)', label: 'no credentials', hollow: true } : { color: identities.get(r.id)!.color, label: identities.get(r.id)!.label }));
  return { review: e.review, confirmed: e.confirmed, worst: e.worstSeverity, unverified: e.unverified, users };
}

const REVIEW_TEXT: Record<ReviewStatus, string> = { tested: 'Tested', testing: 'In progress', untested: 'Not tested yet', skip: 'Skipped' };

/** Test state, findings and test users in one short row, for the card's second line. */
export function GlanceView({ glance, hideUsers }: { glance?: Glance | undefined; hideUsers?: boolean }) {
  if (!glance) return null;
  const c = REVIEW_COLOR[glance.review];
  const sev = glance.worst ? SEVERITY_COLOR[glance.worst] : undefined;
  const users = hideUsers ? [] : glance.users;
  return (
    <span className="ml-auto flex shrink-0 items-center gap-1.5">
      {glance.confirmed > 0 ? (
        <span title={`${glance.confirmed} confirmed finding${glance.confirmed === 1 ? '' : 's'} (worst: ${glance.worst})`} className="inline-flex items-center gap-0.5 rounded-sm px-1 font-mono text-[10px] font-semibold" style={{ color: sev, background: `color-mix(in oklab, ${sev} 14%, transparent)` }}>
          <Bug className="h-2.5 w-2.5" aria-hidden />{glance.confirmed}
        </span>
      ) : glance.unverified > 0 ? (
        <span title={`${glance.unverified} idea${glance.unverified === 1 ? '' : 's'} to verify`} className="rounded-sm bg-warn/10 px-1 font-mono text-[10px] text-warn">?{glance.unverified}</span>
      ) : null}
      {users.length > 0 && (
        <span className="flex -space-x-0.5" aria-label={`Called by ${users.map((u) => u.label).join(', ')}`}>
          {users.slice(0, 3).map((u, i) => (
            <span key={i} title={u.label} className="h-2 w-2 rounded-full ring-1 ring-panel" style={u.hollow ? { border: `1.5px solid ${u.color}` } : { background: u.color }} />
          ))}
          {users.length > 3 && <span className="pl-1 font-mono text-[9px] text-dim">+{users.length - 3}</span>}
        </span>
      )}
      <span
        title={REVIEW_TEXT[glance.review]}
        aria-label={REVIEW_TEXT[glance.review]}
        className="h-2 w-2 rounded-[2px]"
        style={glance.review === 'tested' || glance.review === 'testing' ? { background: c } : { border: `1.5px ${glance.review === 'untested' ? 'dashed' : 'solid'} ${c}` }}
      />
    </span>
  );
}

export function useGraphInsight(programId: string) {
  const insight = useQuery({ queryKey: ['program', programId, 'insight'], queryFn: () => insightApi.endpoints(programId) });
  const identities = useQuery({ queryKey: ['program', programId, 'identities'], queryFn: () => insightApi.identities(programId) });
  return useMemo(() => {
    const byId = new Map((insight.data ?? []).map((e) => [e.id, e]));
    const idents = new Map((identities.data ?? []).map((i) => [i.id, i]));
    return { byId, identities: idents, ready: Boolean(insight.data) };
  }, [insight.data, identities.data]);
}

export function marksFor(overlay: Overlay, e: EndpointInsight | undefined, identities: Map<string, Identity>): CardMarks | undefined {
  if (!e) return undefined;
  const marks = baseMarks(overlay, e, identities);
  return { ...marks, glance: glanceFor(e, identities) };
}

function baseMarks(overlay: Overlay, e: EndpointInsight, identities: Map<string, Identity>): CardMarks | undefined {
  if (overlay === 'method') return undefined;
  if (overlay === 'risk') {
    return {
      ring: e.worstSeverity ? SEVERITY_COLOR[e.worstSeverity] : e.unverified ? 'var(--color-warn)' : undefined,
      dashed: !e.worstSeverity && e.unverified > 0,
      // Findings are already on the card's glance row; the overlay adds the ring and the score.
      score: e.score,
    };
  }
  if (overlay === 'roles') {
    const dots = e.roles
      .filter((r) => r.id === 'anonymous' || identities.has(r.id))
      .map((r) => (r.id === 'anonymous'
        ? { color: 'var(--color-dim)', label: `no credentials: ${r.count} requests, ${r.ok} ok`, hollow: true }
        : { color: identities.get(r.id)!.color, label: `${identities.get(r.id)!.label}: ${r.count} requests, ${r.ok} ok, ${r.denied} denied` }));
    return { dots, flag: e.flags.length ? e.flags.map((f) => FLAG_TEXT[f]).join(' ') : undefined, ring: e.flags.length ? 'var(--color-violet)' : undefined };
  }
  return { ring: e.review === 'untested' ? undefined : REVIEW_COLOR[e.review], dashed: e.review === 'untested', faded: e.review === 'skip' };
}

export function OverlayPicker({ value, onChange }: { value: Overlay; onChange: (o: Overlay) => void }) {
  return <Segmented label="Colour by" value={value} onChange={onChange} options={OVERLAYS.map((o) => ({ value: o.id, label: o.label, hint: o.hint }))} />;
}

/** Small marks drawn inside a card: role dots, a flag and the score. */
export function CardMarksView({ marks }: { marks?: CardMarks | undefined }) {
  if (!marks) return null;
  return (
    <>
      {marks.dots && marks.dots.length > 0 && (
        <span className="flex shrink-0 -space-x-1" aria-label={marks.dots.map((d) => d.label).join('; ')}>
          {marks.dots.slice(0, 5).map((d, i) => (
            <span key={i} title={d.label} className="h-2.5 w-2.5 rounded-full ring-2 ring-panel" style={d.hollow ? { border: `1.5px solid ${d.color}` } : { background: d.color }} />
          ))}
        </span>
      )}
      {marks.flag && (
        <span title={marks.flag} className="shrink-0 rounded-sm bg-violet/15 px-1 font-mono text-[10px] font-bold text-violet" aria-label={marks.flag}>!</span>
      )}
      {marks.step !== undefined && (
        <span title={`Step ${marks.step}`} className="grid h-4 min-w-4 shrink-0 place-items-center rounded-full bg-accent px-1 font-mono text-[10px] font-bold text-on-accent">{marks.step}</span>
      )}
      {marks.score !== undefined && marks.score > 0 && (
        <span title={`Test-next score ${marks.score}: higher means test sooner`} className="shrink-0 rounded-sm border border-line px-1 font-mono text-[10px] text-dim">★{marks.score}</span>
      )}
    </>
  );
}

export function marksStyle(marks?: CardMarks): React.CSSProperties | undefined {
  if (!marks) return undefined;
  return {
    ...(marks.ring && { borderColor: marks.ring, boxShadow: `0 0 0 1px ${marks.ring}` }),
    ...(marks.dashed && { borderStyle: 'dashed' }),
    ...(marks.faded && { opacity: 0.55 }),
  };
}

/** Legend for the current overlay, shown under the graph, after what every card's second line means. */
export function OverlayLegend({ overlay, identities }: { overlay: Overlay; identities: Map<string, Identity> }) {
  return (
    <span className="flex flex-col gap-1">
      <GlanceLegend />
      <OverlayOnly overlay={overlay} identities={identities} />
    </span>
  );
}

function GlanceLegend() {
  const sq = (style: React.CSSProperties) => <span className="inline-block h-2 w-2 rounded-[2px]" style={style} aria-hidden />;
  return (
    <span className="flex flex-wrap items-center gap-3 text-faint">
      <span className="eyebrow !text-[10px]">On each card</span>
      <span className="inline-flex items-center gap-1"><Bug className="h-3 w-3 text-bad" aria-hidden />n confirmed findings</span>
      <span className="font-mono text-warn">?n</span><span className="-ml-2">ideas to verify</span>
      <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-accent" aria-hidden />test users who called it</span>
      <span className="inline-flex items-center gap-1">{sq({ background: REVIEW_COLOR.tested })}tested</span>
      <span className="inline-flex items-center gap-1">{sq({ background: REVIEW_COLOR.testing })}in progress</span>
      <span className="inline-flex items-center gap-1">{sq({ border: `1.5px dashed ${REVIEW_COLOR.untested}` })}not tested</span>
      <span className="inline-flex items-center gap-1"><span className="grid h-3.5 w-3.5 place-items-center rounded-full bg-accent font-mono text-[9px] font-bold text-on-accent">1</span>step on a followed flow</span>
    </span>
  );
}

function OverlayOnly({ overlay, identities }: { overlay: Overlay; identities: Map<string, Identity> }) {
  const Dot = ({ c, l, dashed }: { c: string; l: string; dashed?: boolean }) => (
    <span className="inline-flex items-center gap-1.5">
      <span className="h-2.5 w-2.5 rounded-sm border-2" style={{ borderColor: c, borderStyle: dashed ? 'dashed' : 'solid' }} aria-hidden />
      {l}
    </span>
  );
  if (overlay === 'risk') return <span className="flex flex-wrap gap-3"><Dot c="var(--color-bad)" l="high / critical" /><Dot c="var(--color-warn)" l="medium" /><Dot c="var(--color-accent)" l="low" /><Dot c="var(--color-warn)" l="to verify" dashed /><span className="font-mono">★n = test-next score</span></span>;
  if (overlay === 'review') return <span className="flex flex-wrap gap-3"><Dot c="var(--color-good)" l="tested" /><Dot c="var(--color-warn)" l="in progress" /><Dot c="var(--color-line-hot)" l="not tested" dashed /></span>;
  if (overlay === 'roles') {
    return (
      <span className="flex flex-wrap items-center gap-3">
        {[...identities.values()].map((i) => (
          <span key={i.id} className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: i.color }} aria-hidden />{i.label}</span>
        ))}
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full border-[1.5px] border-dim" aria-hidden />no credentials</span>
        <span className="text-violet">! access-control hint</span>
        {identities.size === 0 && <span className="text-faint">Name your test users on Access Matrix to see them here.</span>}
      </span>
    );
  }
  return null;
}

/* ---------- Time slider ---------- */

/** Steps through the moments endpoints were first seen; returns the cut-off time (null = everything). */
export function useTimeline(times: string[]) {
  const steps = useMemo(() => [...new Set(times)].sort(), [times]);
  const [index, setIndex] = useState<number | null>(null);
  const at = index === null || index >= steps.length - 1 ? null : steps[index]!;
  return { steps, index: index ?? steps.length - 1, setIndex, cutoff: at };
}

export function TimeSlider({ t }: { t: ReturnType<typeof useTimeline> }) {
  if (t.steps.length < 2) return null;
  const label = t.cutoff ? fmtTime(t.cutoff) : 'now';
  return (
    <label className="flex items-center gap-2 rounded-md border border-line bg-panel px-2.5 py-1 text-xs text-dim" title="Show the surface as it was at an earlier moment">
      <Clock className="h-3.5 w-3.5" aria-hidden />
      <input type="range" min={0} max={t.steps.length - 1} value={t.index} onChange={(e) => t.setIndex(Number(e.target.value))} aria-label="Surface over time" className="w-28 accent-[var(--color-accent)]" />
      <span className="w-28 truncate font-mono text-ink">{label}</span>
    </label>
  );
}

/* ---------- Paths ---------- */

/** Shortest chain of links between two endpoints (links walked both ways). Returns edge indexes. */
export function shortestPath(edges: { source: string; target: string }[], from: string, to: string): number[] | null {
  if (from === to) return [];
  const adj = new Map<string, { to: string; i: number }[]>();
  edges.forEach((e, i) => {
    adj.set(e.source, [...(adj.get(e.source) ?? []), { to: e.target, i }]);
    adj.set(e.target, [...(adj.get(e.target) ?? []), { to: e.source, i }]);
  });
  const prev = new Map<string, { from: string; i: number }>();
  const queue = [from];
  const seen = new Set([from]);
  while (queue.length) {
    const cur = queue.shift()!;
    for (const n of adj.get(cur) ?? []) {
      if (seen.has(n.to)) continue;
      seen.add(n.to);
      prev.set(n.to, { from: cur, i: n.i });
      if (n.to === to) {
        const path: number[] = [];
        let at = to;
        while (at !== from) {
          const p = prev.get(at)!;
          path.unshift(p.i);
          at = p.from;
        }
        return path;
      }
      queue.push(n.to);
    }
  }
  return null;
}

export function PathPicker({
  options,
  from,
  to,
  onChange,
  result,
}: {
  options: { id: string; label: string }[];
  from: string;
  to: string;
  onChange: (from: string, to: string) => void;
  result: number | null | undefined;
}) {
  const sel = 'min-w-0 max-w-44 truncate bg-transparent font-mono text-ink outline-none';
  return (
    <div className="flex max-w-full flex-wrap items-center gap-1.5 rounded-md border border-line bg-panel px-2.5 py-1 text-xs text-dim">
      <Route className="h-3.5 w-3.5" aria-hidden />
      <select aria-label="Path from" value={from} onChange={(e) => onChange(e.target.value, to)} className={sel}>
        <option value="">path from…</option>
        {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
      <ArrowRight className="h-3 w-3" aria-hidden />
      <select aria-label="Path to" value={to} onChange={(e) => onChange(from, e.target.value)} className={sel}>
        <option value="">to…</option>
        {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
      {from && to && <span className={cn('font-mono', result === null ? 'text-bad' : 'text-accent')}>{result === null ? 'no path' : `${result} hop${result === 1 ? '' : 's'}`}</span>}
      {(from || to) && (
        <button type="button" onClick={() => onChange('', '')} aria-label="Clear path" className="inline-grid h-6 w-6 shrink-0 place-items-center rounded-md text-faint transition hover:bg-raised hover:text-ink"><X className="h-3.5 w-3.5" /></button>
      )}
    </div>
  );
}

/* ---------- Link details ---------- */

const KIND_TEXT: Record<EdgeKind, string> = {
  issues: 'The first endpoint hands out a credential that the second one is later called with.',
  'same-credential': 'Both endpoints were called with the same masked credential.',
  'shares-id': "An object ID from the first endpoint's path shows up in the second one's traffic.",
};

/**
 * The evidence behind one link, with the two next steps a researcher takes:
 * compare a request from each side, or record an access-control hypothesis.
 */
export function LinkPanel({ programId, link, onClose }: { programId: string; link: RelationEdge; onClose: () => void }) {
  const navigate = useNavigate();
  const q = useQuery({
    queryKey: ['program', programId, 'link', link.source, link.target, link.evidence.join(',')],
    queryFn: () => insightApi.link(programId, link.source, link.target, link.evidence),
  });
  const d = q.data;
  const a = d?.source.exchanges[0];
  const b = d?.target.exchanges[0];
  const hyp = useMutation({
    mutationFn: () => {
      const src = d!.source.endpoint;
      const dst = d!.target.endpoint;
      const what = link.kind === 'shares-id' ? `object ID ${link.evidence[0]}` : `credential ${link.evidence[0]}`;
      return aiApi.createHypothesis(programId, {
        endpointId: dst.id,
        title: link.kind === 'shares-id' ? `Access control: can another user reach ${dst.pathTemplate} with IDs from ${src.pathTemplate}?` : `Session: is ${dst.pathTemplate} bound to the right user and role?`,
        rationale: `${KIND_TEXT[link.kind]} Linked by ${what} between ${src.method} ${src.pathTemplate} and ${dst.method} ${dst.pathTemplate}.`,
        verify:
          link.kind === 'shares-id'
            ? [`As User A, note an object ID from ${src.pathTemplate}`, `As User B, call ${dst.method} ${dst.pathTemplate} with User A's ID`, 'Expect 403/404; a 2xx with User A data is a finding', 'Repeat without credentials']
            : [`Call ${dst.method} ${dst.pathTemplate} with a credential issued to a lower-privileged user`, 'Call it after logout or with an expired token', 'Expect it to be refused'],
      });
    },
    onSuccess: () => navigate(`/p/${programId}/findings`),
  });

  const Side = ({ title, side }: { title: string; side: NonNullable<typeof d>['source'] }) => (
    <div>
      <div className="eyebrow mb-1 !text-[10px]">{title}</div>
      <Link to={`/p/${programId}/endpoints/${side.endpoint.id}`} className="flex items-center gap-1.5 hover:text-accent">
        <Method m={side.endpoint.method} />
        <span className="min-w-0 truncate font-mono text-xs">{side.endpoint.pathTemplate}</span>
      </Link>
      <ul className="mt-1.5 space-y-1">
        {side.exchanges.length === 0 && <li className="text-[11px] text-faint">No stored request carries it (older than the last 400).</li>}
        {side.exchanges.slice(0, 4).map((x) => (
          <li key={x.id} className="rounded border border-line px-2 py-1 text-[11px]">
            <div className="flex items-center gap-2">
              <StatusCode s={x.status} />
              <span className="min-w-0 flex-1 truncate font-mono text-dim">{x.path}</span>
              <Link to={`/p/${programId}/traffic?open=${x.id}`} className="text-accent hover:underline">open</Link>
            </div>
            <div className="text-faint">{fmtTime(x.startedAt)} · in {x.where.join(', ')}</div>
          </li>
        ))}
      </ul>
    </div>
  );

  return (
    <section className="hud overflow-hidden !bg-panel" aria-label="Link details">
      <header className="flex items-center justify-between border-b border-line px-3 py-2">
        <span className="eyebrow">Link</span>
        <button type="button" onClick={onClose} className="text-dim hover:text-ink" aria-label="Close link details"><X className="h-4 w-4" /></button>
      </header>
      <div className="space-y-3 px-3 py-3 text-sm">
        <div>
          <div className="font-medium text-ink">{link.kind === 'issues' ? 'Issues a credential' : link.kind === 'same-credential' ? 'Same credential' : 'Shares an object ID'}</div>
          <p className="mt-0.5 text-xs text-dim">{KIND_TEXT[link.kind]}</p>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {link.evidence.map((ev) => <code key={ev} className="rounded bg-raised px-1.5 py-0.5 font-mono text-[11px] text-ink">{ev}</code>)}
          </div>
        </div>
        <ErrorNote error={q.error ?? hyp.error} />
        {q.isLoading && <p className="text-xs text-dim">Finding the requests…</p>}
        {d && (
          <>
            <Side title={link.kind === 'issues' ? 'Issued by' : 'From'} side={d.source} />
            <Side title={link.kind === 'issues' ? 'Used by' : 'To'} side={d.target} />
            <div className="flex flex-wrap gap-2 border-t border-line pt-3">
              <Button disabled={!a || !b} onClick={() => navigate(`/p/${programId}/compare?a=${a!.id}&b=${b!.id}`)} title="Open one request from each side next to each other">
                <GitCompareArrows className="h-4 w-4" aria-hidden /> Compare requests
              </Button>
              <Button tone="primary" disabled={hyp.isPending} onClick={() => hyp.mutate()} title="Adds an unverified hypothesis with test steps to Findings">
                <Lightbulb className="h-4 w-4" aria-hidden /> {link.kind === 'shares-id' ? 'Access-control hypothesis' : 'Session hypothesis'}
              </Button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

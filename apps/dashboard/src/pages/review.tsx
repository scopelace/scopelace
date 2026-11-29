import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, Crosshair, Lightbulb, ListChecks, Radar } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useListKeys } from './endpoints';
import { ThreePane } from '../components/workbench';
import { cn, Empty, ErrorNote, Method, PageHeader } from '../components/ui';
import { FilterBar } from '../components/filter-bar';
import { aiApi, api, checksApi, insightApi, leadsApi, type ReviewStatus, rulesApi } from '../lib/api';
import { modelSizeB, SMALL_MODEL_B } from '../lib/model-catalog';
import { reasonsText, useQaMode } from '../components/reason-chip';
import { matchesFilter, useWorkFilter } from '../lib/work-filter';

/*
 * Next to test: the one list of what is waiting for a person. Endpoints worth
 * testing next, what the traffic checks found, new watch-rule matches, open
 * leads from tools, and AI ideas nobody has checked yet. Each row says why it
 * is here and links to where to act; the other tabs hold each full list.
 * Ideas from small models (8B or less) are hidden until you ask for them.
 */

type Kind = 'test' | 'check' | 'match' | 'lead' | 'idea';
const KINDS: { id: Kind; label: string; icon: typeof Crosshair }[] = [
  { id: 'test', label: 'Endpoints', icon: Crosshair },
  { id: 'check', label: 'Checks', icon: ListChecks },
  { id: 'match', label: 'Watch matches', icon: Radar },
  { id: 'lead', label: 'Leads', icon: Lightbulb },
  { id: 'idea', label: 'AI ideas to check', icon: Bot },
];
const STRENGTH_RANK: Record<string, number> = { strong: 20, some: 10, limited: 0 };
const SEVERITY_RANK: Record<string, number> = { critical: 5, high: 4, medium: 3, low: 2, info: 1 };

interface Item {
  key: string;
  kind: Kind;
  rank: number;
  endpointId?: string | null;
  text: string;
  title: ReactNode;
  why: string;
  to: string;
  actions?: ReactNode;
}

export function ReviewPage() {
  const { programId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const only = params.get('kind') as Kind | null;
  const qc = useQueryClient();
  const qa = useQaMode();
  const next = useQuery({ queryKey: ['program', programId, 'test-next'], queryFn: () => insightApi.testNext(programId) });
  const matches = useQuery({ queryKey: ['program', programId, 'rule-matches', 'new'], queryFn: () => rulesApi.matches(programId, { status: 'new' }) });
  const leads = useQuery({ queryKey: ['program', programId, 'leads', 'open-only'], queryFn: () => leadsApi.list(programId, { status: 'open' }) });
  const hyps = useQuery({ queryKey: ['program', programId, 'hypotheses'], queryFn: () => aiApi.hypotheses(programId) });
  const role = qa ? 'qa' : 'research';
  const checks = useQuery({ queryKey: ['program', programId, 'checks', role], queryFn: () => checksApi.list(programId, role) });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['program', programId] });
  const work = useWorkFilter(programId);
  const eps = useQuery({ queryKey: ['program', programId, 'endpoints'], queryFn: () => api.endpoints(programId) });
  const ins = useQuery({ queryKey: ['program', programId, 'insight'], queryFn: () => insightApi.endpoints(programId) });
  const epById = new Map((eps.data ?? []).map((e) => [e.id, e]));
  const insById = new Map((ins.data ?? []).map((e) => [e.id, e]));
  const setMatch = useMutation({ mutationFn: (a: { id: string; status: 'reviewed' | 'dismissed' }) => rulesApi.setMatch(programId, a.id, a.status), onSuccess: refresh });
  const setReview = useMutation({ mutationFn: (a: { id: string; status: ReviewStatus }) => insightApi.review(programId, a.id, { status: a.status }), onSuccess: refresh });
  const setLead = useMutation({ mutationFn: (a: { id: string; status: 'done' | 'dismissed' }) => leadsApi.update(programId, a.id, { status: a.status }), onSuccess: refresh });

  const unverified = (hyps.data ?? []).filter((h) => h.status === 'unverified');
  // Ideas from small models are off until you switch them on: they are often wrong, and look as weighty as the rest.
  const showSmall = params.get('small') === '1';
  const isSmall = (h: (typeof unverified)[number]) => { const b = h.source === 'ai' ? modelSizeB(h.model) : null; return b !== null && b <= SMALL_MODEL_B; };
  const smallCount = unverified.filter(isSmall).length;
  const listed = showSmall ? unverified : unverified.filter((h) => !isSmall(h));
  const ideasByEndpoint = new Map<string, typeof unverified>();
  for (const h of listed) ideasByEndpoint.set(h.endpointId, [...(ideasByEndpoint.get(h.endpointId) ?? []), h]);

  const small = (label: string, onClick: () => void, good = false) => (
    <button type="button" onClick={onClick} className={cn('rounded px-2 py-0.5 text-[11px]', good ? 'bg-good/15 text-good hover:bg-good/25' : 'text-faint hover:text-ink')}>{label}</button>
  );

  const items: Item[] = [
    ...(next.data?.queue ?? []).slice(0, 25).map((e, i) => ({
      key: `t:${e.id}`,
      kind: 'test' as const,
      rank: 100 - i,
      endpointId: e.id,
      text: `${e.method} ${e.pathTemplate}`,
      title: <span className="flex min-w-0 items-center gap-1.5"><Method m={e.method} /><span className="truncate font-mono">{e.pathTemplate}</span></span>,
      why: reasonsText(e.reasons.slice(0, 3), qa) || 'Not tested yet',
      to: `endpoints/${e.id}?tab=requests`,
      actions: <>{small('Tested', () => setReview.mutate({ id: e.id, status: 'tested' }), true)}{small('Skip', () => setReview.mutate({ id: e.id, status: 'skip' }))}</>,
    })),
    ...(checks.data?.checks ?? []).map((c) => ({
      key: `c:${c.key}`,
      kind: 'check' as const,
      rank: 50 + (STRENGTH_RANK[c.strength] ?? 0) + (c.isNew ? 5 : 0),
      endpointId: c.endpoints[0]?.id ?? null,
      text: `${c.title} ${c.endpoints.map((e) => e.pathTemplate).join(' ')}`,
      title: <span>{c.title}{c.endpoints[0] && <span className="ml-2 font-mono text-xs text-dim">{c.endpoints[0].method} {c.endpoints[0].pathTemplate}{c.endpoints.length > 1 ? ` +${c.endpoints.length - 1}` : ''}</span>}</span>,
      why: `${c.isNew ? 'New · ' : ''}${c.next}`,
      to: `checks${qa ? '?role=qa' : ''}`,
    })),
    ...(matches.data ?? []).map((m) => ({
      key: `m:${m.id}`,
      kind: 'match' as const,
      rank: 60 + (SEVERITY_RANK[m.rule.severity] ?? 0) * 5,
      endpointId: m.endpointId,
      text: `${m.rule.name} ${m.endpoint?.pathTemplate ?? ''}`,
      title: <span>{m.rule.name}{m.endpoint && <span className="ml-2 font-mono text-xs text-dim">{m.endpoint.method} {m.endpoint.pathTemplate}</span>}</span>,
      why: m.reasons.join(' · '),
      to: m.endpointId ? `endpoints/${m.endpointId}?tab=signals` : 'rules',
      actions: <>{small('Reviewed', () => setMatch.mutate({ id: m.id, status: 'reviewed' }), true)}{small('Dismiss', () => setMatch.mutate({ id: m.id, status: 'dismissed' }))}</>,
    })),
    ...(leads.data?.leads ?? []).map((l) => ({
      key: `l:${l.id}`,
      kind: 'lead' as const,
      rank: 40 + (SEVERITY_RANK[l.severity] ?? 0) * 5,
      text: `${l.title} ${l.location}`,
      title: <span>{l.title}<span className="ml-2 font-mono text-xs text-dim">{l.location}</span></span>,
      why: `${l.tool} · ${l.kind} · ${l.severity}`,
      to: 'leads',
      actions: <>{small('Done', () => setLead.mutate({ id: l.id, status: 'done' }), true)}{small('Dismiss', () => setLead.mutate({ id: l.id, status: 'dismissed' }))}</>,
    })),
    // Unchecked model ideas: one row per endpoint, not one per idea.
    ...[...ideasByEndpoint].map(([endpointId, list]) => {
      const e = epById.get(endpointId);
      const best = list.some((h) => h.strength === 'strong') ? 20 : list.some((h) => h.strength === 'some') ? 10 : 0;
      const models = [...new Set(list.map((h) => h.model ?? h.source))].join(', ');
      return {
        key: `h:${endpointId}`,
        kind: 'idea' as const,
        rank: 30 + best + Math.min(5, list.length),
        endpointId,
        text: `${list.map((h) => h.title).join(' ')} ${e?.pathTemplate ?? ''}`,
        title: <span className="flex min-w-0 items-center gap-1.5">{list.length} idea{list.length === 1 ? '' : 's'} to check{e && <><Method m={e.method} /><span className="truncate font-mono text-xs text-dim">{e.pathTemplate}</span></>}</span>,
        why: `${list.slice(0, 2).map((h) => h.title).join(' · ')}${list.length > 2 ? ` · +${list.length - 2} more` : ''} · ${models}`,
        to: `endpoints/${endpointId}?tab=ideas`,
      };
    }),
  ];
  // The chip counts ideas, though they are listed one row per endpoint.
  const counts = Object.fromEntries(KINDS.map((k) => [k.id, k.id === 'idea' ? listed.length : items.filter((i) => i.kind === k.id).length])) as Record<Kind, number>;
  // The shared filter: rows about an endpoint are matched on it; leads on their text.
  const passes = (i: Item) => {
    if (!work.active) return true;
    const e = i.endpointId ? epById.get(i.endpointId) : undefined;
    if (e) return matchesFilter(e, insById.get(e.id), work.filter);
    return !work.filter.q || i.text.toLowerCase().includes(work.filter.q.toLowerCase());
  };
  const shown = items.filter((i) => (!only || i.kind === only) && passes(i)).sort((a, b) => b.rank - a.rank);
  const loading = next.isLoading || matches.isLoading || leads.isLoading || hyps.isLoading || checks.isLoading;
  const navigate = useNavigate();
  const [cursor, setCursor] = useState<string | null>(null);
  useListKeys(shown.map((i) => i.key), cursor, (k) => {
    setCursor(k);
    document.getElementById(`review-${k}`)?.scrollIntoView({ block: 'nearest' });
  });
  useEffect(() => {
    const onEnter = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== 'Enter' || !cursor || (t && /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(t.tagName))) return;
      const item = shown.find((i) => i.key === cursor);
      if (item) navigate(`/p/${programId}/${item.to}`);
    };
    window.addEventListener('keydown', onEnter);
    return () => window.removeEventListener('keydown', onEnter);
  }, [cursor, shown, navigate, programId]);

  // The row you are on (j / k or a click) shows its endpoint and context beside the list.
  const current = shown.find((i) => i.key === cursor) ?? shown[0] ?? null;
  const list = (
    <ul className="divide-y divide-line rounded-xl border border-line bg-panel" aria-label="Waiting for review">
      {shown.map((i) => {
        const K = KINDS.find((k) => k.id === i.kind)!;
        const on = current?.key === i.key;
        return (
          <li key={i.key} id={`review-${i.key}`} aria-current={on ? 'true' : undefined} className={cn('px-2.5 py-2', on && 'bg-accent/10')}>
            <button type="button" onClick={() => setCursor(i.key)} className="flex w-full min-w-0 items-start gap-2 text-left">
              <K.icon className={cn('mt-0.5 h-4 w-4 shrink-0', i.kind === 'idea' ? 'text-violet' : 'text-dim')} aria-label={K.label} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{i.title}</span>
                <span className="block truncate text-xs text-faint">{i.why}</span>
              </span>
            </button>
            {(on || i.actions) && (
              <div className="mt-1 flex items-center gap-1 pl-6">
                {on && <Link to={`/p/${programId}/${i.to}`} className="rounded px-2 py-0.5 text-[11px] text-accent hover:underline">Open</Link>}
                {i.actions}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
  const middle = current && !current.endpointId ? (
    <div className="rounded-xl border border-line bg-panel p-4 text-sm">
      <div className="font-medium">{current.title}</div>
      <p className="mt-1 text-dim">{current.why}</p>
      <p className="mt-3 text-xs text-faint">This item is not tied to one endpoint.</p>
      <Link to={`/p/${programId}/${current.to}`} className="mt-2 inline-block text-accent hover:underline">Open it →</Link>
    </div>
  ) : undefined;

  return (
    <div>
      <PageHeader title="Next to test" help="review" subtitle="Everything waiting for you in one list: endpoints to test next, what the traffic checks found, new watch-rule matches, open tool leads and AI ideas nobody has checked. Suggestions only: what you see in the responses decides." />
      <FilterBar programId={programId} />
      <div className="mb-3 flex flex-wrap gap-1" role="group" aria-label="Show">
        <button type="button" onClick={() => setParams({})} className={cn('rounded-md border px-3 py-1 text-xs', !only ? 'border-accent/60 bg-accent/10 text-ink' : 'border-line text-dim hover:text-ink')}>All ({items.length})</button>
        {KINDS.map((k) => (
          <button key={k.id} type="button" onClick={() => setParams({ kind: k.id })} className={cn('flex items-center gap-1.5 rounded-md border px-3 py-1 text-xs', only === k.id ? 'border-accent/60 bg-accent/10 text-ink' : 'border-line text-dim hover:text-ink')}>
            <k.icon className="h-3.5 w-3.5" aria-hidden /> {k.label} ({counts[k.id]})
          </button>
        ))}
        {smallCount > 0 && (
          <button
            type="button"
            onClick={() => setParams((p) => { const n = new URLSearchParams(p); if (showSmall) n.delete('small'); else n.set('small', '1'); return n; })}
            className="ml-auto rounded-md px-2 py-1 text-xs text-faint hover:text-ink"
            title={`Ideas from models of ${SMALL_MODEL_B}B or less are often wrong, so they stay off until you show them`}
          >
            {showSmall ? 'Hide ideas from small models' : `${smallCount} idea${smallCount === 1 ? '' : 's'} from small models hidden · show`}
          </button>
        )}
      </div>
      {!loading && shown.length === 0 && <Empty title="Nothing waiting">Import traffic or run your tools; new work shows up here.</Empty>}
      {shown.length > 0 && <ThreePane list={list} programId={programId} endpointId={current?.endpointId ?? null} {...(middle && { middle })} />}
      <ErrorNote error={next.error ?? checks.error ?? matches.error ?? leads.error ?? hyps.error ?? setMatch.error ?? setLead.error ?? setReview.error} />
      <p className="mt-3 text-xs text-faint">
        Keys: <kbd>j</kbd> / <kbd>k</kbd> move (the endpoint and its context follow), <kbd>Enter</kbd> opens the item's own page. Each full list has its own tab above; also <Link className="hover:text-accent" to={`/p/${programId}/rules`}>Watch rules</Link> · <Link className="hover:text-accent" to={`/p/${programId}/leads`}>Leads</Link> · <Link className="hover:text-accent" to={`/p/${programId}/findings`}>Findings</Link>
      </p>
    </div>
  );
}

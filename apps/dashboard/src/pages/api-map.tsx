import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, Crosshair, Link2, Maximize2, Search, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useGraphInsight } from '../components/graph/insight';
import { ReasonChip, useQaMode } from '../components/reason-chip';
import { EndpointRow, isDone, TestedBar } from '../components/map-parts';
import { cn, Empty, Method, StatusCode } from '../components/ui';
import { MapHeader } from '../components/map-header';
import { useMapFocus } from '../lib/map-focus';
import { GetStarted } from '../components/get-started';
import { api, type EdgeKind, type Endpoint, graphApi, type RelationEdge } from '../lib/api';
import { fmtInt, fmtTime } from '../lib/format';
import { matchesFilter, useWorkFilter } from '../lib/work-filter';
import { EDGE_STYLE } from './relations';
import { FilterBar } from '../components/filter-bar';
import { FullScreen } from '../components/full-screen';
import { FLOW_ROWS, FLOW_SIZES, type FlowSize, FlowMap, readFlowSize, saveFlowSize } from '../components/flow-map';

/*
 * The API map: one host, its endpoints grouped by resource as cards. Each
 * row says its method, path, requests, links and test state; click one for
 * its details and links beside the cards. Plain cards in a grid, so every
 * label stays readable at any window size. How endpoints connect is on the
 * Relationships tab.
 */

const GROUP_COLORS = ['var(--color-accent)', 'var(--color-steel)', 'var(--color-violet)', 'var(--color-rose)', 'var(--color-warn)', 'var(--color-info)'];
const SHORT: Record<EdgeKind, string> = { issues: 'issues token', 'same-credential': 'same credential', 'shares-id': 'shares ID' };
/** Rows a card shows before "Show N more". */
const ROWS = 6;

/** The resource an endpoint belongs to: the first path segment that is not "api", a version or an ID. */
export function resourceOf(pathTemplate: string): string {
  // GraphQL operations (/graphql#query.invoice) group by operation type.
  const hash = pathTemplate.indexOf('#');
  if (hash !== -1) return `${pathTemplate.slice(0, hash)} ${pathTemplate.slice(hash + 1).split('.')[0]}`;
  const segs = pathTemplate.split('/').filter(Boolean);
  const seg = segs.find((s) => s !== 'api' && !/^v\d+$/.test(s) && !s.startsWith('{'));
  return seg ? `/${seg}` : '/';
}

/** The path below the resource, so cards stay short: /api/orders/{id} in /orders reads "/{id}". */
function shortPath(pathTemplate: string, resource: string): string {
  // The group already says query or mutation: show the operation name only.
  if (pathTemplate.includes('#')) return pathTemplate.slice(pathTemplate.indexOf('#') + 1).split('.').slice(1).join('.');
  const i = pathTemplate.indexOf(resource);
  if (resource === '/' || i === -1) return pathTemplate;
  const rest = pathTemplate.slice(i + resource.length);
  return rest === '' ? resource : `…${rest}`;
}

export function ApiMap({ layout = 'cards' }: { layout?: 'cards' | 'flow' }) {
  const { programId = '' } = useParams();
  const eps = useQuery({ queryKey: ['program', programId, 'endpoints'], queryFn: () => api.endpoints(programId) });
  const rel = useQuery({ queryKey: ['program', programId, 'relations'], queryFn: () => graphApi.relations(programId) });
  const [hostPick, setHostPick] = useState<string | null>(null);
  const [linksOnly, setLinksOnly] = useState(false);
  const [q, setQ] = useState('');
  // Resource cards opened past their first rows ("Show N more").
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  const [flowSize, setFlowSize] = useState<FlowSize>(readFlowSize);
  const [full, setFull] = useState(false);
  // Esc leaves full screen, unless a details panel or menu had it first.
  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) setFull(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [full]);
  const fullOn = full && layout === 'flow';
  // The focused endpoint is shared by every view of the Map (?focus= in the address).
  const [selected, setSelected] = useMapFocus();
  const insight = useGraphInsight(programId);
  const work = useWorkFilter(programId);
  const qa = useQaMode();

  const hosts = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of eps.data ?? []) m.set(e.host, (m.get(e.host) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [eps.data]);
  // The "main API" is the host with the most endpoints, unless the user picks another.
  // Arriving focused on an endpoint (from another view or a link) opens its host.
  const focusHost = selected ? (eps.data?.find((e) => e.id === selected)?.host ?? null) : null;
  const host = work.filter.host ?? hostPick ?? focusHost ?? hosts[0]?.[0] ?? null;

  const model = useMemo(() => {
    if (!host || !eps.data) return null;
    const needle = q.trim().toLowerCase();
    const onHost = eps.data.filter((e) => e.host === host && matchesFilter(e, insight.byId.get(e.id), work.filter));
    const ids = new Set(onHost.map((e) => e.id));
    // Token and ID links only: "same credential" links every endpoint a user called.
    const links = (rel.data?.edges ?? []).filter((e) => e.kind !== 'same-credential' && ids.has(e.source) && ids.has(e.target) && e.source !== e.target);
    const degree = new Map<string, number>();
    for (const l of links) {
      degree.set(l.source, (degree.get(l.source) ?? 0) + 1);
      degree.set(l.target, (degree.get(l.target) ?? 0) + 1);
    }
    const groups = new Map<string, Endpoint[]>();
    for (const e of onHost) {
      if (linksOnly && !degree.get(e.id)) continue;
      if (needle && !`${e.method} ${e.pathTemplate}`.toLowerCase().includes(needle)) continue;
      const r = resourceOf(e.pathTemplate);
      groups.set(r, [...(groups.get(r) ?? []), e]);
    }
    // What to look at first leads: within a card, untested endpoints by score, then the rest;
    // cards by their highest untested score, so the resource most worth a look comes first.
    const todo = (e: Endpoint) => !isDone(insight.byId.get(e.id));
    const score = (e: Endpoint) => insight.byId.get(e.id)?.score ?? 0;
    const rowOrder = (a: Endpoint, b: Endpoint) => Number(todo(b)) - Number(todo(a)) || score(b) - score(a) || a.pathTemplate.localeCompare(b.pathTemplate) || a.method.localeCompare(b.method);
    const top = (rows: Endpoint[]) => Math.max(-1, ...rows.filter(todo).map(score));
    const cards = [...groups.entries()]
      .map(([name, rows]) => ({ name, rows: rows.sort(rowOrder) }))
      .sort((a, b) => top(b.rows) - top(a.rows) || a.name.localeCompare(b.name))
      .map((c, i) => ({ ...c, color: GROUP_COLORS[i % GROUP_COLORS.length]! }));
    // Start here: the five untested endpoints with the highest score, each with its reasons.
    const start = cards.flatMap((c) => c.rows).filter((e) => todo(e) && score(e) > 0).sort((a, b) => score(b) - score(a)).slice(0, 5);
    return { onHost, links, degree, cards, start };
  }, [host, eps.data, rel.data, linksOnly, q, work.filter, insight.byId]);

  const byId = useMemo(() => new Map((eps.data ?? []).map((e) => [e.id, e])), [eps.data]);
  const sel = selected ? byId.get(selected) : undefined;
  const selLinks = useMemo(
    () => (selected && rel.data ? rel.data.edges.filter((l) => l.source === selected || l.target === selected) : []),
    [selected, rel.data],
  );

  if (eps.data && eps.data.length === 0) {
    return (
      <div>
        <MapHeader lens={layout === 'flow' ? 'flow' : 'map'} />
        <Empty title="Nothing to map yet" action={<GetStarted />}>Import traffic first.</Empty>
      </div>
    );
  }

  const shown = model?.cards.flatMap((c) => c.rows) ?? [];
  const done = shown.filter((e) => isDone(insight.byId.get(e.id))).length;

  return (
    <div>
      <MapHeader lens={layout === 'flow' ? 'flow' : 'map'} />
      <FilterBar programId={programId} />
      <div className="mb-3 flex flex-wrap items-center gap-2" role="toolbar" aria-label="Map options">
        <label className="flex min-w-[14rem] flex-1 items-center gap-2 rounded-lg border border-line bg-panel px-2.5 py-1.5 text-xs text-dim focus-within:border-accent/60 sm:max-w-xs">
          <Search className="h-3.5 w-3.5" aria-hidden />
          <input aria-label="Find an endpoint" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find an endpoint…" className="min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-faint" />
        </label>
        {hosts.length > 1 && (
          <label className="flex items-center gap-2 rounded-lg border border-line bg-panel px-2.5 py-1.5 text-xs text-dim">
            Host
            <select
              value={host ?? ''}
              onChange={(e) => { setHostPick(e.target.value); setOpenGroups(new Set()); setSelected(null); }}
              className="bg-transparent font-mono text-ink outline-none"
            >
              {hosts.map(([h, n]) => <option key={h} value={h}>{h} ({n})</option>)}
            </select>
          </label>
        )}
        <button
          type="button"
          aria-pressed={linksOnly}
          onClick={() => setLinksOnly(!linksOnly)}
          title="Only endpoints that pass a token or share an ID with another endpoint"
          className={cn('flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs', linksOnly ? 'border-accent/60 bg-accent/10 text-ink' : 'border-line bg-panel text-dim hover:text-ink')}
        >
          <Link2 className="h-3.5 w-3.5" aria-hidden /> With links only
        </button>
        {model && (
          <span className="ml-auto flex flex-wrap items-center gap-3 text-xs text-dim">
            <span><span className="font-mono text-ink">{host}</span> · {model.cards.length} resource{model.cards.length === 1 ? '' : 's'} · {shown.length} endpoint{shown.length === 1 ? '' : 's'} · {fmtInt(shown.reduce((a, e) => a + e.hitCount, 0))} requests</span>
            <TestedBar done={done} total={shown.length} />
          </span>
        )}
      </div>
      {model && model.start.length > 0 && (
        <section aria-label="Start here" className="mb-4 rounded-xl border border-accent/40 bg-accent/5 px-3 py-2.5">
          <header className="mb-1.5 flex flex-wrap items-baseline gap-2">
            <Crosshair className="h-4 w-4 self-center text-accent" aria-hidden />
            <h2 className="text-sm font-semibold text-ink">Start here</h2>
            <span className="text-xs text-dim">Not tested yet and ranked highest by the queue score; the tags say why. Hover or tap a tag to read it.</span>
          </header>
          <ol className="grid gap-x-4 gap-y-1 lg:grid-cols-2">
            {model.start.map((e, i) => {
              const ins = insight.byId.get(e.id);
              return (
                <li key={e.id} className="flex min-w-0 flex-col gap-0.5 sm:flex-row sm:items-center">
                  <span className="hidden w-4 shrink-0 font-mono text-[11px] text-faint sm:inline">{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <EndpointRow method={e.method} path={e.pathTemplate} full={e.pathTemplate} insight={ins} identities={insight.identities} selected={selected === e.id} onSelect={() => setSelected(selected === e.id ? null : e.id)} />
                  </div>
                  <span className="flex shrink-0 flex-wrap gap-1 pl-2 sm:pl-0">{(ins?.reasons ?? []).slice(0, 2).map((r) => <ReasonChip key={r} reason={r} qa={qa} />)}</span>
                </li>
              );
            })}
          </ol>
        </section>
      )}
      <FullScreen on={fullOn} title={`Flow of ${host ?? 'the host'}`} onExit={() => setFull(false)}>
      <div className={cn('grid items-start gap-4', sel && 'xl:grid-cols-[minmax(0,1fr)_20rem]', fullOn && sel && 'grid-cols-[minmax(0,1fr)_20rem]')}>
        {layout === 'flow' ? (
          <div className="min-w-0">
            {model && host && model.cards.length > 0 && (
              <div className="mb-2 flex flex-wrap items-center gap-2 text-xs" role="toolbar" aria-label="Flow view">
                <span className="text-faint">Size</span>
                <div className="flex rounded-lg border border-line p-0.5" role="group" aria-label="Size">
                  {FLOW_SIZES.map(([k, label]) => (
                    <button key={k} type="button" aria-pressed={flowSize === k} onClick={() => { setFlowSize(k); saveFlowSize(k); }} className={cn('rounded-md px-2 py-0.5', flowSize === k ? 'bg-raised text-ink' : 'text-dim hover:text-ink')}>{label}</button>
                  ))}
                </div>
                {model.cards.some((c) => c.rows.length > FLOW_ROWS) && (
                  model.cards.every((c) => c.rows.length <= FLOW_ROWS || openGroups.has(c.name))
                    ? <button type="button" onClick={() => setOpenGroups(new Set())} className="rounded-lg border border-line px-2 py-1 text-dim hover:text-ink">Fold all</button>
                    : <button type="button" onClick={() => setOpenGroups(new Set(model.cards.map((c) => c.name)))} className="rounded-lg border border-line px-2 py-1 text-dim hover:text-ink">Open all</button>
                )}
                {!fullOn && (
                  <button type="button" onClick={() => setFull(true)} className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-line px-2 py-1 text-dim hover:text-ink">
                    <Maximize2 className="h-3.5 w-3.5" aria-hidden /> Full screen
                  </button>
                )}
              </div>
            )}
            {model && host && model.cards.length > 0 ? (
              <div className="overflow-x-auto rounded-xl border border-line bg-panel">
                <div className={flowSize === 'fit' ? 'min-w-[760px]' : cn('w-max', fullOn && 'mx-auto')}>
                  <FlowMap
                    size={flowSize}
                    host={host}
                    cards={model.cards}
                    insight={insight.byId}
                    degree={model.degree}
                    selected={selected}
                    onSelect={setSelected}
                    open={openGroups}
                    onToggle={(name) => setOpenGroups((o) => { const n = new Set(o); if (n.has(name)) n.delete(name); else n.add(name); return n; })}
                  />
                </div>
              </div>
            ) : model ? <p className="rounded-xl border border-dashed border-line px-4 py-6 text-sm text-dim">Nothing matches. Clear the search or the filters above.</p> : null}
            <p className="mt-2 text-[11px] text-faint">Bright: not tested yet, with its queue score. Dashed and faded: tested or skipped. Point at a resource or endpoint to light its branch; click an endpoint for its details beside the flow.</p>
          </div>
        ) : (
        <ul aria-label="API map" className="grid min-w-0 items-start gap-3 md:grid-cols-2 2xl:grid-cols-3">
            {model?.cards.map((c) => {
              const open = openGroups.has(c.name) || Boolean(selected && c.rows.slice(ROWS).some((e) => e.id === selected));
              const rows = open ? c.rows : c.rows.slice(0, ROWS);
              const cardDone = c.rows.filter((e) => isDone(insight.byId.get(e.id))).length;
              return (
                <li key={c.name} aria-label={`Resource ${c.name}`} className="rounded-xl border border-line bg-panel px-3 py-2.5">
                  <header className="mb-1.5 flex flex-wrap items-center gap-2">
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: c.color }} aria-hidden />
                    <h3 className="font-mono text-sm font-semibold text-ink">{c.name}</h3>
                    <span className="rounded-md border border-line px-1.5 font-mono text-[11px] text-dim">{c.rows.length}</span>
                    <TestedBar className="ml-auto" done={cardDone} total={c.rows.length} />
                  </header>
                  <ul className="space-y-0.5">
                    {rows.map((e) => (
                      <li key={e.id}>
                        <EndpointRow
                          method={e.method}
                          path={shortPath(e.pathTemplate, c.name)}
                          full={e.pathTemplate}
                          hits={e.hitCount}
                          links={model.degree.get(e.id)}
                          insight={insight.byId.get(e.id)}
                          identities={insight.identities}
                          selected={selected === e.id}
                          onSelect={() => setSelected(selected === e.id ? null : e.id)}
                        />
                      </li>
                    ))}
                  </ul>
                  {c.rows.length > ROWS && (
                    <button type="button" onClick={() => setOpenGroups((o) => { const n = new Set(o); if (n.has(c.name)) n.delete(c.name); else n.add(c.name); return n; })} className="mt-1 px-2 text-[11px] text-accent hover:underline">
                      {open ? 'Show fewer' : `Show ${c.rows.length - ROWS} more`}
                    </button>
                  )}
                </li>
              );
            })}
            {model && model.cards.length === 0 && <li className="rounded-xl border border-dashed border-line px-4 py-6 text-sm text-dim md:col-span-2">Nothing matches. Clear the search or the filters above.</li>}
          </ul>
        )}
        {sel && (
          <div className={cn('min-w-0 xl:sticky xl:top-4', fullOn && 'sticky top-0 max-h-[calc(100vh-5.5rem)] overflow-y-auto overscroll-contain')}>
            <SelectedPanel endpoint={sel} links={selLinks} byId={byId} programId={programId} onClose={() => setSelected(null)} onPick={(id) => setSelected(id)} />
          </div>
        )}
      </div>
      </FullScreen>
      <p className="mt-3 text-xs text-faint">
        The number with ↔ counts the token and ID links of an endpoint. Each link is a lead to check by hand, not a finding.{' '}
        <Link to={`/p/${programId}/relations${selected ? `?focus=${selected}` : ''}`} className="text-accent hover:underline">See how they connect on Relationships →</Link>
      </p>
    </div>
  );
}

function SelectedPanel({
  endpoint: e,
  links,
  byId,
  programId,
  onClose,
  onPick,
}: {
  endpoint: Endpoint;
  links: RelationEdge[];
  byId: Map<string, Endpoint>;
  programId: string;
  onClose: () => void;
  onPick: (id: string) => void;
}) {
  return (
    <div className="space-y-2">
      <section className="hud overflow-hidden !bg-panel" aria-label="Selected endpoint">
        <header className="flex items-center justify-between border-b border-line px-3 py-2">
          <span className="eyebrow">Selected endpoint</span>
          <button type="button" onClick={onClose} className="text-dim hover:text-ink" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </header>
        <div className="border-b border-accent/30 bg-accent/10 px-3 py-2 font-mono text-xs">
          <span className="font-semibold text-accent">{e.hitCount} REQUESTS</span>
          <span className="text-dim"> since {fmtTime(e.firstSeenAt)}</span>
        </div>
        <div className="space-y-3 px-3 py-3">
          <div className="flex items-start gap-2">
            <Method m={e.method} />
            <div className="min-w-0 break-all font-mono text-sm text-ink">{e.pathTemplate}</div>
          </div>
          <div className="font-mono text-xs text-dim">{e.host}</div>
          <div className="flex flex-wrap gap-2">
            {e.statuses.map((s) => (
              <span key={s} className="rounded-sm border border-line px-1.5 py-0.5"><StatusCode s={s} /></span>
            ))}
          </div>
          {(e.queryParams.length > 0 || e.bodyParams.length > 0) && (
            <dl className="space-y-1 text-xs">
              {e.queryParams.length > 0 && (
                <div><dt className="eyebrow !text-[10px]">Query params</dt><dd className="font-mono text-ink">{e.queryParams.join(', ')}</dd></div>
              )}
              {e.bodyParams.length > 0 && (
                <div><dt className="eyebrow !text-[10px]">Body params</dt><dd className="font-mono text-ink">{e.bodyParams.join(', ')}</dd></div>
              )}
            </dl>
          )}
          <Link
            to={`/p/${programId}/endpoints/${e.id}`}
            className="inline-flex items-center gap-1.5 rounded-md border border-accent bg-accent px-3 py-1.5 text-xs font-medium text-on-accent hover:bg-accent-strong"
          >
            Open case file <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
          </Link>
        </div>
      </section>
      <section className="hud !bg-panel" aria-label="Links of the selected endpoint">
        <header className="border-b border-line px-3 py-2 text-xs text-ink">Links ({links.length})</header>
        <ul className="divide-y divide-line">
          {links.length === 0 && <li className="px-3 py-2 text-xs text-dim">No links to other endpoints yet.</li>}
          {links.map((l, i) => {
            const otherId = l.source === e.id ? l.target : l.source;
            const other = byId.get(otherId);
            const dir = l.kind === 'issues' ? (l.source === e.id ? 'gives a token to' : 'gets its token from') : SHORT[l.kind];
            return (
              <li key={`${otherId}-${l.kind}-${i}`}>
                <button type="button" onClick={() => onPick(otherId)} className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-raised">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: EDGE_STYLE[l.kind].color }} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-mono text-xs text-ink">{other ? `${other.method} ${other.pathTemplate}` : otherId}</span>
                    <span className="block truncate text-[11px] text-dim">{l.evidence.slice(0, 2).join(', ')}</span>
                  </span>
                  <span className="shrink-0 text-[11px] text-dim">{dir}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

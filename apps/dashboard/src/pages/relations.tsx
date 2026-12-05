import { useQuery } from '@tanstack/react-query';
import { Maximize2 } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { FlowChain, sameSteps } from '../components/flow-chain';
import { PathPicker, shortestPath } from '../components/graph/insight';
import { cn, Method, Panel, Segmented } from '../components/ui';
import { MapHeader } from '../components/map-header';
import { FocusView } from '../components/graph/focus-view';
import { useGraphInsight } from '../components/graph/insight';
import { TokenFlows } from '../components/token-flow';
import { FullScreen } from '../components/full-screen';
import { FLOW_SIZES, type FlowSize, readFlowSize, saveFlowSize } from '../components/flow-map';
import { InvestigateView, type Subject } from '../components/investigate-view';
import { useMapFocus } from '../lib/map-focus';
import { api, type EdgeKind, type Endpoint, graphApi, type RelationEdge } from '../lib/api';

export const EDGE_STYLE: Record<EdgeKind, { label: string; color: string; dash?: string; describe: string }> = {
  issues: { label: 'issues credential to', color: 'var(--color-accent)', describe: 'A token or cookie returned by one endpoint is later sent to the other.' },
  'same-credential': { label: 'same credential', color: 'var(--color-warn)', dash: '5 4', describe: 'Both endpoints were called with the same masked token or cookie.' },
  'shares-id': { label: 'shares object ID', color: 'var(--color-violet)', describe: "An ID from one endpoint's path appears in the other's traffic. Worth an access-control check." },
};

const KINDS = Object.keys(EDGE_STYLE) as EdgeKind[];

/*
 * Tokens & IDs. First how tokens flow: who hands each kind out and where it
 * is sent, as lanes in fixed columns. Then one endpoint at a time: the endpoint in the middle and what
 * it is linked to as cards (or a table), with its evidence beside it. A path
 * between two endpoints reads as numbered steps; flows list one credential's
 * calls in time order. No whole-program drawing: past a handful of links it
 * is a tangle that says less than the cards.
 */
type View = 'endpoint' | 'tokens' | 'investigate' | 'paths';
const VIEWS: { value: View; label: string }[] = [
  { value: 'endpoint', label: 'Around one endpoint' },
  { value: 'tokens', label: 'How tokens flow' },
  { value: 'investigate', label: 'Investigate' },
  { value: 'paths', label: 'Paths and flows' },
];

/** How wide the token graphs are drawn; they scroll sideways when wider than the page. */
const GRAPH_WIDTH: Record<FlowSize, string> = { small: '760px', medium: '1100px', large: '1600px', fit: '100%' };

export function Relations() {
  const { programId = '' } = useParams();
  const [size, setSize] = useState<FlowSize>(readFlowSize);
  const [full, setFull] = useState(false);
  const [focus, setFocus] = useMapFocus();
  const [show, setShow] = useState<Record<EdgeKind, boolean>>({ issues: true, 'same-credential': true, 'shares-id': true });
  const rel = useQuery({ queryKey: ['program', programId, 'relations'], queryFn: () => graphApi.relations(programId) });
  const eps = useQuery({ queryKey: ['program', programId, 'endpoints'], queryFn: () => api.endpoints(programId) });
  const byId = useMemo(() => Object.fromEntries((eps.data ?? []).map((e) => [e.id, e])) as Record<string, Endpoint>, [eps.data]);
  const insight = useGraphInsight(programId);
  // Picking an endpoint in a token lane puts it in the middle of the cards below.
  // The investigated subject lives in the address (?inv=user:<id> or ?inv=id:<value>), so Back returns to it.
  const [params, setParams] = useSearchParams();
  const asked = params.get('show') as View | null;
  const view: View = asked && VIEWS.some((v) => v.value === asked) ? asked : params.get('inv') ? 'investigate' : 'endpoint';
  const show_ = (v: View, id?: string) => setParams((p) => {
    const next = new URLSearchParams(p);
    next.set('show', v);
    if (v !== 'investigate') next.delete('inv');
    if (id) next.set('focus', id);
    return next;
  }, { replace: true });
  // Picking an endpoint in a token lane or an investigation puts it in the middle.
  const pick = (id: string) => {
    setFocus(id);
    show_('endpoint', id);
  };
  const invRaw = params.get('inv');
  const subject: Subject | null = invRaw?.startsWith('user:') ? { kind: 'user', id: invRaw.slice(5) } : invRaw?.startsWith('id:') ? { kind: 'id', value: invRaw.slice(3) } : null;
  const setSubject = (s: Subject | null) => setParams((p) => {
    const next = new URLSearchParams(p);
    if (s) next.set('inv', s.kind === 'user' ? `user:${s.id}` : `id:${s.value}`);
    else next.delete('inv');
    return next;
  });
  const [path, setPath] = useState<{ from: string; to: string }>({ from: '', to: '' });
  const shownEdges = useMemo(() => (rel.data?.edges ?? []).filter((e) => show[e.kind] && byId[e.source] && byId[e.target]), [rel.data, byId, show]);
  const counts = useMemo(() => {
    const c = { issues: 0, 'same-credential': 0, 'shares-id': 0 } as Record<EdgeKind, number>;
    for (const e of rel.data?.edges ?? []) c[e.kind] += 1;
    return c;
  }, [rel.data]);
  // Path ends: every endpoint with a link, by name.
  const pathOptions = useMemo(() => {
    const ids = new Set(shownEdges.flatMap((e) => [e.source, e.target]));
    return [...ids].map((id) => ({ id, label: `${byId[id]!.method} ${byId[id]!.pathTemplate}` })).sort((a, b) => a.label.localeCompare(b.label));
  }, [shownEdges, byId]);
  const pathIdx = useMemo(() => (path.from && path.to ? shortestPath(shownEdges, path.from, path.to) : undefined), [shownEdges, path]);
  // The path as steps: each endpoint, and the link that leads to the next one.
  const steps = useMemo(() => {
    if (!pathIdx) return null;
    let at = path.from;
    const out: { id: string; via?: RelationEdge }[] = [{ id: at }];
    for (const i of pathIdx) {
      const e = shownEdges[i]!;
      at = e.source === at ? e.target : e.source;
      out.push({ id: at, via: e });
    }
    return out;
  }, [pathIdx, path.from, shownEdges]);

  return (
    <div>
      <MapHeader lens="relations" />
      {(rel.data?.widelyShared?.length ?? 0) > 0 && (
        <p role="note" className="mb-3 rounded-lg border border-line bg-raised px-3 py-2 text-xs text-dim">
          Not counted as “same credential” links: {rel.data!.widelyShared!.slice(0, 3).map((w) => <span key={w.fingerprint}><code className="font-mono text-ink">{w.kind}:{w.fingerprint}</code> on {w.endpoints} endpoints</span>).reduce<ReactNode[]>((a, x, i) => (i ? [...a, ', ', x] : [x]), [])}
          {rel.data!.widelyShared!.length > 3 && ` and ${rel.data!.widelyShared!.length - 3} more`}. A session sent to that many endpoints links everything to everything, which says nothing about how they relate.
        </p>
      )}
      <Segmented className="mb-3" label="Show" hideLabel value={view} onChange={(v) => show_(v)} options={VIEWS} />
      {(view === 'tokens' || view === 'investigate') && (<>
      {/* The two token graphs share one size and one full screen. */}
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs" role="toolbar" aria-label="Token graphs view">
        <span className="text-faint">Size</span>
        <div className="flex rounded-lg border border-line p-0.5" role="group" aria-label="Size">
          {FLOW_SIZES.map(([k, label]) => (
            <button key={k} type="button" aria-pressed={size === k} onClick={() => { setSize(k); saveFlowSize(k); }} className={cn('rounded-md px-2 py-0.5', size === k ? 'bg-raised text-ink' : 'text-dim hover:text-ink')}>{label}</button>
          ))}
        </div>
        {!full && (
          <button type="button" onClick={() => setFull(true)} className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-line px-2 py-1 text-dim hover:text-ink">
            <Maximize2 className="h-3.5 w-3.5" aria-hidden /> Full screen
          </button>
        )}
      </div>
      <FullScreen on={full} title="Tokens & IDs" onExit={() => setFull(false)}>
        <div className="overflow-x-auto">
          <div style={{ width: GRAPH_WIDTH[size], maxWidth: size === 'fit' ? '100%' : undefined }}>
            {view === 'tokens' && rel.data?.tokenFlows && <TokenFlows flows={rel.data.tokenFlows} byId={byId} insight={insight.byId} identities={insight.identities} selected={focus} onSelect={pick} />}
            {view === 'investigate' && <InvestigateView programId={programId} identities={[...insight.identities.values()]} subject={subject} setSubject={setSubject} onEndpoint={pick} />}
          </div>
        </div>
      </FullScreen>
      </>)}
      {view === 'endpoint' && (<>
      <h2 id="around-endpoint" className="mb-2 scroll-mt-4 text-sm font-semibold text-ink">Around one endpoint</h2>
      <div className="mb-4 flex flex-wrap items-center gap-2" role="group" aria-label="Link types">
        {KINDS.map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={show[k]}
            title={EDGE_STYLE[k].describe}
            onClick={() => setShow({ ...show, [k]: !show[k] })}
            className={cn(
              'inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm transition',
              show[k] ? 'border-line-hot bg-panel text-ink' : 'border-line bg-transparent text-faint line-through',
            )}
          >
            <span className="inline-block h-2 w-2 rounded-full" style={{ background: EDGE_STYLE[k].color }} aria-hidden />
            {EDGE_STYLE[k].label}
            <span className="font-mono text-xs text-dim">{counts[k]}</span>
          </button>
        ))}
      </div>
      {rel.data && rel.data.edges.length === 0 && (
        <p role="note" className="mb-3 text-sm text-dim">No relationships found yet. Links appear when traffic contains credentials or IDs shared across endpoints.</p>
      )}
      <FocusView programId={programId} edges={shownEdges} byId={byId} style={EDGE_STYLE} focus={focus} setFocus={setFocus} />
      </>)}
      {view === 'paths' && (<>
      <Panel title="Path between two endpoints">
        <p className="mb-2 text-xs text-dim">How one endpoint reaches another through tokens and IDs, one step at a time.</p>
        <PathPicker options={pathOptions} from={path.from} to={path.to} onChange={(from, to) => setPath({ from, to })} result={pathIdx === undefined ? undefined : pathIdx === null ? null : pathIdx.length} />
        {steps && (
          <ol aria-label="Path steps" className="mt-3 space-y-1">
            {steps.map((st, i) => (
              <li key={`${st.id}-${i}`} className="flex flex-wrap items-center gap-2 text-xs">
                {st.via && (
                  <span className="flex w-full items-center gap-1.5 pl-8 text-[11px] text-faint">
                    <span className="h-1.5 w-1.5 rounded-full" style={{ background: EDGE_STYLE[st.via.kind].color }} aria-hidden />
                    {EDGE_STYLE[st.via.kind].label}{st.via.evidence[0] ? <code className="rounded border border-line px-1 font-mono text-[10px]">{st.via.evidence[0]}</code> : null} ↓
                  </span>
                )}
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-accent/60 font-mono text-[11px] text-accent">{i + 1}</span>
                <button type="button" onClick={() => pick(st.id)} className="flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 hover:bg-raised" title="Put this endpoint in the middle">
                  <Method m={byId[st.id]!.method} /><span className="truncate font-mono text-ink">{byId[st.id]!.pathTemplate}</span>
                </button>
              </li>
            ))}
          </ol>
        )}
        {pathIdx === null && <p className="mt-2 text-xs text-dim">No chain of links joins these two endpoints.</p>}
      </Panel>
      <Panel title="Flows (one credential, in time order)" className="mt-4">
        <div className="space-y-3">
          {rel.data?.flows.length === 0 && <p className="text-sm text-dim">No multi-step flows yet.</p>}
          {sameSteps(rel.data?.flows ?? []).slice(0, 20).map(({ flow, also }) => <FlowChain key={flow.fingerprint} flow={flow} also={also} endpoints={byId} programId={programId} />)}
        </div>
      </Panel>
      </>)}
    </div>
  );
}

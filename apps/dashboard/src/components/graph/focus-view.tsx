import { Crosshair, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import type { EdgeKind, Endpoint, RelationEdge } from '../../lib/api';
import { FocusPanel } from '../map-header';
import { cn, Method, Segmented } from '../ui';
import { EndpointEvidence } from './endpoint-evidence';
import { AccessDiagram } from './access-diagram';
import { LinkPanel } from './insight';
import { ConnectionBoard, type Related } from './connection-board';

/*
 * Relationships, one neighbourhood at a time: the selected operation in the
 * middle, everything linked to it as cards grouped by kind of link (or as a
 * table), and beside it the evidence: its stored requests, or the link you
 * picked. The selection is never swapped for a better connected endpoint.
 */

type Style = Record<EdgeKind, { label: string; color: string; describe: string }>;
const TAG: Record<EdgeKind, string> = { issues: 'Token', 'same-credential': 'Cred', 'shares-id': 'ID' };

export function FocusView({ programId, edges, byId, style, focus, setFocus }: {
  programId: string;
  edges: RelationEdge[];
  byId: Record<string, Endpoint>;
  style: Style;
  focus: string | null;
  setFocus: (id: string | null) => void;
}) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const [edgeIdx, setEdgeIdx] = useState(0);

  const [order, setOrder] = useState<'path' | 'links'>('path');
  const degree = useMemo(() => {
    const n = new Map<string, number>();
    for (const e of edges) {
      n.set(e.source, (n.get(e.source) ?? 0) + 1);
      n.set(e.target, (n.get(e.target) ?? 0) + 1);
    }
    return n;
  }, [edges]);
  const byPath = useMemo(() => Object.values(byId).sort((a, b) => a.host.localeCompare(b.host) || a.pathTemplate.localeCompare(b.pathTemplate) || a.method.localeCompare(b.method)), [byId]);
  const center = focus && byId[focus] ? focus : (byPath.find((e) => degree.has(e.id)) ?? byPath[0])?.id ?? null;
  const ep = center ? byId[center] : undefined;

  const hood = useMemo(() => {
    const pairs = new Map<string, RelationEdge[]>();
    const related: Related[] = [];
    if (!center) return { pairs, related };
    for (const e of edges) {
      const other = e.source === center ? e.target : e.target === center ? e.source : null;
      if (!other || !byId[other]) continue;
      pairs.set(other, [...(pairs.get(other) ?? []), e]);
      const o = byId[other]!;
      related.push({ kind: e.kind, direction: e.kind !== 'issues' ? 'with' : e.source === center ? 'issues-to' : 'issued-by', evidence: e.evidence, endpoint: { id: o.id, method: o.method, host: o.host, pathTemplate: o.pathTemplate } });
    }
    return { pairs, related };
  }, [center, edges, byId]);

  const pickedId = sel;
  const pickedRels = pickedId ? hood.pairs.get(pickedId) ?? [] : [];
  const pickedEdge = pickedRels[Math.min(edgeIdx, pickedRels.length - 1)];
  const filtered = byPath.filter((e) => !q || `${e.method} ${e.host}${e.pathTemplate}`.toLowerCase().includes(q.toLowerCase()));
  const listed = order === 'links' ? [...filtered].sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0)) : filtered;
  // Operations under their host and first path segment, when listed by path.
  const groupOf = (e: Endpoint) => `${e.host} /${e.pathTemplate.split('/').filter(Boolean).slice(0, e.pathTemplate.startsWith('/api/') ? 2 : 1).join('/')}`;
  const choose = (id: string) => {
    setSel(null);
    setEdgeIdx(0);
    setFocus(id);
  };

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[15rem_minmax(0,1fr)] xl:grid-cols-[15rem_minmax(0,1fr)_19rem] 2xl:grid-cols-[17rem_minmax(0,1fr)_21rem]">
      <section aria-label="Operations" className="hud flex max-h-[600px] flex-col px-3 py-3">
        <label className="mb-2 flex items-center gap-2 rounded-lg border border-line bg-raised px-2.5 py-1.5 text-xs text-dim focus-within:border-accent/60">
          <Search className="h-3.5 w-3.5" aria-hidden />
          <input aria-label="Find an endpoint" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find an endpoint…" className="min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-faint" />
        </label>
        <div className="mb-2"><Segmented label="Order" hideLabel value={order} onChange={setOrder} options={[{ value: 'path', label: 'By path' }, { value: 'links', label: 'Most connected' }]} /></div>
        <ol className="-mx-1 min-h-0 flex-1 overflow-y-auto">
          {listed.map((e, i) => (
            <li key={e.id}>
              {order === 'path' && (i === 0 || groupOf(listed[i - 1]!) !== groupOf(e)) && <div className="truncate px-2 pt-2 pb-0.5 text-[10px] text-faint">{groupOf(e)}</div>}
              <button type="button" aria-pressed={e.id === center} title={`${e.method} ${e.host}${e.pathTemplate}`} onClick={() => choose(e.id)} className={cn('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left', e.id === center ? 'bg-accent/10 ring-1 ring-accent/40' : 'hover:bg-raised')}>
                <Method m={e.method} />
                <span className="min-w-0 flex-1 truncate font-mono text-xs text-ink" dir="rtl"><bdi>{e.pathTemplate}</bdi></span>
                <span className="font-mono text-[11px] text-dim" aria-label={`${degree.get(e.id) ?? 0} links`}>{degree.get(e.id) ?? 0}</span>
              </button>
            </li>
          ))}
          {!listed.length && <li className="px-2 py-2 text-xs text-faint">No match.</li>}
        </ol>
      </section>

      <section aria-label="Focused neighbourhood" className="min-w-0">
        {ep ? (
          <>
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="flex min-w-0 items-center gap-2 text-base font-semibold text-ink"><Method m={ep.method} /><span className="min-w-0 break-all font-mono text-sm">{ep.pathTemplate}</span></h2>
              <span className="text-xs text-faint">{hood.pairs.size} linked · grouped by how they are linked</span>
            </div>
            <AccessDiagram programId={programId} endpointId={ep.id} />
            {hood.related.length ? (
              <ConnectionBoard key={ep.id} label="Focused links" center={ep} related={hood.related} selected={sel} onSelect={(id) => { setSel(sel === id ? null : id); setEdgeIdx(0); }} />
            ) : (
              <p className="rounded-xl border border-dashed border-line px-4 py-6 text-sm text-dim">No links of the types shown were observed for this operation. Its stored requests are in the evidence panel.</p>
            )}
          </>
        ) : (
          <p className="rounded-xl border border-dashed border-line px-4 py-6 text-sm text-dim">No observations yet. Bring traffic in to select an operation.</p>
        )}
      </section>

      <aside aria-label="Connection evidence" className="space-y-3 self-start lg:col-span-2 xl:col-span-1">
        {pickedId && byId[pickedId] ? (
          <div className="hud px-4 py-4">
            <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-violet">Observed association</div>
            <div className="mt-1.5 flex items-center gap-2"><Method m={byId[pickedId]!.method} /><span className="break-all font-mono text-xs text-ink">{byId[pickedId]!.pathTemplate}</span></div>
            <p className="mt-2 text-[11px] text-faint">Evidence that the two endpoints touch the same value, not a confirmed issue.</p>
            {pickedRels.length > 1 && (
              <div className="mt-3 flex flex-wrap gap-1" role="group" aria-label="Link kinds">
                {pickedRels.map((r, i) => (
                  <button key={i} type="button" aria-pressed={i === edgeIdx} onClick={() => setEdgeIdx(i)} className={cn('rounded-md border px-2 py-1 text-[11px]', i === edgeIdx ? 'border-accent/60 bg-accent/10 text-ink' : 'border-line text-dim hover:text-ink')}>
                    {style[r.kind].label}
                  </button>
                ))}
              </div>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={() => choose(pickedId)} className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-on-accent hover:bg-accent-strong"><Crosshair className="h-3.5 w-3.5" aria-hidden /> Focus here</button>
              <Link to={`/p/${programId}/endpoints/${pickedId}`} className="rounded-lg border border-line px-3 py-1.5 text-xs text-dim hover:border-line-hot hover:text-ink">Open endpoint</Link>
            </div>
          </div>
        ) : null}
        {pickedEdge ? (
          <LinkPanel programId={programId} link={pickedEdge} onClose={() => setSel(null)} />
        ) : (
          <>
            {ep && <EndpointEvidence key={ep.id} programId={programId} endpoint={ep} />}
            {focus && <div className="hud"><FocusPanel programId={programId} /></div>}
            <details className="hud px-4 py-3">
              <summary className="cursor-pointer text-sm font-semibold text-ink">What the link types mean</summary>
              <p className="mt-1 text-xs text-dim">Click a linked endpoint to see what was observed and open the requests behind it.</p>
              <ul className="mt-3 space-y-2">
                {(Object.keys(style) as EdgeKind[]).map((k) => (
                  <li key={k} className="flex items-start gap-2 text-xs">
                    <span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ background: style[k].color }} aria-hidden />
                    <span><span className="text-ink">{TAG[k]}</span> <span className="text-dim">· {style[k].label}</span><br /><span className="text-faint">{style[k].describe}</span></span>
                  </li>
                ))}
              </ul>
            </details>
          </>
        )}
      </aside>
    </div>
  );
}

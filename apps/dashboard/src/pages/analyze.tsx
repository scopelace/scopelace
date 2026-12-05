import { useQuery } from '@tanstack/react-query';
import { GitCompareArrows } from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router';
import { AccessDiagram } from '../components/graph/access-diagram';
import { ObservationFacts } from '../components/graph/endpoint-evidence';
import { HttpView } from '../components/http-view';
import { cn, Empty, ErrorNote, Method, PageHeader, Panel, Skeleton, StatusCode } from '../components/ui';
import { api, insightApi, testCasesApi } from '../lib/api';
import { sourceLabel } from '../lib/evidence';
import { fmtTime } from '../lib/format';
import { evidenceGaps } from '../lib/gaps';

/*
 * Send to Analysis: one operation with everything stored about it on one
 * screen. Its requests, the selected one in full, who reached it, what the
 * evidence does not cover, and its test cards. Reads only; works without a
 * model.
 */
export function AnalyzePage() {
  const { programId = '', endpointId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const eps = useQuery({ queryKey: ['program', programId, 'endpoints'], queryFn: () => api.endpoints(programId) });
  const list = useQuery({ queryKey: ['program', programId, 'exchanges', 'analyze', endpointId], queryFn: () => api.exchanges(programId, { endpointId, take: 100 }) });
  const matrix = useQuery({ queryKey: ['program', programId, 'auth-matrix'], queryFn: () => insightApi.matrix(programId) });
  const cases = useQuery({ queryKey: ['program', programId, 'test-cases'], queryFn: () => testCasesApi.list(programId) });
  const rows = list.data ?? [];
  const selected = rows.find((r) => r.id === params.get('request')) ?? rows[0];
  const full = useQuery({ queryKey: ['program', programId, 'exchange', selected?.id], queryFn: () => api.exchange(programId, selected!.id), enabled: Boolean(selected) });
  const ep = eps.data?.find((e) => e.id === endpointId);
  if (eps.isSuccess && !ep) return <Empty title="That operation is not in this program" />;
  if (!ep || list.isPending) return <><ErrorNote error={list.error ?? eps.error} /><Skeleton /></>;
  const mine = (cases.data ?? []).filter((c) => c.endpoint?.id === endpointId);
  const cells = matrix.data?.rows.find((r) => r.endpoint.id === endpointId)?.cells ?? {};
  const gaps = matrix.data && cases.data ? evidenceGaps({ users: matrix.data.identities.map((i) => ({ id: i.id, label: i.label })), called: Object.keys(cells), requests: rows, cases: mine }) : null;
  const pick = (id: string) => setParams((p) => { const n = new URLSearchParams(p); n.set('request', id); return n; }, { replace: true });
  const other = rows.find((r) => r.id !== selected?.id && r.status !== selected?.status) ?? rows.find((r) => r.id !== selected?.id);
  const tool = 'inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-xs text-dim hover:border-line-hot hover:text-ink';

  return (
    <div>
      <PageHeader title="Analysis" subtitle="Everything stored about one operation. Nothing is sent anywhere." />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Method m={ep.method} /><span className="break-all font-mono text-sm text-ink">{ep.pathTemplate}</span><span className="text-xs text-faint">{ep.host}</span>
        <span className="ml-auto flex flex-wrap gap-2">
          <Link to={`/p/${programId}/card/new?endpoint=${ep.id}`} className="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-on-accent hover:bg-accent-strong">New test card</Link>
          <Link to={`/p/${programId}/relations?focus=${ep.id}`} className={tool}>Show on map</Link>
          <Link to={`/p/${programId}/endpoints/${ep.id}`} className={tool}>Endpoint page</Link>
        </span>
      </div>
      <div className="grid items-start gap-3 xl:grid-cols-[16rem_minmax(0,1fr)_21rem]">
        <Panel title={`Requests · ${rows.length}`}>
          <ul aria-label="Stored requests" className="max-h-[32rem] overflow-y-auto">
            {rows.map((r) => (
              <li key={r.id}>
                <button type="button" aria-pressed={r.id === selected?.id} onClick={() => pick(r.id)} className={cn('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs', r.id === selected?.id ? 'bg-accent/10 ring-1 ring-accent/40' : 'hover:bg-raised')}>
                  <StatusCode s={r.status} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-mono text-ink">{r.path}</span>
                    <span className="block truncate text-[11px] text-faint">{r.capturedAt ? fmtTime(r.capturedAt) : 'capture time unavailable'} · {sourceLabel(r.source)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {!rows.length && <p className="text-xs text-dim">No stored requests.</p>}
        </Panel>
        <div className="min-w-0 space-y-3">
          <AccessDiagram programId={programId} endpointId={endpointId} />
          {selected && (
            <div className="hud px-4 py-3">
              <ObservationFacts row={selected} />
              <div className="mt-2 flex flex-wrap gap-2">
                <Link to={`/p/${programId}/traffic?endpointId=${ep.id}&open=${selected.id}`} className={tool}>Open in Traffic</Link>
                {other && <Link to={`/p/${programId}/compare?a=${selected.id}&b=${other.id}`} className={tool}><GitCompareArrows className="h-3.5 w-3.5" aria-hidden /> Compare with another</Link>}
              </div>
            </div>
          )}
          {full.data && (
            <div className="grid gap-3 2xl:grid-cols-2">
              <Panel title="Request"><HttpView exchange={full.data} part="request" className="max-h-96" /></Panel>
              <Panel title={`Response · ${full.data.status}`}><HttpView exchange={full.data} part="response" className="max-h-96" /></Panel>
            </div>
          )}
        </div>
        <div className="space-y-3">
          <Panel title="Not covered yet">
            {gaps === null ? <p className="text-xs text-faint">Reading the evidence…</p> : gaps.length ? (
              <ul aria-label="Not covered yet" className="list-disc space-y-1 pl-4 text-sm text-dim">{gaps.map((g) => <li key={g}>{g}</li>)}</ul>
            ) : <p className="text-sm text-dim">Every named user, a signed-out request, a refusal and a verdict are on record.</p>}
            <p className="mt-2 text-[11px] text-faint">From stored records only. A gap is not a weakness.</p>
          </Panel>
          <Panel title="Ask the local model">
            <p className="text-sm text-dim">Questions about one request are asked on the endpoint page, with your model on this computer.</p>
            <Link to={`/p/${programId}/endpoints/${ep.id}?tab=requests${selected ? `&request=${selected.id}` : ''}`} className={cn(tool, 'mt-2')}>Open with this request</Link>
          </Panel>
          <Panel title={`Test cards · ${mine.length}`}>
            {mine.length ? (
              <ul className="space-y-1 text-sm">{mine.map((c) => <li key={c.id}><Link to={`/p/${programId}/card/${c.id}`} className="text-accent hover:underline">{c.ref} {c.title}</Link></li>)}</ul>
            ) : <p className="text-sm text-dim">None yet.</p>}
          </Panel>
        </div>
      </div>
    </div>
  );
}

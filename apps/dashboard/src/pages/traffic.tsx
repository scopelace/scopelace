import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, GitCompareArrows, PencilLine, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { QueryBar } from '../components/query-bar';
import { TrafficOverview } from '../components/traffic-overview';
import { RequestEditor } from '../components/request-editor';
import { type WsFrame, WsFrames } from '../components/ws-frames';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { prettyBody, RedactedText } from '../components/redacted-text';
import { cn, CopyButton, Empty, Method, PageHeader, Panel, Segmented, StatusCode } from '../components/ui';
import { TrafficStrip } from '../components/traffic-strip';
import { ObservationFacts } from '../components/graph/endpoint-evidence';
import { dayBound, sourceLabel, timeZone } from '../lib/evidence';
import { recall, remember } from '../lib/view-memory';
import { curlCommand, rawRequest } from '../lib/http-text';
import { useListKeys } from './endpoints';
import { api, type NameValue } from '../lib/api';
import { explainHeader } from '../lib/explain';
import { fmtBytes, fmtTime } from '../lib/format';
import { RealValuesNote } from '../components/real-values-note';
import { useRealValues } from '../lib/real-values';
import { LongText } from '../components/long-text';
import { readablePath } from '../lib/readable-path';

function Headers({ list, explain }: { list: NameValue[]; explain: boolean }) {
  return (
    <table className="w-full text-xs">
      <tbody>
        {list.map((h, i) => (
          <tr key={`${h.name}-${i}`} className="border-t border-line align-top">
            <td className="w-48 py-1 pr-3 font-mono text-dim">{h.name}</td>
            <td className="break-all py-1 font-mono">
              <LongText lines={3} length={h.value.length}><RedactedText text={h.value} /></LongText>
              {explain && explainHeader(h.name) && <p className="mt-1 font-sans text-[11px] text-accent">{explainHeader(h.name)}</p>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Body({ text, mimeType }: { text?: string | undefined; mimeType?: string | undefined }) {
  if (!text) return <p className="text-xs text-faint">No body</p>;
  return (
    <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-raised p-3 font-mono text-xs">
      <RedactedText text={prettyBody(text, mimeType)} />
    </pre>
  );
}

/**
 * One request in full. On wide screens it sits beside the list (the list
 * stays usable, j / k move through it); on narrow ones it slides over it.
 */
type Side = 'request' | 'response' | 'both';
const SIDE_KEY = 'scopelace.traffic-side';

function Section({ title, children, aside }: { title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="mb-4">
      <h3 className="mb-1.5 flex items-center justify-between text-[11px] font-medium uppercase tracking-[0.14em] text-faint">{title}{aside}</h3>
      {children}
    </section>
  );
}

function Detail({ programId, id, onClose }: { programId: string; id: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['program', programId, 'exchange', id], queryFn: () => api.exchange(programId, id) });
  const [explain, setExplain] = useState(false);
  const [edit, setEdit] = useState(false);
  const [side, setSideState] = useState<Side>(() => {
    try {
      const v = localStorage.getItem(SIDE_KEY);
      return v === 'request' || v === 'response' || v === 'both' ? v : 'both';
    } catch {
      return 'both';
    }
  });
  const setSide = (v: Side) => {
    setSideState(v);
    try {
      localStorage.setItem(SIDE_KEY, v);
    } catch {
      /* this tab only */
    }
  };
  const navigate = useNavigate();
  const real = useRealValues(programId, q.data);
  const x = real.shown;
  // Select a value anywhere in the request (an ID, a token-looking string) and open it in the Decoder.
  const decodeSelection = () => {
    const t = window.getSelection()?.toString().trim() ?? '';
    navigate(`/p/${programId}/decoder${t ? `?text=${encodeURIComponent(t.slice(0, 2000))}` : ''}`);
  };
  const frames = x ? (x.entry as unknown as { _webSocketMessages?: WsFrame[]; _webSocketDropped?: number }) : null;
  const request = x && (
    <div className="min-w-0">
      <Section title="Request headers"><Headers list={x.entry.request.headers} explain={explain} /></Section>
      <Section title="Request body"><Body text={x.entry.request.postData?.text} mimeType={x.entry.request.postData?.mimeType} /></Section>
    </div>
  );
  const response = x && (
    <div className="min-w-0">
      <Section title={`Response headers · ${x.entry.response.status} ${x.entry.response.statusText ?? ''}`}><Headers list={x.entry.response.headers} explain={explain} /></Section>
      <Section title="Response body" aside={<span className="normal-case tracking-normal">{fmtBytes(x.responseBytes)}{x.entry.response.content.mimeType ? ` · ${x.entry.response.content.mimeType.split(';')[0]}` : ''}</span>}><Body text={x.entry.response.content.text} mimeType={x.entry.response.content.mimeType} /></Section>
      {frames?._webSocketMessages?.length ? <Section title={`WebSocket frames (${frames._webSocketMessages.length})`}><WsFrames frames={frames._webSocketMessages} dropped={frames._webSocketDropped} /></Section> : null}
    </div>
  );
  const tool = 'inline-flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-xs text-dim hover:border-line-hot hover:text-ink';
  return (
    <aside
      className="fixed inset-y-0 right-0 z-10 flex w-full max-w-3xl flex-col overflow-hidden border-l border-line bg-panel shadow-2xl xl:sticky xl:top-4 xl:z-auto xl:max-h-[calc(100vh-2rem)] xl:max-w-none xl:rounded-xl xl:border xl:shadow-none"
      aria-label="Request detail"
    >
      <header className="border-b border-line px-5 pt-4 pb-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            {x && (
              <div className="flex items-center gap-2 text-xs text-dim">
                <Method m={x.method} /> <StatusCode s={x.status} />
                <span>{x.capturedAt ? fmtTime(x.capturedAt) : 'Capture time unavailable'} · {Math.round(x.durationMs)} ms</span>
              </div>
            )}
            {x && <LongText key={x.id} className="mt-2 break-all font-mono text-sm text-ink" lines={2} length={x.url.length}><RedactedText text={x.url} /></LongText>}
          </div>
          <button onClick={onClose} className="rounded-md p-1 text-dim hover:bg-raised hover:text-ink" aria-label="Close" title="Close (Esc)">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <Link to={`/p/${programId}/compare?a=${id}`} className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-on-accent hover:bg-accent-strong">
            <GitCompareArrows className="h-3.5 w-3.5" aria-hidden /> Compare…
          </Link>
          {x && (
            <Link to={`/p/${programId}/endpoints/${x.endpointId}`} className={tool}>
              Endpoint <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          )}
          {x && (
            <Link to={`/p/${programId}/relations?focus=${x.endpointId}`} className={tool}>
              Show on map <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          )}
          {x && (
            <Link to={`/p/${programId}/analyze/${x.endpointId}?request=${x.id}`} className={tool}>
              Send to Analysis <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          )}
          {x && <CopyButton text={rawRequest(x)} label="Copy raw" />}
          {x && <CopyButton text={curlCommand(x)} label="Copy as curl" />}
          <button type="button" aria-pressed={edit} onClick={() => setEdit(!edit)} className={cn(tool, edit && 'border-accent/60 bg-accent/10 text-ink')}>
            <PencilLine className="h-3.5 w-3.5" aria-hidden /> Edit a copy
          </button>
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={decodeSelection} title="Select a value in the request first (an ID, a cookie-looking string), then click" className={tool}>
            Decode selection
          </button>
        </div>
        <div className="mt-2"><RealValuesNote state={real} /></div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <Segmented label="Show" hideLabel value={side} onChange={setSide} options={[{ value: 'request', label: 'Request' }, { value: 'response', label: 'Response' }, { value: 'both', label: 'Both' }]} />
          <label className="inline-flex items-center gap-2 text-xs text-dim">
            <input type="checkbox" aria-label="Explain this request" checked={explain} onChange={(e) => setExplain(e.target.checked)} /> Explain headers
          </label>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {x && edit && (
          <div className="mb-4">
            <Panel title="Edit a copy for your proxy"><RequestEditor key={`${x.id}-${real.real}`} initial={rawRequest(x).replace(/\r\n/g, '\n')} programId={programId} url={x.url} exchangeId={x.id} /></Panel>
          </div>
        )}
        {x && <div className="mb-4 rounded-lg border border-line bg-raised/40 px-3 py-2"><ObservationFacts row={x} /></div>}
        {x?.entry._scopelaceTruncated && <p className="mb-3 text-xs text-warn">Large bodies were truncated when stored.</p>}
        {x && side === 'both' && <div className="grid gap-x-6 2xl:grid-cols-2">{request}{response}</div>}
        {x && side === 'request' && request}
        {x && side === 'response' && response}
      </div>
    </aside>
  );
}

const CHARTS_KEY = 'scopelace.traffic-charts';

export function Traffic() {
  const { programId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  // Arriving without anything in the address: put back what was selected here before.
  const [restoring, setRestoring] = useState(() => !params.toString() && Boolean(recall(programId, 'traffic')));
  useLayoutEffect(() => {
    if (!restoring) return;
    setParams(new URLSearchParams(recall(programId, 'traffic') ?? ''), { replace: true });
    setRestoring(false);
  }, [restoring, programId, setParams]);
  const address = params.toString();
  useEffect(() => {
    if (!restoring) remember(programId, 'traffic', address || null);
  }, [restoring, programId, address]);
  // The open request lives in the address, so it survives a visit to the Map.
  const selected = params.get('open');
  const setSelected = useCallback(
    (id: string | null) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (id) next.set('open', id);
          else next.delete('open');
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );
  const filters = {
    host: params.get('host') ?? '',
    method: params.get('method') ?? '',
    status: params.get('status') ?? '',
    q: params.get('q') ?? '',
    endpointId: params.get('endpointId') ?? '',
    ws: params.get('ws') ?? '',
    source: params.get('source') ?? '',
    from: params.get('from') ?? '',
    to: params.get('to') ?? '',
  };
  const sources = useQuery({ queryKey: ['program', programId, 'traffic-sources'], queryFn: () => api.trafficSources(programId) });
  const untimed = (sources.data ?? []).filter((s) => !filters.source || s.source === filters.source).reduce((n, s) => n + s.withoutCaptureTime, 0);
  const stats = useQuery({ queryKey: ['program', programId, 'stats'], queryFn: () => api.stats(programId) });
  // A running query (traffic query language) replaces the simple filters.
  const query = params.get('query') ?? '';
  const list = useQuery({
    queryKey: ['program', programId, 'exchanges', filters],
    queryFn: () => api.exchanges(programId, { ...filters, from: dayBound(filters.from) ?? '', to: dayBound(filters.to, true) ?? '', take: 200 }),
    enabled: !query && !restoring,
  });
  const search = useQuery({
    queryKey: ['program', programId, 'exchanges', 'search', query],
    queryFn: () => api.searchExchanges(programId, query, 200),
    enabled: Boolean(query),
    retry: false,
  });
  const rows = query ? { data: search.data?.rows } : list;
  const searchSummary = query && search.data
    ? `${search.data.rows.length}${search.data.rows.length === 200 ? '+' : ''} match${search.data.rows.length === 1 ? '' : 'es'} in ${search.data.scanned} of ${search.data.total} requests${search.data.complete ? '' : ' (newest first; narrow the query to reach older ones)'}`
    : null;
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  const select = 'rounded-lg border border-line bg-raised px-2 py-1.5 text-sm';
  const pick = useCallback((id: string) => {
    setSelected(id);
    document.getElementById(`x-${id}`)?.scrollIntoView({ block: 'nearest' });
  }, [setSelected]);
  // The operation of the open request is the one the Map opens on.
  const openEndpoint = rows.data?.find((r) => r.id === selected)?.endpointId;
  useEffect(() => {
    if (openEndpoint) remember(programId, 'focus', openEndpoint);
  }, [programId, openEndpoint]);
  useListKeys((rows.data ?? []).map((r) => r.id), selected, pick);
  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setSelected(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, setSelected]);
  // Dates, WebSockets and the query language wait under "More filters" until used.
  const extra = Boolean(query || filters.ws || filters.from || filters.to);
  const [moreOpen, setMore] = useState(false);
  const more = moreOpen || extra;
  // The full charts are one click away; the table comes first.
  const [charts, setCharts] = useState(() => {
    try {
      return localStorage.getItem(CHARTS_KEY) === '1';
    } catch {
      return false;
    }
  });
  const toggleCharts = () => {
    setCharts(!charts);
    try {
      localStorage.setItem(CHARTS_KEY, charts ? '0' : '1');
    } catch {
      /* this tab only */
    }
  };
  // With a request open, the less useful columns make room for the detail beside the list.
  const narrow = selected ? 'xl:hidden' : '';

  return (
    <div>
      <PageHeader
        title="Traffic"
        subtitle="In-scope requests after redaction. Masked values show as chips. j / k move through the list, Esc closes the request."
        action={<Link to={`/p/${programId}/returned`} className="rounded-md border border-line px-3 py-1.5 text-xs text-dim hover:border-accent hover:text-ink" title="Requests you edited and resent from your proxy, with what you changed">Back from Proxy →</Link>}
      />
      {params.get('sample') === '1' && (
        <p role="note" className="mb-4 rounded-lg border border-accent/40 bg-accent/10 px-3 py-2 text-sm text-ink">
          Sample walk-through: open a request below, choose <b>Show on map</b>, pick it under Evidence, then <Link to={`/p/${programId}/report`} className="text-accent underline">open the report</Link>.{' '}
          <button type="button" className="text-xs text-dim underline" onClick={() => set('sample', '')}>Hide</button>
        </p>
      )}
      {!query && <TrafficStrip programId={programId} stats={stats.data} filters={filters} set={set} charts={charts} onCharts={toggleCharts} />}
      {charts && !query && <TrafficOverview programId={programId} stats={stats.data} filters={filters} set={set} />}
      {more && <QueryBar programId={programId} value={query} onRun={(q) => set('query', q)} error={search.error} summary={searchSummary} />}
      {!query && <div className="mb-4 flex flex-wrap gap-2" role="search">
        <select aria-label="Host" className={select} value={filters.host} onChange={(e) => set('host', e.target.value)}>
          <option value="">All hosts</option>
          {stats.data?.hosts.map((h) => <option key={h.host} value={h.host}>{h.host}</option>)}
        </select>
        <select aria-label="Method" className={select} value={filters.method} onChange={(e) => set('method', e.target.value)}>
          <option value="">All methods</option>
          {Object.keys(stats.data?.methods ?? {}).map((m) => <option key={m}>{m}</option>)}
        </select>
        <select aria-label="Status" className={select} value={filters.status} onChange={(e) => set('status', e.target.value)}>
          <option value="">All statuses</option>
          {['2xx', '3xx', '4xx', '5xx'].map((s) => <option key={s}>{s}</option>)}
        </select>
        <input aria-label="Path contains" className={`${select} w-64`} placeholder="Path contains…" value={filters.q} onChange={(e) => set('q', e.target.value)} />
        <select aria-label="Source" className={select} value={filters.source} onChange={(e) => set('source', e.target.value)}>
          <option value="">All sources</option>
          {sources.data?.map((s) => <option key={s.source} value={s.source}>{sourceLabel(s.source)} ({s.requests})</option>)}
        </select>
        <button type="button" aria-expanded={more} disabled={extra} onClick={() => setMore(!moreOpen)} className="rounded-lg border border-line px-3 py-1.5 text-sm text-dim hover:text-ink disabled:opacity-60">
          {more ? 'Fewer filters' : 'More filters'}
        </button>
        {more && <>
        <label className="inline-flex items-center gap-2 rounded-lg border border-line bg-raised px-2 py-1.5 text-sm text-dim">
          <input type="checkbox" checked={filters.ws === '1'} onChange={(e) => set('ws', e.target.checked ? '1' : '')} /> WebSockets only
        </label>
        <label className="inline-flex items-center gap-2 text-sm text-dim">Captured from
          <input type="date" className={select} value={filters.from} max={filters.to || undefined} onChange={(e) => set('from', e.target.value)} />
        </label>
        <label className="inline-flex items-center gap-2 text-sm text-dim">to
          <input type="date" aria-label="Captured to" className={select} value={filters.to} min={filters.from || undefined} onChange={(e) => set('to', e.target.value)} />
        </label>
        </>}
        {Object.values(filters).some(Boolean) && (
          <button type="button" className="rounded-lg border border-line px-2 py-1 text-xs text-dim hover:text-ink" onClick={() => setParams(selected ? { open: selected } : {}, { replace: true })}>
            Clear filters
          </button>
        )}
        {filters.endpointId && (
          <button className="rounded-lg border border-accent/50 px-2 py-1 text-xs text-accent" onClick={() => set('endpointId', '')}>
            One endpoint ✕
          </button>
        )}
      </div>}
      {!query && (filters.from || filters.to) && (
        <p role="note" className="mb-3 text-xs text-dim">
          Dates are in {timeZone()}. Only requests with a verified capture time are matched{untimed > 0 ? `; ${untimed} without one ${untimed === 1 ? 'is' : 'are'} not shown` : ''}.
        </p>
      )}
      <div className={cn(selected && 'xl:grid xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] xl:items-start xl:gap-4')}>
      {rows.data?.length === 0 ? (
        <Empty title="No requests match">{filters.from || filters.to ? 'Nothing was captured in these dates with these filters. That is not evidence that an operation was removed.' : undefined}</Empty>
      ) : (
        <div className="min-w-0">
        <div className="overflow-x-auto rounded-xl border border-line bg-panel">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-[1] bg-raised text-left text-[11px] uppercase tracking-[0.1em] text-faint">
              <tr>
                <th className="px-3 py-2 font-normal">Captured</th>
                <th className="px-3 py-2 font-normal">Method</th>
                <th className={cn('px-3 py-2 font-normal', narrow)}>Host</th>
                <th className="px-3 py-2 font-normal">Path</th>
                <th className="px-3 py-2 font-normal">Status</th>
                <th className={cn('px-3 py-2 font-normal', narrow)}>Source</th>
                <th className={cn('px-3 py-2 text-right font-normal', narrow)}>Size</th>
                <th className={cn('px-3 py-2 text-right font-normal', narrow)}>ms</th>
              </tr>
            </thead>
            <tbody>
              {rows.data?.map((r) => (
                <tr
                  key={r.id}
                  id={`x-${r.id}`}
                  tabIndex={0}
                  aria-selected={r.id === selected}
                  onClick={() => setSelected(r.id)}
                  onKeyDown={(e) => e.key === 'Enter' && setSelected(r.id)}
                  className={cn('cursor-pointer border-t border-line hover:bg-raised focus:bg-raised focus:outline-none', r.id === selected && '!bg-accent/10 shadow-[inset_2px_0_0_var(--color-accent)]')}
                >
                  <td className="whitespace-nowrap px-3 py-1.5 font-mono text-[11px] text-dim">{r.capturedAt ? fmtTime(r.capturedAt) : <span className="text-faint" title={`This source gives no verified time. Imported ${fmtTime(r.importedAt)}.`}>unavailable</span>}</td>
                  <td className="px-3 py-1.5"><Method m={r.method} /></td>
                  <td className={cn('px-3 py-1.5 font-mono text-xs', narrow)}>{r.host}</td>
                  <td className="max-w-md truncate px-3 py-1.5 font-mono text-xs" title={r.path}>
                    {(r.wsMessages ?? 0) > 0 && <span className="mr-1.5 rounded bg-violet/15 px-1 font-sans text-[10px] text-violet" title={`${r.wsMessages} WebSocket frames`}>WS {r.wsMessages}</span>}
                    <RedactedText text={readablePath(r.path)} />
                  </td>
                  <td className="px-3 py-1.5"><StatusCode s={r.status} /></td>
                  <td className={cn('whitespace-nowrap px-3 py-1.5 text-xs text-dim', narrow)} title={r.sourceFile}>{sourceLabel(r.source)}</td>
                  <td className={cn('px-3 py-1.5 text-right text-xs tabular-nums text-dim', narrow)}>{fmtBytes(r.responseBytes)}</td>
                  <td className={cn('px-3 py-1.5 text-right text-xs tabular-nums text-dim', narrow)}>{Math.round(r.durationMs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!query && rows.data?.length === 200 && <p className="mt-2 text-xs text-faint">Showing the 200 most recent matches; narrow the filters to see older ones.</p>}
        </div>
      )}
      {selected && <Detail programId={programId} id={selected} onClose={() => setSelected(null)} />}
      </div>
    </div>
  );
}

import { useQuery } from '@tanstack/react-query';
import { ExternalLink, Rows3, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { api, type Endpoint, type ExchangeRow } from '../../lib/api';
import { dayBound, sourceLabel, timeZone } from '../../lib/evidence';
import { fmtTime } from '../../lib/format';
import { recall, rememberedWindow } from '../../lib/view-memory';
import { cn, Method, StatusCode } from '../ui';

const SHOWN = 20;

/**
 * The evidence behind the selected operation: its stored requests with their
 * source and capture time. Read only; it applies the capture window chosen on
 * Traffic and says so.
 */
export function EndpointEvidence({ programId, endpoint }: { programId: string; endpoint: Endpoint }) {
  const [windowed, setWindowed] = useState(true);
  const chosen = rememberedWindow(programId);
  const hasWindow = Boolean(chosen.from || chosen.to || chosen.source);
  const filter = windowed ? { source: chosen.source, from: dayBound(chosen.from) ?? '', to: dayBound(chosen.to, true) ?? '' } : {};
  const list = useQuery({
    queryKey: ['program', programId, 'exchanges', 'evidence', endpoint.id, filter],
    queryFn: () => api.exchanges(programId, { endpointId: endpoint.id, take: SHOWN, ...filter }),
  });
  // The request open on Traffic stays picked here.
  const [picked, setPicked] = useState<string | null>(() => new URLSearchParams(recall(programId, 'traffic') ?? '').get('open'));
  const rows = list.data ?? [];
  const row = rows.find((r) => r.id === picked);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const close = () => {
    const back = picked;
    setPicked(null);
    if (back) buttons.current.get(back)?.focus();
  };
  const trafficLink = (r?: ExchangeRow) => {
    const p = new URLSearchParams({ endpointId: endpoint.id });
    if (windowed) for (const [k, v] of Object.entries(chosen)) if (v) p.set(k, v);
    if (r) p.set('open', r.id);
    return `/p/${programId}/traffic?${p}`;
  };

  return (
    <section aria-label="Operation evidence" className="hud px-4 py-4" onKeyDown={(e) => e.key === 'Escape' && picked && close()}>
      <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">Evidence</div>
      <div className="mt-1.5 flex items-center gap-2"><Method m={endpoint.method} /><span className="break-all font-mono text-xs text-ink">{endpoint.pathTemplate}</span></div>
      <div className="text-[11px] text-faint">{endpoint.host}</div>
      {hasWindow && (
        <p className="mt-2 rounded-md border border-line bg-raised px-2 py-1.5 text-[11px] text-dim">
          {windowed ? 'Showing the selection from Traffic: ' : 'Showing everything. Traffic selection: '}
          {[chosen.source && sourceLabel(chosen.source), chosen.from && `from ${chosen.from}`, chosen.to && `to ${chosen.to}`].filter(Boolean).join(', ')}.{' '}
          <button type="button" onClick={() => setWindowed(!windowed)} className="text-accent hover:underline">{windowed ? 'Show all' : 'Apply it'}</button>
        </p>
      )}
      {list.isError && <p className="mt-2 text-xs text-warn">The stored requests could not be read.</p>}
      {list.isSuccess && !rows.length && (
        <p className="mt-3 text-xs text-dim">
          {hasWindow && windowed
            ? `Not observed in this selection. ${endpoint.hitCount} request${endpoint.hitCount === 1 ? ' is' : 's are'} stored for this operation in total.`
            : 'No stored requests for this operation. That says nothing about whether it works.'}
        </p>
      )}
      {rows.length > 0 && (
        <ol aria-label="Observations" className="-mx-1 mt-3 max-h-64 overflow-y-auto">
          {rows.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                ref={(el) => void (el ? buttons.current.set(r.id, el) : buttons.current.delete(r.id))}
                aria-pressed={r.id === picked}
                onClick={() => setPicked(r.id === picked ? null : r.id)}
                className={cn('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs', r.id === picked ? 'bg-accent/10 ring-1 ring-accent/40' : 'hover:bg-raised')}
              >
                <StatusCode s={r.status} />
                <span className={cn('min-w-0 flex-1 truncate font-mono text-[11px]', r.capturedAt ? 'text-dim' : 'text-faint')}>{r.capturedAt ? fmtTime(r.capturedAt) : 'Capture time unavailable'}</span>
                <span className="shrink-0 text-[11px] text-faint">{sourceLabel(r.source)}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
      {rows.length === SHOWN && <p className="mt-1 text-[11px] text-faint">The {SHOWN} newest; Traffic lists the rest.</p>}
      {row && (
        <div role="region" aria-label="Selected observation" className="mt-3 border-t border-line pt-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-ink">Selected observation</span>
            <button type="button" onClick={close} aria-label="Close observation" className="rounded-md p-0.5 text-faint hover:bg-raised hover:text-ink"><X className="h-3.5 w-3.5" aria-hidden /></button>
          </div>
          <ObservationFacts row={row} />
          <p className="mt-2 text-[11px] text-faint">This shows what was recorded then. It does not show how the endpoint behaves now, or that a test passed.</p>
          <Link to={trafficLink(row)} className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-accent/60 bg-accent/10 px-2 py-1 text-xs text-ink hover:bg-accent/20"><ExternalLink className="h-3.5 w-3.5" aria-hidden /> Open this request</Link>
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Link to={trafficLink()} className="inline-flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs text-dim hover:text-ink"><Rows3 className="h-3.5 w-3.5" aria-hidden /> All in Traffic</Link>
        <Link to={`/p/${programId}/analyze/${endpoint.id}${row ? `?request=${row.id}` : ''}`} className="rounded-md border border-line px-2 py-1 text-xs text-dim hover:text-ink">Send to Analysis</Link>
        <Link to={`/p/${programId}/card/new?endpoint=${endpoint.id}`} className="rounded-md border border-accent/60 bg-accent/10 px-2 py-1 text-xs text-ink hover:bg-accent/20">New test card</Link>
        <Link to={`/p/${programId}/report`} className="rounded-md border border-line px-2 py-1 text-xs text-dim hover:text-ink">Report</Link>
      </div>
    </section>
  );
}

/** Status, source and both times of one stored request. */
export function ObservationFacts({ row }: { row: Pick<ExchangeRow, 'status' | 'source' | 'sourceFile' | 'capturedAt' | 'importedAt'> }) {
  return (
    <dl className="mt-1.5 grid grid-cols-[5.5rem_minmax(0,1fr)] gap-y-0.5 text-xs">
      <dt className="text-dim">Status</dt><dd>{row.status || 'No response recorded'}</dd>
      <dt className="text-dim">Captured</dt>
      <dd>{row.capturedAt ? <time dateTime={row.capturedAt} title={`${row.capturedAt} (UTC). Shown in ${timeZone()}.`}>{fmtTime(row.capturedAt)}</time> : 'Unavailable: this source gives no verified time'}</dd>
      <dt className="text-dim">Imported</dt><dd><time dateTime={row.importedAt} title={`${row.importedAt} (UTC)`}>{fmtTime(row.importedAt)}</time></dd>
      <dt className="text-dim">Source</dt><dd className="break-all">{sourceLabel(row.source)} · {row.sourceFile}</dd>
    </dl>
  );
}

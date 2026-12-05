import { useQuery } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router';
import { insightApi } from '../../lib/api';
import { cn, Method, StatusCode } from '../ui';

/*
 * Who has asked this operation, and what came back, one lane per test user.
 * A solid lane is backed by stored requests and opens the latest one; a dashed
 * lane means that user never asked, which says nothing about what they would get.
 */
export function AccessDiagram({ programId, endpointId }: { programId: string; endpointId: string }) {
  const m = useQuery({ queryKey: ['program', programId, 'auth-matrix'], queryFn: () => insightApi.matrix(programId) });
  const row = m.data?.rows.find((r) => r.endpoint.id === endpointId);
  if (!m.data || !row) return null;
  const cols = [...m.data.identities.map((i) => ({ id: i.id, label: i.label, color: i.color })), ...(m.data.columns.includes('anonymous') ? [{ id: 'anonymous', label: 'No credentials', color: 'var(--color-faint)' }] : [])];
  if (!cols.length) return <p className="mb-3 text-xs text-dim">Name your test users on <Link className="text-accent hover:underline" to={`/p/${programId}/access`}>Access Matrix</Link> to see who reached this operation.</p>;
  return (
    <section aria-label="Who reached it" className="hud mb-3 px-4 py-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink">Who reached it</h3>
        <Link to={`/p/${programId}/card/new?endpoint=${endpointId}`} className="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-on-accent hover:bg-accent-strong">Test this</Link>
      </div>
      <ul className="space-y-1.5">
        {cols.map((col) => {
          const cell = row.cells[col.id];
          const refused = cell && cell.ok === 0;
          const line = cn('h-0 min-w-8 flex-1 border-t-2', !cell ? 'border-dashed border-line-hot' : refused ? 'border-bad/70' : 'border-info/70');
          const body = (
            <>
              <span className="flex w-32 shrink-0 items-center gap-2 truncate text-xs text-ink"><span className="h-2 w-2 shrink-0 rounded-full" style={{ background: col.color }} aria-hidden />{col.label}</span>
              <span className={line} aria-hidden />
              <ArrowRight className="-ml-2 h-3.5 w-3.5 shrink-0 text-faint" aria-hidden />
              <span className="flex w-36 shrink-0 items-center gap-1 text-xs">
                {cell ? <>{cell.statuses.map((s) => <StatusCode key={s} s={s} />)}<span className="text-faint">×{cell.count}</span></> : <span className="text-faint">not tried</span>}
              </span>
            </>
          );
          return (
            <li key={col.id}>
              {cell ? <Link to={`/p/${programId}/traffic?endpointId=${endpointId}&open=${cell.lastExchangeId}`} className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-raised" title="Open the latest request">{body}</Link> : <div className="flex items-center gap-2 px-2 py-1">{body}</div>}
            </li>
          );
        })}
      </ul>
      <p className="mt-2 flex items-center gap-2 text-[11px] text-faint"><Method m={row.endpoint.method} /> From stored requests only.</p>
    </section>
  );
}

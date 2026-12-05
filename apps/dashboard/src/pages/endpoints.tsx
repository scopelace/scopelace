import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { cn, Empty, Method, PageHeader, Panel, StatusCode } from '../components/ui';
import { GetStarted } from '../components/get-started';
import { FilterBar } from '../components/filter-bar';
import { api, type Endpoint, type EndpointInsight, insightApi, surfaceDiffApi } from '../lib/api';
import { REVIEW_COLOR } from '../components/graph/insight';

const REVIEW_LABEL = { untested: 'Not tested', testing: 'Testing', tested: 'Tested', skip: 'Skipped' } as const;
import { matchesFilter, useWorkFilter } from '../lib/work-filter';
import { ThreePane } from '../components/workbench';
import { readablePath } from '../lib/readable-path';

/** j / k (or ↓ / ↑) move through a list, unless you are typing in a field. */
export function useListKeys(ids: string[], current: string | null, select: (id: string) => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const step = e.key === 'j' || e.key === 'ArrowDown' ? 1 : e.key === 'k' || e.key === 'ArrowUp' ? -1 : 0;
      if (!step || ids.length === 0) return;
      e.preventDefault();
      const i = current ? ids.indexOf(current) : -1;
      select(ids[Math.min(ids.length - 1, Math.max(0, i + step))]!);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ids, current, select]);
}

/** The working layout: the list, the selected endpoint, and its context. */
function SideBySide({ programId, rows, selected, select, insight }: { programId: string; rows: Endpoint[]; selected: string; select: (id: string) => void; insight: Map<string, EndpointInsight> }) {
  useListKeys(rows.map((r) => r.id), selected, select);
  const list = (
    <ul className="rounded-xl border border-line bg-panel text-sm" aria-label="Endpoints">
      {rows.map((e) => (
        <li key={e.id}>
          <button
            type="button"
            aria-current={e.id === selected ? 'true' : undefined}
            onClick={() => select(e.id)}
            className={cn('flex w-full items-center gap-2 border-b border-l-2 border-line px-2 py-1.5 text-left hover:bg-raised', e.id === selected ? 'border-l-accent bg-accent/10' : 'border-l-transparent')}
          >
            <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: REVIEW_COLOR[insight.get(e.id)?.review ?? 'untested'] }} title={REVIEW_LABEL[insight.get(e.id)?.review ?? 'untested']} aria-label={REVIEW_LABEL[insight.get(e.id)?.review ?? 'untested']} role="img" />
            <Method m={e.method} />
            <span className="min-w-0 flex-1 truncate font-mono text-xs" title={e.pathTemplate}>{readablePath(e.pathTemplate)}</span>
            {(insight.get(e.id)?.confirmed ?? 0) > 0 && <span className="rounded bg-bad/15 px-1 font-mono text-[10px] text-bad" title="Confirmed findings">{insight.get(e.id)!.confirmed}</span>}
            <span className="text-[11px] tabular-nums text-faint">{e.hitCount}</span>
          </button>
        </li>
      ))}
    </ul>
  );
  return <ThreePane list={list} programId={programId} endpointId={selected} />;
}

export function Endpoints() {
  const { programId = '' } = useParams();
  const work = useWorkFilter(programId);
  // ?q= pre-fills the shared filter (links from Missions and elsewhere).
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('q');
    if (q) work.set({ q });
  }, []);
  const list = useQuery({ queryKey: ['program', programId, 'endpoints'], queryFn: () => api.endpoints(programId) });
  const insight = useQuery({ queryKey: ['program', programId, 'insight'], queryFn: () => insightApi.endpoints(programId) });
  const diff = useQuery({ queryKey: ['program', programId, 'surface-diff'], queryFn: () => surfaceDiffApi.get(programId) });
  const insightById = new Map((insight.data ?? []).map((i) => [i.id, i]));
  const rows = (list.data ?? []).filter((e) => matchesFilter(e, insightById.get(e.id), work.filter));
  const [params, setParams] = useSearchParams();
  // The working layout is the default; ?view=table shows the full table instead.
  const table = params.get('view') === 'table';
  const selected = table ? null : (params.get('ep') ?? rows[0]?.id ?? null);
  const select = (id: string | null) =>
    setParams((p) => {
      if (id) {
        p.set('ep', id);
        p.delete('view');
      } else {
        p.delete('ep');
        p.set('view', 'table');
      }
      p.delete('tab');
      return p;
    }, { replace: true });

  return (
    <div>
      <PageHeader
        title="Endpoints"
        subtitle="Requests grouped by method, host and path template ({id}, {uuid}, {token}…)."
        action={
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-pressed={table}
              onClick={() => select(table ? (rows[0]?.id ?? null) : null)}
              title={table ? 'Back to the list, the endpoint and its context side by side' : 'Every endpoint in one table'}
              className={cn('rounded-lg border px-3 py-1.5 text-sm', table ? 'border-accent/60 bg-accent/10 text-ink' : 'border-line text-dim hover:text-ink')}
            >
              Table
            </button>
          </div>
        }
      />
      <FilterBar programId={programId} />
      {selected && rows.length > 0 ? (
        <SideBySide programId={programId} rows={rows} selected={selected} select={select} insight={insightById} />
      ) : list.data?.length === 0 ? (
        <Empty title="No endpoints yet" action={<GetStarted />}>Import traffic to build the inventory.</Empty>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line bg-panel">
          <table className="w-full text-sm">
            <thead className="bg-raised text-left text-xs text-dim">
              <tr>
                <th className="px-3 py-2 font-normal">Tested</th>
                <th className="px-3 py-2 font-normal">Method</th>
                <th className="px-3 py-2 font-normal">Host</th>
                <th className="px-3 py-2 font-normal">Path template</th>
                <th className="px-3 py-2 text-right font-normal">Hits</th>
                <th className="px-3 py-2 font-normal">Statuses</th>
                <th className="px-3 py-2 font-normal">Parameters</th>
                <th className="px-3 py-2 text-right font-normal">Findings</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id} className="border-t border-line align-top hover:bg-raised">
                  <td className="whitespace-nowrap px-3 py-2 text-xs text-dim"><span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full align-middle" style={{ background: REVIEW_COLOR[insightById.get(e.id)?.review ?? 'untested'] }} aria-hidden />{REVIEW_LABEL[insightById.get(e.id)?.review ?? 'untested']}</td>
                  <td className="px-3 py-2"><Method m={e.method} /></td>
                  <td className="px-3 py-2 font-mono text-xs">{e.host}</td>
                  <td className="px-3 py-2 font-mono text-xs">
                    <Link className="hover:text-accent" to={`/p/${programId}/endpoints/${e.id}`}>{e.pathTemplate}</Link>
                    <button type="button" onClick={() => select(e.id)} className="ml-2 text-[11px] text-faint hover:text-accent" aria-label={`Open ${e.method} ${e.pathTemplate} beside the list`}>beside</button>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{e.hitCount}</td>
                  <td className="space-x-2 px-3 py-2">{e.statuses.map((s) => <StatusCode key={s} s={s} />)}</td>
                  <td className="px-3 py-2 text-xs">
                    {e.queryParams.map((p) => <span key={`q-${p}`} className="mr-1 inline-block rounded border border-accent/30 px-1 font-mono text-accent">?{p}</span>)}
                    {e.bodyParams.map((p) => <span key={`b-${p}`} className="mr-1 inline-block rounded border border-good/30 px-1 font-mono text-good">{p}</span>)}
                  </td>
                  <td className="px-3 py-2 text-right">{(insightById.get(e.id)?.confirmed ?? 0) > 0 ? <span className="rounded bg-bad/15 px-1 font-mono text-[11px] text-bad">{insightById.get(e.id)!.confirmed}</span> : <span className="text-faint">·</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!selected && diff.data && diff.data.declared > 0 && (
        <details className="mt-6 rounded-xl border border-line bg-panel px-4 py-3">
          <summary className="cursor-pointer text-sm text-ink">
            Compared with your API document: <b>{diff.data.documentedNotSeen.length}</b> documented, never seen · <b>{diff.data.seenNotDocumented.length}</b> seen, not documented
            <span className="ml-2 text-xs text-faint">(the Map's Tree draws them too; Contract checks the answers)</span>
          </summary>
        <div className="mt-3 grid gap-4 lg:grid-cols-2">
          <Panel title={`Documented, never seen in traffic (${diff.data.documentedNotSeen.length})`}>
            <p className="mb-2 text-xs text-dim">Declared by OpenAPI, Postman or curl but not exercised yet: often forgotten or hidden features.</p>
            <ul className="space-y-1 text-sm">
              {diff.data.documentedNotSeen.map((d) => (
                <li key={d.id} className="flex items-center gap-2"><Method m={d.method} /><span className="font-mono text-xs">{d.host}{d.pathTemplate}</span><span className="ml-auto text-xs text-faint">{d.source}</span></li>
              ))}
            </ul>
          </Panel>
          <Panel title={`Seen in traffic, not documented (${diff.data.seenNotDocumented.length})`}>
            <p className="mb-2 text-xs text-dim">Observed but missing from the documentation: worth a closer look.</p>
            <ul className="space-y-1 text-sm">
              {diff.data.seenNotDocumented.map((e) => (
                <li key={e.id} className="flex items-center gap-2"><Method m={e.method} /><span className="font-mono text-xs">{e.host}{e.pathTemplate}</span><span className="ml-auto text-xs text-faint">{e.hitCount} hits</span></li>
              ))}
            </ul>
          </Panel>
        </div>
        </details>
      )}
    </div>
  );
}

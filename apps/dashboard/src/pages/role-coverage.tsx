import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, PaintBucket, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { cn, Empty, Method, PageHeader } from '../components/ui';
import { GetStarted } from '../components/get-started';
import { type RoleCell, roleCoverageApi, type RoleCoverage, type RoleStatus } from '../lib/api';
import { isStaticPath } from '../lib/static-path';
import { resourceOf } from './api-map';

/*
 * Coverage by role: one row per endpoint, one column per test user, and in
 * each cell what a tester recorded for that endpoint as that user (verified,
 * pending review, failed, not applicable), per environment. A cell is a
 * record of verification, never inferred from traffic; what the traffic
 * showed sits beside it in the panel, so the two are never confused.
 */

const STATUS: Record<RoleStatus, { label: string; cls: string }> = {
  verified: { label: 'Verified', cls: 'border-good/50 bg-good/10 text-good' },
  pending: { label: 'Pending review', cls: 'border-warn/50 bg-warn/10 text-warn' },
  failed: { label: 'Failed', cls: 'border-bad/50 bg-bad/10 text-bad' },
  na: { label: 'N/A', cls: 'border-line text-faint' },
};
const ORDER: RoleStatus[] = ['verified', 'pending', 'failed', 'na'];

type Row = RoleCoverage['rows'][number];

export function RoleCoveragePage() {
  const { programId = '' } = useParams();
  const qc = useQueryClient();
  // undefined: the server picks the latest environment used.
  const [env, setEnv] = useState<string | undefined>(undefined);
  const [envDraft, setEnvDraft] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [hideStatic, setHideStatic] = useState(true);
  const [onlyGaps, setOnlyGaps] = useState(false);
  const [pick, setPick] = useState<{ endpointId: string; role: string } | null>(null);
  const cov = useQuery({ queryKey: ['program', programId, 'role-coverage', env ?? null], queryFn: () => roleCoverageApi.get(programId, env) });
  const data = cov.data;
  const environment = data?.environment ?? env ?? '';
  const save = useMutation({
    mutationFn: (b: { endpointId: string; role: string; status: RoleStatus | null; note?: string }) => roleCoverageApi.set(programId, { ...b, environment }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['program', programId, 'role-coverage'] }),
  });

  // Fill a whole column (one test user) or row (one endpoint) over the rows shown; the last fill can be undone.
  const [fill, setFill] = useState<{ kind: 'col'; role: string } | { kind: 'row'; endpointId: string } | null>(null);
  const [onlyEmpty, setOnlyEmpty] = useState(true);
  const [last, setLast] = useState<{ text: string; environment: string; previous: RoleCell[] } | null>(null);
  const bulk = useMutation({
    mutationFn: (b: { environment: string; cells: RoleCell[] }) => roleCoverageApi.setMany(programId, b),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['program', programId, 'role-coverage'] }),
  });

  const groups = useMemo(() => {
    if (!data) return [];
    const needle = q.trim().toLowerCase();
    const out = new Map<string, Row[]>();
    for (const r of data.rows) {
      if (hideStatic && isStaticPath(r.endpoint)) continue;
      if (needle && !`${r.endpoint.method} ${r.endpoint.host}${r.endpoint.pathTemplate}`.toLowerCase().includes(needle)) continue;
      // Gaps: a role that called it in the traffic, with nothing recorded.
      if (onlyGaps && !data.roles.some((role) => !r.cells[role.key] && (r.observed[role.key]?.count ?? 0) > 0)) continue;
      const g = resourceOf(r.endpoint.pathTemplate);
      out.set(g, [...(out.get(g) ?? []), r]);
    }
    return [...out.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [data, q, hideStatic, onlyGaps]);
  const shownRows = groups.reduce((a, [, rows]) => a + rows.length, 0);
  const picked = pick && data ? data.rows.find((r) => r.endpoint.id === pick.endpointId) : undefined;
  const pickedRole = pick && data ? data.roles.find((r) => r.key === pick.role) : undefined;

  if (data && data.rows.length === 0) {
    return (
      <div className="max-w-6xl">
        <PageHeader title="Coverage by role" help="role-coverage" subtitle="What was verified for each endpoint as each test user, per environment." />
        <Empty title="No endpoints yet" action={<GetStarted />}>Import traffic first; each endpoint becomes a row.</Empty>
      </div>
    );
  }

  const notRecorded = data ? Math.max(0, data.cellsTotal - data.counts.recorded) : 0;
  const shownList = groups.flatMap(([, rows]) => rows);
  const fillRole = fill?.kind === 'col' ? data?.roles.find((r) => r.key === fill.role) : undefined;
  const fillRow = fill?.kind === 'row' ? data?.rows.find((r) => r.endpoint.id === fill.endpointId) : undefined;
  // The cells a fill would touch, with what they hold now (for Undo).
  const targets = (): { cell: RoleCell; before: RoleCell }[] => {
    if (!data || !fill) return [];
    const pairs = fill.kind === 'col' ? shownList.map((r) => [r, fill.role] as const) : fillRow ? data.roles.map((role) => [fillRow, role.key] as const) : [];
    return pairs
      .filter(([r, role]) => !onlyEmpty || !r.cells[role])
      .map(([r, role]) => ({ cell: { endpointId: r.endpoint.id, role, status: null }, before: { endpointId: r.endpoint.id, role, status: r.cells[role]?.status ?? null, note: r.cells[role]?.note ?? null } }));
  };
  const applyFill = (status: RoleStatus | null) => {
    const t = targets();
    if (!t.length) return;
    const where = fill?.kind === 'col' ? `the ${fillRole?.label ?? ''} column` : `${fillRow?.endpoint.method ?? ''} ${fillRow?.endpoint.pathTemplate ?? ''}`;
    bulk.mutate({ environment, cells: t.map((x) => ({ ...x.cell, status })) }, {
      onSuccess: () => {
        setLast({ text: `${status ? `Set ${t.length} cell${t.length === 1 ? '' : 's'} to ${STATUS[status].label}` : `Cleared ${t.length} cell${t.length === 1 ? '' : 's'}`} in ${where}.`, environment, previous: t.map((x) => x.before) });
        setFill(null);
      },
    });
  };
  const fillCount = fill ? targets().length : 0;
  return (
    <div>
      <PageHeader
        title="Coverage by role"
        help="role-coverage"
        subtitle="What was verified for each endpoint as each test user, per environment. A cell is what someone recorded, never what the traffic suggests; what the traffic showed is in the panel beside it."
      />
      {data && data.roles.length <= 1 && (
        <p role="note" className="mb-3 rounded-lg border border-line bg-raised px-3 py-2 text-xs text-dim">
          Only the guest column so far. Name your test users on the <Link to={`/p/${programId}/access`} className="text-accent hover:underline">Access Matrix</Link> to get one column per role.
        </p>
      )}
      <div className="mb-3 flex flex-wrap items-center gap-2" role="toolbar" aria-label="Coverage options">
        <label className="flex items-center gap-2 rounded-lg border border-accent/50 bg-accent/10 px-2.5 py-1.5 text-xs text-ink">
          Environment
          <input
            aria-label="Environment"
            list="role-cov-envs"
            value={envDraft ?? environment}
            onChange={(e) => setEnvDraft(e.target.value)}
            onBlur={() => { if (envDraft !== null) { setEnv(envDraft.trim()); setEnvDraft(null); setPick(null); } }}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
            placeholder="none named"
            className="w-28 bg-transparent font-mono outline-none placeholder:text-faint"
          />
          <datalist id="role-cov-envs">{data?.environments.filter(Boolean).map((e) => <option key={e} value={e} />)}</datalist>
        </label>
        <label className="flex min-w-[12rem] flex-1 items-center gap-2 rounded-lg border border-line bg-panel px-2.5 py-1.5 text-xs text-dim focus-within:border-accent/60 sm:max-w-xs">
          <Search className="h-3.5 w-3.5" aria-hidden />
          <input aria-label="Find an endpoint" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find an endpoint…" className="min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-faint" />
        </label>
        <button type="button" aria-pressed={onlyGaps} onClick={() => setOnlyGaps(!onlyGaps)} title="Rows where a test user called the endpoint in the traffic but nothing is recorded for that user" className={cn('rounded-lg border px-3 py-1.5 text-xs', onlyGaps ? 'border-accent/60 bg-accent/10 text-ink' : 'border-line bg-panel text-dim hover:text-ink')}>
          Called but not recorded
        </button>
        <label className="flex items-center gap-1.5 text-xs text-dim">
          <input type="checkbox" checked={hideStatic} onChange={(e) => setHideStatic(e.target.checked)} /> Hide static files
        </label>
        {data && <span className="ml-auto text-xs text-dim">{shownRows} endpoint{shownRows === 1 ? '' : 's'} · {data.roles.length} role{data.roles.length === 1 ? '' : 's'}</span>}
      </div>
      {data && (
        <ul aria-label="Recorded results" className="mb-3 flex flex-wrap gap-2 text-xs">
          {ORDER.map((s) => (
            <li key={s} className={cn('rounded-md border px-2.5 py-1', STATUS[s].cls)}><span className="font-mono font-semibold">{data.counts[s]}</span> {STATUS[s].label}</li>
          ))}
          <li className="rounded-md border border-dashed border-line px-2.5 py-1 text-dim"><span className="font-mono font-semibold">{notRecorded}</span> Not recorded</li>
        </ul>
      )}
      {fill && data && (
        <div role="group" aria-label="Fill cells" className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-accent/50 bg-accent/5 px-3 py-2 text-xs">
          <PaintBucket className="h-4 w-4 text-accent" aria-hidden />
          <span className="text-ink">
            {fill.kind === 'col' ? <>Fill the <b>{fillRole?.label}</b> column for the {shownList.length} endpoint{shownList.length === 1 ? '' : 's'} shown</> : <>Fill the row <span className="font-mono">{fillRow?.endpoint.method} {fillRow?.endpoint.pathTemplate}</span> for every test user</>}
            {environment ? <> in <span className="font-mono">{environment}</span></> : null}: {fillCount} cell{fillCount === 1 ? '' : 's'}
          </span>
          <label className="flex items-center gap-1.5 text-dim"><input type="checkbox" checked={onlyEmpty} onChange={(e) => setOnlyEmpty(e.target.checked)} /> Only cells not recorded yet</label>
          <span className="flex flex-wrap gap-1.5">
            {ORDER.map((st) => (
              <button key={st} type="button" disabled={!fillCount || bulk.isPending} onClick={() => applyFill(st)} className={cn('rounded-md border px-2 py-0.5 disabled:opacity-40', STATUS[st].cls)}>{STATUS[st].label}</button>
            ))}
            {!onlyEmpty && <button type="button" disabled={!fillCount || bulk.isPending} onClick={() => applyFill(null)} className="rounded-md border border-line px-2 py-0.5 text-dim hover:text-ink disabled:opacity-40">Clear</button>}
          </span>
          <button type="button" onClick={() => setFill(null)} className="ml-auto text-dim hover:text-ink">Cancel</button>
        </div>
      )}
      {last && !fill && (
        <p role="status" className="mb-3 flex flex-wrap items-center gap-2 text-xs text-dim">
          {last.text}
          <button
            type="button"
            disabled={bulk.isPending}
            onClick={() => bulk.mutate({ environment: last.environment, cells: last.previous }, { onSuccess: () => setLast(null) })}
            className="text-accent hover:underline"
          >
            Undo
          </button>
        </p>
      )}
      <div className={cn('grid items-start gap-4', picked && 'xl:grid-cols-[minmax(0,1fr)_18rem]')}>
        <div className="min-w-0 overflow-x-auto rounded-xl border border-line bg-panel">
          <table className="w-full text-xs" aria-label="Coverage by role">
            <thead className="text-left text-[11px] text-dim">
              <tr className="border-b border-line">
                <th className="px-3 py-2 font-medium">Endpoint</th>
                {data?.roles.map((r) => (
                  <th key={r.key} aria-label={r.label} className="whitespace-nowrap px-2 py-2 font-medium" title={r.identityId ? `Test user ${r.label}` : 'Requests with no credentials'}>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full" style={{ background: r.color }} aria-hidden />{r.label}
                      <button type="button" onClick={() => setFill(fill?.kind === 'col' && fill.role === r.key ? null : { kind: 'col', role: r.key })} aria-label={`Fill column ${r.label}`} title={`Fill the ${r.label} column for the endpoints shown`} className={cn('rounded p-0.5 text-faint hover:bg-raised hover:text-ink', fill?.kind === 'col' && fill.role === r.key && 'text-accent')}><PaintBucket className="h-3 w-3" /></button>
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            {groups.map(([g, rows]) => (
              <tbody key={g}>
                <tr className="bg-raised/60"><th colSpan={(data?.roles.length ?? 0) + 1} className="px-3 py-1 text-left font-mono text-[10px] font-normal uppercase tracking-[0.12em] text-faint">{g === '/' ? 'root' : g} · {rows.length} route{rows.length === 1 ? '' : 's'}</th></tr>
                {rows.map((r) => (
                  <tr key={r.endpoint.id} className="border-t border-line">
                    <td className="max-w-[20rem] px-3 py-1.5">
                      <span className="group flex min-w-0 items-center gap-2">
                        <Method m={r.endpoint.method} /><span className="truncate font-mono text-ink" title={`${r.endpoint.host}${r.endpoint.pathTemplate}`}>{r.endpoint.pathTemplate}</span>
                        <button type="button" onClick={() => setFill(fill?.kind === 'row' && fill.endpointId === r.endpoint.id ? null : { kind: 'row', endpointId: r.endpoint.id })} aria-label={`Fill row ${r.endpoint.method} ${r.endpoint.pathTemplate}`} title="Fill this row for every test user" className={cn('ml-auto shrink-0 rounded p-0.5 text-faint opacity-60 hover:bg-raised hover:text-ink group-hover:opacity-100', fill?.kind === 'row' && fill.endpointId === r.endpoint.id && 'text-accent opacity-100')}><PaintBucket className="h-3 w-3" /></button>
                      </span>
                    </td>
                    {data!.roles.map((role) => {
                      const cell = r.cells[role.key];
                      const seen = r.observed[role.key]?.count ?? 0;
                      const on = pick?.endpointId === r.endpoint.id && pick.role === role.key;
                      return (
                        <td key={role.key} className="px-2 py-1.5">
                          <button
                            type="button"
                            onClick={() => setPick(on ? null : { endpointId: r.endpoint.id, role: role.key })}
                            aria-pressed={on}
                            aria-label={`${role.label}, ${r.endpoint.method} ${r.endpoint.pathTemplate}: ${cell ? STATUS[cell.status].label : 'Not recorded'}`}
                            title={!cell && seen > 0 ? `Called ${seen} times as ${role.label} in the captured traffic, nothing recorded yet` : undefined}
                            className={cn('min-w-[4.5rem] whitespace-nowrap rounded-md border px-2 py-0.5 text-[11px]', cell ? STATUS[cell.status].cls : seen > 0 ? 'border-dashed border-accent/40 text-accent/80 hover:text-accent' : 'border-transparent text-faint hover:border-line hover:text-dim', on && 'ring-2 ring-accent/60')}
                          >
                            {cell ? STATUS[cell.status].label : seen > 0 ? 'To record' : '—'}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
          {data && groups.length === 0 && <p className="px-4 py-6 text-sm text-dim">Nothing matches. Clear the search or the filters.</p>}
          <p className="border-t border-line px-3 py-2 text-[11px] text-faint">A cell reflects a recorded verification, not inferred access. <b>To record</b>: the test user reached the endpoint in the captured traffic and nothing is recorded yet. <b>—</b>: not recorded and not seen.</p>
        </div>
        {picked && pickedRole && (
          <CellPanel
            key={`${pick!.endpointId}:${pick!.role}:${environment}`}
            programId={programId}
            row={picked}
            role={pickedRole}
            environment={environment}
            busy={save.isPending}
            onSet={(status, note) => save.mutate({ endpointId: picked.endpoint.id, role: pickedRole.key, status, ...(note !== undefined && { note }) })}
            onClose={() => setPick(null)}
          />
        )}
      </div>
    </div>
  );
}

function CellPanel({ programId, row, role, environment, busy, onSet, onClose }: {
  programId: string;
  row: Row;
  role: RoleCoverage['roles'][number];
  environment: string;
  busy: boolean;
  onSet: (status: RoleStatus | null, note?: string) => void;
  onClose: () => void;
}) {
  const cell = row.cells[role.key];
  const seen = row.observed[role.key];
  const [note, setNote] = useState(cell?.note ?? '');
  return (
    <section aria-label="Selected cell" className="hud space-y-3 px-4 py-4 xl:sticky xl:top-4">
      <header className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="eyebrow !text-[10px]">Selected cell</div>
          <h2 className="text-base font-semibold text-ink">{role.label}</h2>
          <div className="mt-0.5 flex min-w-0 items-center gap-1.5"><Method m={row.endpoint.method} /><span className="break-all font-mono text-xs text-dim">{row.endpoint.pathTemplate}</span></div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="inline-grid h-6 w-6 place-items-center rounded-md text-faint hover:bg-raised hover:text-ink"><X className="h-4 w-4" /></button>
      </header>
      <div role="group" aria-label="Record a result" className="flex flex-wrap gap-1.5">
        {ORDER.map((s) => (
          <button key={s} type="button" disabled={busy} aria-pressed={cell?.status === s} onClick={() => onSet(s, note)} className={cn('rounded-md border px-2.5 py-1 text-xs disabled:opacity-50', cell?.status === s ? STATUS[s].cls : 'border-line text-dim hover:border-line-hot hover:text-ink')}>
            {STATUS[s].label}
          </button>
        ))}
        {cell && <button type="button" disabled={busy} onClick={() => onSet(null)} className="rounded-md px-2 py-1 text-xs text-faint hover:text-bad disabled:opacity-50">Clear</button>}
      </div>
      <label className="block text-xs text-dim">
        Note or evidence
        <textarea value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => { if (cell && note !== (cell.note ?? '')) onSet(cell.status, note); }} rows={3} placeholder="What you checked, the build, a ticket…" className="mt-1 w-full rounded-lg border border-line bg-raised p-2 text-xs text-ink" />
      </label>
      <dl className="grid grid-cols-[7rem_1fr] gap-y-1 text-xs">
        <dt className="text-dim">Environment</dt><dd className="text-ink">{environment || 'none named'}</dd>
        <dt className="text-dim">Recorded by</dt><dd className="text-ink">{cell?.recordedBy ?? (cell ? 'this computer' : '—')}</dd>
        <dt className="text-dim">Updated</dt><dd className="text-ink">{cell ? new Date(cell.updatedAt).toLocaleString() : 'not recorded'}</dd>
      </dl>
      <div className="rounded-lg border border-line px-3 py-2 text-xs">
        <div className="eyebrow !text-[10px]">Observed in the captured traffic</div>
        <p className="mt-1 text-dim">
          {seen && seen.count > 0
            ? <>Called {seen.count} time{seen.count === 1 ? '' : 's'} as {role.label}: {seen.ok} allowed, {seen.denied} denied.</>
            : <>Not called as {role.label} in the captured traffic.</>}
        </p>
        <p className="mt-1 text-[11px] text-faint">What the traffic showed, not a verification.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Link to={`/p/${programId}/endpoints/${row.endpoint.id}`} className="inline-flex items-center gap-1 rounded-md border border-line px-2.5 py-1 text-xs text-dim hover:text-ink">Open endpoint <ArrowUpRight className="h-3.5 w-3.5" aria-hidden /></Link>
        <Link to={`/p/${programId}/access`} className="inline-flex items-center gap-1 rounded-md border border-line px-2.5 py-1 text-xs text-dim hover:text-ink">Access Matrix</Link>
      </div>
    </section>
  );
}

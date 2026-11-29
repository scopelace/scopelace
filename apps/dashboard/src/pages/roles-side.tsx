import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import { type CSSProperties, type ReactNode, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { GetStarted } from '../components/get-started';
import { cn, Empty, Method, PageHeader } from '../components/ui';
import { type AuthMatrix, insightApi } from '../lib/api';
import { buildRoleTree, type Diff, diffsOf, type Folder, type Mark, markOf } from '../lib/role-tree';
import { isStaticPath } from '../lib/static-path';

/*
 * Roles side by side: the same folder tree once, with one column per test
 * user (and Guest), so what each role reached lines up row by row. Filters
 * keep the rows where roles differ, where a guest got an answer, or where a
 * role never tried. From captured traffic only: a difference is a lead to
 * check by hand.
 */

const MARK: Record<Mark, { sign: string; label: string; cls: string }> = {
  reached: { sign: '✓', label: 'reached', cls: 'border-good/50 bg-good/10 text-good' },
  refused: { sign: '✗', label: 'refused', cls: 'border-line-hot text-dim' },
  other: { sign: '!', label: 'other status only', cls: 'border-warn/50 text-warn' },
  untried: { sign: '—', label: 'not tried', cls: 'border-transparent text-faint' },
};
const SHOW: { id: 'all' | Diff; label: string; hint: string }[] = [
  { id: 'all', label: 'Everything', hint: 'Every endpoint' },
  { id: 'differs', label: 'Roles differ', hint: 'Reached by one role, refused for another' },
  { id: 'same', label: 'Same object, several users', hint: 'One object (the same URL) answered for two or more test users' },
  { id: 'guest', label: 'Guest reached', hint: 'Answered with no credentials' },
  { id: 'gaps', label: 'Not tried by every role', hint: 'Some role never called it: where to test next' },
];

type Row = AuthMatrix['rows'][number];

/** The object a URL names: the parts the path template has as {placeholders} (ws-101 in /api/workspaces/ws-101/members). */
export function objectIdOf(template: string, url: string) {
  const t = template.split('/');
  const u = (url.split('?')[0] ?? url).split('/');
  const ids = t.map((seg, i) => (seg.startsWith('{') ? u[i] : undefined)).filter(Boolean);
  return ids.length ? ids.join('/') : url.split('?')[1] ?? url;
}

export function RolesSidePage() {
  const { programId = '' } = useParams();
  const matrix = useQuery({ queryKey: ['program', programId, 'auth-matrix'], queryFn: () => insightApi.matrix(programId) });
  const data = matrix.data;
  const allRoles = useMemo(() => (data ? [...data.identities.map((i) => ({ key: i.id, label: i.label, color: i.color })), { key: 'anonymous', label: 'Guest', color: 'var(--color-dim)' }] : []), [data]);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const roles = allRoles.filter((r) => !hidden.has(r.key));
  const keys = roles.map((r) => r.key);
  // null: open on the first view that has rows (roles differ, same object, guest reached, then gaps).
  const [picked, setShow] = useState<'all' | Diff | null>(null);
  const [q, setQ] = useState('');
  const [hideStatic, setHideStatic] = useState(true);
  const [closed, setClosed] = useState<Set<string>>(new Set());

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data?.rows ?? []).filter((r) => (!hideStatic || !isStaticPath(r.endpoint)) && (!needle || `${r.endpoint.method} ${r.endpoint.host}${r.endpoint.pathTemplate}`.toLowerCase().includes(needle)));
  }, [data, q, hideStatic]);
  const counts = useMemo(() => {
    const c: Record<'all' | Diff, number> = { all: rows.length, differs: 0, same: 0, guest: 0, gaps: 0 };
    for (const r of rows) for (const d of diffsOf(r, keys)) c[d] += 1;
    return c;
  }, [rows, keys]);
  const show: 'all' | Diff = picked ?? (['differs', 'same', 'guest', 'gaps'] as const).find((d) => counts[d] > 0) ?? 'all';
  const shown = useMemo(() => (show === 'all' ? rows : rows.filter((r) => diffsOf(r, keys).includes(show))), [rows, show, keys]);
  const tree = useMemo(() => buildRoleTree(shown), [shown]);

  if (data && data.rows.length === 0) {
    return (
      <div className="max-w-6xl">
        <PageHeader title="Roles side by side" help="roles-side" subtitle="What each test user reached, row by row, as a folder tree." />
        <Empty title="No endpoints yet" action={<GetStarted />}>Import traffic first.</Empty>
      </div>
    );
  }

  const grid = { gridTemplateColumns: `minmax(16rem, 1fr) repeat(${roles.length}, minmax(5.5rem, 7rem))` };
  const toggle = (key: string) => setClosed((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });

  const reachedIn = (f: Folder, role: string) => f.all.filter((r) => markOf(r.cells[role]) === 'reached').length;
  const renderFolder = (f: Folder, depth: number): ReactNode => {
    const open = !closed.has(f.key);
    return (
      <div key={f.key} role="rowgroup" aria-label={`Folder ${f.label}`}>
        <div role="row" className="grid items-center border-t border-line bg-raised/40" style={grid}>
          <div role="rowheader" className="flex min-w-0 items-center gap-1 py-1 pr-2" style={{ paddingLeft: `${8 + Math.min(depth, 5) * 14}px` }}>
            <button type="button" onClick={() => toggle(f.key)} aria-expanded={open} aria-label={`${open ? 'Fold' : 'Open'} ${f.label}`} className="grid h-5 w-5 shrink-0 place-items-center rounded text-dim hover:bg-raised hover:text-ink">
              {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            </button>
            <span className={cn('truncate font-mono text-xs', depth === 0 ? 'font-semibold text-ink' : 'text-dim')}>{depth === 0 ? f.label : `/${f.label}`}</span>
            <span className="shrink-0 text-[10px] text-faint">{f.all.length}</span>
          </div>
          {roles.map((r) => (
            <div key={r.key} role="cell" className="px-2 text-center font-mono text-[10px] text-faint" title={`${r.label} reached ${reachedIn(f, r.key)} of ${f.all.length} here`}>{reachedIn(f, r.key)}/{f.all.length}</div>
          ))}
        </div>
        {open && (
          <>
            {f.rows.map((row) => <EndpointLine key={row.endpoint.id} row={row} depth={depth + 1} roles={roles} keys={keys} grid={grid} programId={programId} />)}
            {f.folders.map((x) => renderFolder(x, depth + 1))}
          </>
        )}
      </div>
    );
  };

  return (
    <div>
      <PageHeader
        title="Roles side by side"
        help="roles-side"
        subtitle="The endpoints as a folder tree, with what each test user reached in the captured traffic, row by row. A difference is a lead to check by hand, not a finding."
      />
      <div className="mb-3 flex flex-wrap items-center gap-2" role="toolbar" aria-label="Roles side by side options">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Rows to show">
          {SHOW.map((s) => (
            <button key={s.id} type="button" aria-pressed={show === s.id} title={s.hint} onClick={() => setShow(s.id)} className={cn('rounded-lg border px-3 py-1.5 text-xs', show === s.id ? 'border-accent/60 bg-accent/10 text-ink' : 'border-line bg-panel text-dim hover:text-ink')}>
              {s.label} <span className="font-mono text-faint">{counts[s.id]}</span>
            </button>
          ))}
        </div>
        <label className="flex min-w-[12rem] flex-1 items-center gap-2 rounded-lg border border-line bg-panel px-2.5 py-1.5 text-xs text-dim focus-within:border-accent/60 sm:max-w-xs">
          <Search className="h-3.5 w-3.5" aria-hidden />
          <input aria-label="Find an endpoint" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find an endpoint…" className="min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-faint" />
        </label>
        <label className="flex items-center gap-1.5 text-xs text-dim"><input type="checkbox" checked={hideStatic} onChange={(e) => setHideStatic(e.target.checked)} /> Hide static files</label>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-1.5 text-xs" role="group" aria-label="Roles shown">
        <span className="text-dim">Roles</span>
        {allRoles.map((r) => (
          <button key={r.key} type="button" aria-pressed={!hidden.has(r.key)} onClick={() => setHidden((h) => { const n = new Set(h); if (n.has(r.key)) n.delete(r.key); else if (allRoles.length - n.size > 1) n.add(r.key); return n; })} className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5', hidden.has(r.key) ? 'border-line text-faint line-through' : 'border-line-hot text-ink')}>
            <span className="h-2 w-2 rounded-full" style={{ background: r.color }} aria-hidden />{r.label}
          </button>
        ))}
        {data && data.identities.length === 0 && <span className="text-faint">Only Guest so far. <Link to={`/p/${programId}/access`} className="text-accent hover:underline">Name your test users on the Access Matrix</Link> to compare roles.</span>}
      </div>
      <div className="overflow-x-auto rounded-xl border border-line bg-panel">
        <div role="table" aria-label="Roles side by side" className="min-w-fit">
          <div role="row" className="sticky top-0 z-10 grid items-end bg-panel text-[11px] text-dim" style={grid}>
            <div role="columnheader" className="px-3 py-2 font-medium">Endpoint</div>
            {roles.map((r) => (
              <div key={r.key} role="columnheader" className="px-2 py-2 text-center font-medium">
                <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: r.color }} aria-hidden />{r.label}</span>
              </div>
            ))}
          </div>
          {tree.map((f) => renderFolder(f, 0))}
          {data && tree.length === 0 && <p className="border-t border-line px-4 py-6 text-sm text-dim">{show === 'all' ? 'Nothing matches the search.' : `No endpoint where ${SHOW.find((s) => s.id === show)!.hint.toLowerCase()}.`}</p>}
        </div>
      </div>
      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-faint">
        {(Object.keys(MARK) as Mark[]).map((m) => <span key={m}><span className={cn('inline-block w-5 rounded border text-center', MARK[m].cls)}>{MARK[m].sign}</span> {MARK[m].label}</span>)}
        <span>Folder rows count endpoints reached / endpoints in the folder.</span>
      </p>
    </div>
  );
}

function EndpointLine({ row, depth, roles, keys, grid, programId }: { row: Row; depth: number; roles: { key: string; label: string }[]; keys: string[]; grid: CSSProperties; programId: string }) {
  const diffs = diffsOf(row, keys);
  const reached = roles.find((r) => markOf(row.cells[r.key]) === 'reached');
  const refused = roles.find((r) => markOf(row.cells[r.key]) === 'refused');
  return (
    <div role="row" aria-label={`${row.endpoint.method} ${row.endpoint.pathTemplate}`} className={cn('grid items-center border-t border-line', diffs.includes('guest') ? 'bg-bad/5' : (diffs.includes('differs') || diffs.includes('same')) && 'bg-warn/5')} style={grid}>
      <div role="rowheader" className="flex min-w-0 items-center gap-2 py-1 pr-2" style={{ paddingLeft: `${30 + Math.min(depth, 5) * 14}px` }}>
        <Method m={row.endpoint.method} />
        <Link to={`/p/${programId}/endpoints?q=${encodeURIComponent(row.endpoint.host)}&ep=${row.endpoint.id}`} className="min-w-0 truncate font-mono text-xs text-ink hover:text-accent" title={`${row.endpoint.host}${row.endpoint.pathTemplate}`}>{row.endpoint.pathTemplate.split('/').filter(Boolean).at(-1) ?? '/'}</Link>
        {diffs.includes('same') && row.sameObject && (
          <Link to={`/p/${programId}/compare?a=${row.sameObject.exchangeIds[0]}&b=${row.sameObject.exchangeIds[1]}`} className="shrink-0 rounded border border-warn/60 px-1.5 text-[10px] text-warn hover:bg-warn/10" title={`${row.sameObject.url} answered 2xx for ${row.sameObject.users.length} test users: compare two of them`}>same object · {objectIdOf(row.endpoint.pathTemplate, row.sameObject.url)}</Link>
        )}
        {reached && refused && (
          <Link to={`/p/${programId}/compare?a=${row.cells[reached.key]!.lastExchangeId}&b=${row.cells[refused.key]!.lastExchangeId}`} className="shrink-0 rounded border border-accent/50 px-1.5 text-[10px] text-accent hover:bg-accent/10" title={`Compare ${reached.label} (reached) with ${refused.label} (refused)`}>compare</Link>
        )}
      </div>
      {roles.map((r) => {
        const c = row.cells[r.key];
        const m = markOf(c);
        return (
          <div key={r.key} role="cell" className="px-2 py-1 text-center">
            <span aria-label={`${r.label}: ${MARK[m].label}`} title={c ? `${r.label}: ${c.count} request${c.count === 1 ? '' : 's'}, statuses ${c.statuses.join(', ')}` : `${r.label}: not tried`} className={cn('inline-block min-w-[2.25rem] rounded-md border px-1.5 py-0.5 font-mono text-[11px]', MARK[m].cls)}>
              {MARK[m].sign}{c && m !== 'untried' ? <span className="ml-1 text-[10px] opacity-70">{c.statuses.slice(0, 1).join('')}</span> : null}
            </span>
          </div>
        );
      })}
    </div>
  );
}

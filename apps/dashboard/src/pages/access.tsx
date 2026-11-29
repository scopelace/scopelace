import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { FLAG_TEXT } from '../components/graph/insight';
import { TimelinePage } from './timeline';
import { Button, cn, Empty, ErrorNote, Method, PageHeader, Panel } from '../components/ui';
import { type Identity, insightApi, type MatrixCell } from '../lib/api';
import { fmtTime } from '../lib/format';

/*
 * The authorization matrix. Test users are recognised by the fingerprints of
 * their masked credentials (never the values): name each fingerprint once
 * and every request it was sent with counts for that user.
 */

const FLAG_SHORT: Record<string, string> = {
  'same-object': 'same object, several users',
  'shared-object': 'several users on object route',
  'one-user-only': 'one user only',
  'anonymous-ok': 'works without login',
  'denied-for-some': 'denied for some',
};

const kb = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(n < 10_240 ? 1 : 0)} kB`);

function Cell({ c, programId }: { c: MatrixCell | undefined; programId: string }) {
  if (!c) return <span className="text-[10px] text-faint" title="This user has not called this endpoint">not tried</span>;
  const tone = c.ok > 0 && c.denied === 0 ? 'text-good' : c.ok === 0 && c.denied > 0 ? 'text-bad' : c.ok > 0 ? 'text-warn' : 'text-dim';
  return (
    <Link to={`/p/${programId}/traffic?open=${c.lastExchangeId}`} title={`${c.count} requests · statuses ${c.statuses.join(', ')} · open the latest`} className="group inline-flex flex-col items-center leading-tight">
      <span className={cn('font-mono text-xs', tone)}>{c.statuses.slice(0, 3).join(' ')}</span>
      <span className="text-[10px] text-faint group-hover:text-accent">{c.count}×{c.okSize !== null && <> · {kb(c.okSize)}</>}</span>
    </Link>
  );
}

function IdentityRow({ i, programId }: { i: Identity; programId: string }) {
  const qc = useQueryClient();
  const [label, setLabel] = useState(i.label);
  const save = useMutation({
    mutationFn: (body: { label?: string; color?: string; fingerprints?: string[] }) => insightApi.updateIdentity(programId, i.id, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['program', programId] }),
  });
  const remove = useMutation({ mutationFn: () => insightApi.removeIdentity(programId, i.id), onSuccess: () => qc.invalidateQueries({ queryKey: ['program', programId] }) });
  return (
    <li className="flex flex-wrap items-center gap-2 py-2">
      <input type="color" value={i.color} onChange={(e) => save.mutate({ color: e.target.value })} aria-label={`Colour of ${i.label}`} className="h-6 w-6 cursor-pointer rounded border-0 bg-transparent" />
      <input value={label} onChange={(e) => setLabel(e.target.value)} onBlur={() => label.trim() && label !== i.label && save.mutate({ label })} aria-label="Name" className="w-36 rounded border border-line bg-raised px-2 py-1 text-sm" />
      <span className="flex flex-wrap gap-1">
        {i.fingerprints.map((fp) => (
          <button key={fp} type="button" title="Remove this credential from the user" onClick={() => save.mutate({ fingerprints: i.fingerprints.filter((f) => f !== fp) })} className="rounded bg-raised px-1.5 py-0.5 font-mono text-[11px] text-dim hover:line-through">
            {fp}
          </button>
        ))}
        {i.fingerprints.length === 0 && <span className="text-xs text-faint">no credentials yet: assign one below</span>}
      </span>
      <button type="button" onClick={() => remove.mutate()} className="ml-auto inline-grid h-6 w-6 shrink-0 place-items-center rounded-md text-faint transition hover:bg-bad/10 hover:text-bad" aria-label={`Delete ${i.label}`}><Trash2 className="h-4 w-4" /></button>
      <ErrorNote error={save.error ?? remove.error} />
    </li>
  );
}

export function AccessPage() {
  const [viewParams, setViewParams] = useSearchParams();
  const asTimeline = viewParams.get('view') === 'timeline';
  const setView = (v: 'matrix' | 'timeline') => setViewParams((p) => { if (v === 'timeline') p.set('view', 'timeline'); else p.delete('view'); return p; }, { replace: true });
  const { programId = '' } = useParams();
  const qc = useQueryClient();
  const identities = useQuery({ queryKey: ['program', programId, 'identities'], queryFn: () => insightApi.identities(programId) });
  const creds = useQuery({ queryKey: ['program', programId, 'credentials'], queryFn: () => insightApi.credentials(programId) });
  const matrix = useQuery({ queryKey: ['program', programId, 'auth-matrix'], queryFn: () => insightApi.matrix(programId) });
  const [name, setName] = useState('');
  const [hintsOnly, setHintsOnly] = useState(false);
  const [gapsOnly, setGapsOnly] = useState(false);
  const [filter, setFilter] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: ['program', programId] });
  const create = useMutation({ mutationFn: () => insightApi.createIdentity(programId, { label: name.trim() }), onSuccess: () => { setName(''); void refresh(); } });
  const assign = useMutation({
    mutationFn: ({ fp, to }: { fp: string; to: string }) => {
      const target = identities.data!.find((i) => i.id === to);
      if (target) return insightApi.updateIdentity(programId, to, { fingerprints: [...target.fingerprints, fp] });
      const owner = identities.data!.find((i) => i.fingerprints.includes(fp));
      return insightApi.updateIdentity(programId, owner!.id, { fingerprints: owner!.fingerprints.filter((f) => f !== fp) });
    },
    onSuccess: refresh,
  });

  const m = matrix.data;
  const label = (col: string) => (col === 'anonymous' ? 'No credentials' : col === 'unlabelled' ? 'Unnamed credentials' : (m?.identities.find((i) => i.id === col)?.label ?? col));
  const color = (col: string) => m?.identities.find((i) => i.id === col)?.color;
  const userCols = (m?.columns ?? []).filter((c) => c !== 'anonymous' && c !== 'unlabelled');
  const notTried = (r: NonNullable<typeof m>['rows'][number]) => userCols.filter((c) => !r.cells[c]).length;
  const needle = filter.trim().toLowerCase();
  const rows = (m?.rows ?? []).filter(
    (r) =>
      Object.keys(r.cells).length > 0 &&
      (!hintsOnly || r.flags.length > 0) &&
      (!gapsOnly || notTried(r) > 0) &&
      (!needle || `${r.endpoint.method} ${r.endpoint.host} ${r.endpoint.pathTemplate}`.toLowerCase().includes(needle)),
  );
  const gaps = (m?.rows ?? []).filter((r) => Object.keys(r.cells).length > 0 && notTried(r) > 0).length;

  return (
    <div>
      <PageHeader
        eyebrow="Analyse"
        title="Access Matrix"
        help="access"
        subtitle="Who could call what. Name your test users by their masked credentials, then compare what each one got back from every endpoint. Differences are where access-control bugs hide."
      />
      <div className="mb-3 flex items-center gap-1 text-xs" role="group" aria-label="Access view">
        {(['matrix', 'timeline'] as const).map((v) => (
          <button key={v} type="button" aria-pressed={(v === 'timeline') === asTimeline} onClick={() => setView(v)} className={cn('rounded-md border px-3 py-1', (v === 'timeline') === asTimeline ? 'border-accent/60 bg-accent/10 text-ink' : 'border-line text-dim hover:text-ink')}>
            {v === 'matrix' ? 'Matrix' : 'One user’s timeline'}
          </button>
        ))}
      </div>
      {asTimeline ? <TimelinePage embedded /> : <>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Test users">
          <ul className="divide-y divide-line">
            {identities.data?.map((i) => <IdentityRow key={i.id} i={i} programId={programId} />)}
          </ul>
          <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) create.mutate(); }}>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="User A, User B, Admin…" aria-label="New test user" className="flex-1 rounded-lg border border-line bg-raised px-2 py-1.5 text-sm" />
            <Button type="submit" disabled={!name.trim() || create.isPending}><Plus className="h-4 w-4" aria-hidden /> Add</Button>
          </form>
          <ErrorNote error={create.error} />
          <p className="mt-2 text-xs text-faint">Tip: log in as each user in its own Firefox container, browse a little, import, then assign the new fingerprints here.</p>
        </Panel>
        <Panel title="Credentials seen in requests">
          {creds.data?.length === 0 && <p className="text-sm text-dim">No masked credentials in the traffic yet.</p>}
          <div className="max-h-80 overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-dim"><tr><th className="pb-1 font-normal">Fingerprint</th><th className="pb-1 font-normal">Kind</th><th className="pb-1 text-right font-normal">Requests</th><th className="pb-1 font-normal pl-3">Last seen</th><th className="pb-1 font-normal">Belongs to</th></tr></thead>
              <tbody>
                {creds.data?.map((c) => (
                  <tr key={c.fingerprint} className="border-t border-line">
                    <td className="py-1 font-mono text-xs text-ink">{c.fingerprint}</td>
                    <td className="text-xs text-dim">{c.kind}</td>
                    <td className="text-right font-mono text-xs">{c.requests} <span className="text-faint">/ {c.endpoints} ep</span></td>
                    <td className="pl-3 text-xs text-faint">{fmtTime(c.lastSeenAt)}</td>
                    <td>
                      <select
                        aria-label={`Owner of ${c.fingerprint}`}
                        value={c.identityId ?? ''}
                        disabled={assign.isPending || !identities.data?.length}
                        onChange={(e) => assign.mutate({ fp: c.fingerprint, to: e.target.value })}
                        className="rounded border border-line bg-raised px-1 py-0.5 text-xs"
                      >
                        <option value="">—</option>
                        {identities.data?.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ErrorNote error={assign.error} />
        </Panel>
      </div>

      <Panel
        className="mt-4"
        title="Endpoint × user"
        action={
          <div className="flex flex-wrap items-center gap-3 text-xs text-dim">
            <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter endpoints" aria-label="Filter the matrix" className="w-40 rounded-md border border-line bg-raised px-2 py-1 text-xs text-ink" />
            <label className="flex items-center gap-2"><input type="checkbox" checked={hintsOnly} onChange={(e) => setHintsOnly(e.target.checked)} />Only rows with a hint</label>
            {userCols.length >= 2 && <label className="flex items-center gap-2"><input type="checkbox" checked={gapsOnly} onChange={(e) => setGapsOnly(e.target.checked)} />Only rows a user has not tried ({gaps})</label>}
          </div>
        }
      >
        {m && rows.length === 0 && (needle || hintsOnly || gapsOnly ? <p className="text-sm text-dim">No rows match.</p> : <Empty title="Nothing to compare yet">Import traffic from at least two test users.</Empty>)}
        {m && rows.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-dim">
                  <th className="pb-2 font-normal">Endpoint</th>
                  {m.columns.map((c) => (
                    <th key={c} className="px-2 pb-2 text-center font-normal">
                      <span className="inline-flex items-center gap-1.5">{color(c) && <span className="h-2 w-2 rounded-full" style={{ background: color(c) }} aria-hidden />}{label(c)}</span>
                    </th>
                  ))}
                  <th className="pb-2 font-normal">Check</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.endpoint.id} className="border-t border-line align-middle">
                    <td className="py-1.5 pr-3">
                      <Link to={`/p/${programId}/endpoints/${r.endpoint.id}`} className="flex items-center gap-1.5 hover:text-accent">
                        <Method m={r.endpoint.method} /><span className="font-mono text-xs">{r.endpoint.pathTemplate}</span>
                      </Link>
                    </td>
                    {m.columns.map((c) => <td key={c} className="px-2 text-center"><Cell c={r.cells[c]} programId={programId} /></td>)}
                    <td className="text-xs">
                      {r.flags.map((f) => <span key={f} title={FLAG_TEXT[f]} className="mr-1 inline-block rounded bg-violet/15 px-1.5 py-0.5 text-violet">{FLAG_SHORT[f]}</span>)}
                      {r.sameObject && r.sameObject.exchangeIds.length >= 2 && (
                        <Link to={`/p/${programId}/compare?a=${r.sameObject.exchangeIds[0]}&b=${r.sameObject.exchangeIds[1]}`} title={`${r.sameObject.url} answered 2xx to ${r.sameObject.users.map(label).join(' and ')}`} className="mt-0.5 block font-mono text-[11px] text-accent hover:underline">
                          {r.sameObject.url.length > 40 ? `${r.sameObject.url.slice(0, 40)}…` : r.sameObject.url} · compare
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-xs text-faint">Green: only 2xx. Red: only 401/403/404. Amber: mixed. The size is the typical size of the 2xx answers: two users getting the same size on an object route is worth a look. &ldquo;Not tried&rdquo;: that user never called it. Click a cell to open the latest request. Hints are things to check by hand, not findings.</p>
      </Panel>
      </>}
    </div>
  );
}

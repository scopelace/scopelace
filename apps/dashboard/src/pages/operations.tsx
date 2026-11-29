import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Play, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Button, Empty, ErrorNote, PageHeader, Panel, cn } from '../components/ui';
import { api, opsApi, type ModuleManifest, type ModuleRun } from '../lib/api';
import { fmtTime } from '../lib/format';

export function OperationsList() {
  const { programId = '' } = useParams();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [objective, setObjective] = useState('');
  const ops = useQuery({ queryKey: ['program', programId, 'operations'], queryFn: () => opsApi.list(programId) });
  const create = useMutation({
    mutationFn: () => opsApi.create(programId, { name, objective }),
    onSuccess: () => {
      setName('');
      setObjective('');
      void qc.invalidateQueries({ queryKey: ['program', programId, 'operations'] });
    },
  });
  return (
    <div>
      <PageHeader title="Operations" subtitle="An operation is one authorized engagement: its objective, the modules run, and their results. Every run is audited." />
      <Panel title="New operation">
        <div className="grid gap-2 md:grid-cols-[1fr_2fr_auto]">
          <input aria-label="Operation name" placeholder="Name, e.g. Week 1 passive review" value={name} onChange={(e) => setName(e.target.value)} className="rounded-lg border border-line bg-raised px-2 py-1.5 text-sm" />
          <input aria-label="Objective" placeholder="Objective" value={objective} onChange={(e) => setObjective(e.target.value)} className="rounded-lg border border-line bg-raised px-2 py-1.5 text-sm" />
          <Button tone="primary" disabled={name.length < 3 || objective.length < 3 || create.isPending} onClick={() => create.mutate()}><Plus className="h-4 w-4" aria-hidden /> Create</Button>
        </div>
        <div className="mt-2"><ErrorNote error={create.error} /></div>
      </Panel>
      <div className="mt-4 space-y-2">
        {ops.data?.length === 0 && <Empty title="No operations yet" />}
        {ops.data?.map((o) => (
          <Link key={o.id} to={`/p/${programId}/operations/${o.id}`} className="block rounded-xl border border-line bg-panel px-4 py-3 hover:border-accent/60">
            <div className="flex items-center justify-between">
              <span className="font-semibold">{o.name}</span>
              <span className={cn('text-xs', o.status === 'active' ? 'text-good' : 'text-faint')}>{o.status}</span>
            </div>
            <div className="mt-1 text-sm text-dim">{o.objective}</div>
            <div className="mt-1 text-xs text-faint">{fmtTime(o.createdAt)} · {o._count?.runs ?? 0} runs</div>
          </Link>
        ))}
      </div>
    </div>
  );
}

const SEV: Record<string, string> = { info: 'border-line text-dim', low: 'border-accent/50 text-accent', medium: 'border-warn/50 text-warn' };

function cellTone(v: string | number) {
  const s = String(v);
  if (s === '·') return 'text-faint';
  if (/(^|,)2\d\d/.test(s)) return 'text-good';
  if (/(^|,)[45]\d\d/.test(s)) return 'text-warn';
  return 'text-dim';
}

function RunResult({ run }: { run: ModuleRun }) {
  const qc = useQueryClient();
  const { programId = '' } = useParams();
  const promote = useMutation({ mutationFn: (i: number) => opsApi.promote(run.id, i), onSuccess: () => qc.invalidateQueries({ queryKey: ['program', programId, 'hypotheses'] }) });
  const r = run.result;
  if (!r) return <p className="text-sm text-bad">{run.error ?? run.status}</p>;
  return (
    <div className="space-y-3">
      <p className="text-sm text-dim">{r.summary}</p>
      {r.table && (
        <div className="overflow-x-auto">
          <table className="w-full text-xs" aria-label={`${run.moduleId} table`}>
            <thead className="text-left text-dim"><tr>{r.table.columns.map((c) => <th key={c} className="pb-1 pr-3 font-normal">{c}</th>)}</tr></thead>
            <tbody>
              {r.table.rows.map((row, i) => (
                <tr key={i} className="border-t border-line">
                  {row.map((v, j) => <td key={j} className={cn('py-1 pr-3 font-mono', j > 0 && cellTone(v))}>{v}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ul className="space-y-2">
        {r.observations.map((o, i) => (
          <li key={i} className="rounded-lg border border-line bg-raised p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className={cn('rounded border px-1.5 text-[11px] font-medium', SEV[o.severity])}>{o.severity}</span>
              <span className="text-sm font-medium">{o.title}</span>
              {o.host && <span className="font-mono text-xs text-dim">{o.host}</span>}
              <Button className="ml-auto px-2 py-0.5 text-xs" disabled={promote.isPending} onClick={() => promote.mutate(i)}>Add as hypothesis</Button>
            </div>
            <p className="mt-1 text-xs text-dim">{o.detail}</p>
            {o.evidence.length > 0 && <p className="mt-1 text-[11px] text-faint">{o.evidence.length} request(s) as evidence</p>}
          </li>
        ))}
      </ul>
      {promote.isSuccess && <p className="text-sm text-good">Added to Findings as an unverified hypothesis.</p>}
      <ErrorNote error={promote.error} />
    </div>
  );
}

function ModuleCard({ m, operationId, active }: { m: ModuleManifest; operationId: string; active: boolean }) {
  const { programId = '' } = useParams();
  const qc = useQueryClient();
  const [params, setParams] = useState<Record<string, string>>({});
  const imports = useQuery({ queryKey: ['program', programId, 'imports'], queryFn: () => api.imports(programId), enabled: !!m.params });
  const run = useMutation({ mutationFn: () => opsApi.run(operationId, m.id, params), onSuccess: () => qc.invalidateQueries({ queryKey: ['operation', operationId] }) });
  return (
    <article className="rounded-xl border border-line bg-panel p-4" aria-label={`Module ${m.name}`}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">{m.name}</h3>
        <span className={cn('rounded border px-1.5 text-[11px]', m.kind === 'passive' ? 'border-good/50 text-good' : 'border-bad/50 text-bad')}>{m.kind}</span>
      </div>
      <p className="mt-1 text-sm text-dim">{m.description}</p>
      <p className="mt-1 text-xs text-faint">Learn: {m.lesson}</p>
      {m.params?.map((p) => (
        <label key={p.name} className="mt-2 block text-xs text-dim">
          {p.label}
          <select className="mt-0.5 w-full rounded-lg border border-line bg-raised px-2 py-1 text-sm" value={params[p.name] ?? ''} onChange={(e) => setParams({ ...params, [p.name]: e.target.value })}>
            <option value="">Choose…</option>
            {imports.data?.map((r) => <option key={r.id} value={r.id}>{r.fileName} · {fmtTime(r.startedAt)}</option>)}
          </select>
        </label>
      ))}
      {m.kind === 'passive' ? (
        <Button className="mt-3" disabled={!active || run.isPending} onClick={() => run.mutate()}><Play className="h-3.5 w-3.5" aria-hidden /> Run</Button>
      ) : (
        <Link className="mt-3 inline-block text-sm text-accent underline" to={`/p/${programId}/active?operation=${operationId}&module=${m.id}`}>Request approval…</Link>
      )}
      <div className="mt-2"><ErrorNote error={run.error} /></div>
    </article>
  );
}

export function OperationDetail() {
  const { programId = '', operationId = '' } = useParams();
  const qc = useQueryClient();
  const op = useQuery({ queryKey: ['operation', operationId, 'meta'], queryFn: () => opsApi.get(operationId) });
  const mods = useQuery({ queryKey: ['modules'], queryFn: opsApi.modules });
  const runs = useQuery({ queryKey: ['operation', operationId, 'runs'], queryFn: () => opsApi.runs(operationId) });
  const close = useMutation({ mutationFn: () => opsApi.close(operationId), onSuccess: () => qc.invalidateQueries({ queryKey: ['operation', operationId] }) });
  const active = op.data?.status === 'active';
  return (
    <div>
      <Link to={`/p/${programId}/operations`} className="text-xs text-dim hover:text-accent">← Operations</Link>
      <PageHeader
        title={op.data?.name ?? 'Operation'}
        subtitle={op.data ? `${op.data.objective} · ${op.data.status}` : ''}
        action={active && <Button onClick={() => window.confirm('Close this operation? No more modules can run in it.') && close.mutate()}>Close operation</Button>}
      />
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wider text-dim">Modules</h2>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {mods.data?.map((m) => <ModuleCard key={m.id} m={m} operationId={operationId} active={active} />)}
      </div>
      <h2 className="mb-2 mt-6 text-sm font-semibold uppercase tracking-wider text-dim">Runs</h2>
      <div className="space-y-3">
        {runs.data?.length === 0 && <Empty title="No runs yet" />}
        {runs.data?.map((r) => (
          <Panel key={r.id} title={`${mods.data?.find((m) => m.id === r.moduleId)?.name ?? r.moduleId} · ${fmtTime(r.createdAt)}`} action={<span className="text-xs text-dim">{r.kind} · {r.status}</span>}>
            <RunResult run={r} />
          </Panel>
        ))}
      </div>
    </div>
  );
}

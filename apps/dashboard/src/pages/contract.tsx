import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, FileCheck2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { cn, Empty, ErrorNote, Method, PageHeader, StatusCode } from '../components/ui';
import { api, type ContractDecision, type ContractOperation, type DifferenceKind } from '../lib/api';

/*
 * The API document against what the app really answered, as a table of
 * differences: endpoint, field, kind, how often, and your decision. Select a
 * row to see what the document expects next to what came back, with the
 * captured answer one click away. Only stored answers are read; nothing is sent.
 */

type Kind = DifferenceKind | 'status';
const KIND: Record<Kind, { label: string; className: string }> = {
  status: { label: 'Undocumented status', className: 'bg-bad/12 text-bad' },
  missing: { label: 'Missing field', className: 'bg-warn/12 text-warn' },
  'wrong-type': { label: 'Wrong type', className: 'bg-warn/12 text-warn' },
  'not-documented': { label: 'Field not in document', className: 'bg-violet/15 text-violet' },
  'unexpected-value': { label: 'Value not in list', className: 'bg-info/15 text-info' },
  shape: { label: 'Unexpected shape', className: 'bg-info/15 text-info' },
  null: { label: 'Unexpected null', className: 'bg-info/15 text-info' },
};
const DECISION: Record<ContractDecision, { label: string; className: string; hint: string }> = {
  bug: { label: 'Bug', className: 'border-bad/50 bg-bad/10 text-bad', hint: 'The app is wrong: report or fix it' },
  expected: { label: 'Expected', className: 'border-good/50 bg-good/10 text-good', hint: 'Fine as it is: hide it from the queue' },
  doc: { label: 'Document out of date', className: 'border-info/50 bg-info/10 text-info', hint: 'The app is right; the API document needs an update' },
};

interface Row {
  key: string;
  op: ContractOperation;
  kind: Kind;
  at: string;
  problem: string;
  field: string;
  count: number;
  exampleId: string;
  exampleStatus: number;
  expected: string;
  observed: string;
  review: ContractDecision | null;
}

function rowsOf(ops: ContractOperation[]): Row[] {
  return ops.flatMap((op) => [
    ...op.statuses.map((s) => ({
      key: `${op.opKey}|status|${s.status}`, op, kind: 'status' as Kind, at: 'status', problem: String(s.status), field: `HTTP ${s.status}`,
      count: s.count, exampleId: s.exampleId, exampleStatus: s.status,
      expected: op.documentedStatuses.length ? `Documented answers: ${op.documentedStatuses.join(', ')}` : 'No answers documented',
      observed: `HTTP ${s.status}`, review: s.review,
    })),
    ...op.problems.map((p) => ({
      key: `${op.opKey}|${p.at}|${p.problem}`, op, kind: p.kind as Kind, at: p.at, problem: p.problem, field: p.at,
      count: p.count, exampleId: p.exampleId, exampleStatus: p.exampleStatus, expected: p.expected, observed: p.observed, review: p.review,
    })),
  ]);
}

type View = 'open' | ContractDecision | 'all';

export function ContractPage() {
  const { programId = '' } = useParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['program', programId, 'contract'], queryFn: () => api.contract(programId) });
  const [view, setView] = useState<View>('open');
  const [kind, setKind] = useState<Kind | ''>('');
  const [sel, setSel] = useState<string | null>(null);
  const decide = useMutation({
    mutationFn: ({ r, state }: { r: Row; state: ContractDecision | null }) => api.contractReview(programId, { opKey: r.op.opKey, at: r.at, problem: r.problem, state }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['program', programId, 'contract'] }),
  });
  const d = q.data;
  const all = useMemo(() => rowsOf(d?.operations ?? []), [d]);
  const rows = all.filter((r) => (view === 'all' || (view === 'open' ? !r.review : r.review === view)) && (!kind || r.kind === kind));
  const picked = all.find((r) => r.key === sel) ?? rows[0];
  const never = (d?.operations ?? []).filter((o) => !o.endpointIds.length);
  const clean = (d?.operations ?? []).filter((o) => o.endpointIds.length && !o.problems.length && !o.statuses.length);
  const kinds = [...new Set(all.map((r) => r.kind))];
  const count = (v: View) => all.filter((r) => (v === 'all' ? true : v === 'open' ? !r.review : r.review === v)).length;

  return (
    <div>
      <PageHeader
        title="Spec vs traffic"
        help="contract"
        subtitle="Your OpenAPI document against what the app really answered. Each difference shows what the document expects and what came back; mark it a bug, expected, or the document being out of date."
      />
      <ErrorNote error={q.error ?? decide.error} />
      {d && d.withSchema === 0 ? (
        <Empty title="No API document with answer schemas yet" action={<Link className="text-sm text-accent hover:underline" to={`/p/${programId}/import`}>Import an OpenAPI document →</Link>}>
          Import the OpenAPI (or Swagger) document of the app. Each stored answer is then compared with what the document says it should look like.
        </Empty>
      ) : d ? (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            {[
              ['Documented operations', d.documented, 'in the imported document', ''],
              ['Called in your traffic', d.called, `of ${d.withSchema} with answer schemas`, ''],
              ['With differences', d.failing, `${all.length} differences, ${count('open')} to review`, d.failing ? 'text-warn' : ''],
              ['Never called', d.withSchema - d.called, 'no request reached them', ''],
            ].map(([k, v, note, tone]) => (
              <div key={k as string} role="group" aria-label={k as string} className="hud px-4 py-3">
                <div className="text-[11px] font-medium uppercase tracking-[0.12em] text-dim">{k}</div>
                <div className={cn('mt-0.5 font-mono text-2xl font-semibold tabular-nums text-ink', tone as string)}>{v}</div>
                <div className="truncate text-[11px] text-faint">{note}</div>
              </div>
            ))}
          </div>

          <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-line bg-panel px-3 py-2 text-xs" role="toolbar" aria-label="Filters">
            <span className="flex flex-wrap items-center gap-1" role="group" aria-label="Decision">
              {(['open', 'bug', 'doc', 'expected', 'all'] as View[]).map((v) => (
                <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={cn('rounded-md px-2 py-1 transition', view === v ? 'bg-accent/15 text-ink ring-1 ring-accent/50' : 'text-dim hover:bg-raised hover:text-ink')}>
                  {v === 'open' ? 'To review' : v === 'all' ? 'All' : DECISION[v].label} <span className="font-mono text-faint">{count(v)}</span>
                </button>
              ))}
            </span>
            {kinds.length > 1 && (
              <label className="ml-auto inline-flex items-center gap-2 text-dim">
                Kind
                <select aria-label="Kind of difference" value={kind} onChange={(e) => setKind(e.target.value as Kind | '')} className="rounded-md border border-line bg-raised px-2 py-1 text-xs text-ink">
                  <option value="">Any</option>
                  {kinds.map((k) => <option key={k} value={k}>{KIND[k].label}</option>)}
                </select>
              </label>
            )}
          </div>

          {all.length === 0 ? (
            <p className="rounded-xl border border-good/30 bg-good/5 px-4 py-3 text-sm text-good">Every checked answer matches the document.</p>
          ) : (
            <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(22rem,1fr)]">
              <div className="overflow-x-auto rounded-xl border border-line bg-panel">
                <table className="w-full text-sm" aria-label="Contract differences">
                  <thead className="bg-raised text-left text-[11px] uppercase tracking-[0.1em] text-faint">
                    <tr>
                      <th className="px-3 py-2 font-medium">Endpoint</th>
                      <th className="px-3 py-2 font-medium">Field</th>
                      <th className="px-3 py-2 font-medium">Difference</th>
                      <th className="px-3 py-2 text-right font-medium">Seen</th>
                      <th className="px-3 py-2 font-medium">Decision</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr
                        key={r.key}
                        tabIndex={0}
                        aria-selected={picked?.key === r.key}
                        onClick={() => setSel(r.key)}
                        onKeyDown={(e) => e.key === 'Enter' && setSel(r.key)}
                        className={cn('cursor-pointer border-t border-line hover:bg-raised focus:bg-raised focus:outline-none', picked?.key === r.key && '!bg-accent/10 shadow-[inset_2px_0_0_var(--color-accent)]')}
                      >
                        <td className="px-3 py-2"><span className="flex min-w-0 items-center gap-2"><Method m={r.op.method} /><span className="truncate font-mono text-xs">{r.op.pathTemplate}</span></span></td>
                        <td className="px-3 py-2 font-mono text-xs text-ink">{r.field}</td>
                        <td className="px-3 py-2"><span className={cn('whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-medium', KIND[r.kind].className)}>{KIND[r.kind].label}</span></td>
                        <td className="px-3 py-2 text-right font-mono text-xs text-dim" title={`${r.count} of the ${r.op.checked} answers checked`}>{r.count}<span className="text-faint">/{r.op.checked}</span></td>
                        <td className="px-3 py-2">{r.review ? <span className={cn('whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px]', DECISION[r.review].className)}>{DECISION[r.review].label}</span> : <span className="text-xs text-faint">To review</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {rows.length === 0 && <p className="border-t border-line px-3 py-4 text-sm text-dim">Nothing here with these filters.</p>}
              </div>

              {picked && (
                <aside aria-label="Difference detail" className="hud self-start px-5 py-4 xl:sticky xl:top-4">
                  <div className="flex items-center gap-2"><Method m={picked.op.method} /><span className="break-all font-mono text-xs text-ink">{picked.op.pathTemplate}</span></div>
                  {picked.op.summary && <p className="mt-1 text-xs text-faint">{picked.op.summary}</p>}
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <span className={cn('rounded px-1.5 py-0.5 text-[11px] font-medium', KIND[picked.kind].className)}>{KIND[picked.kind].label}</span>
                    <span className="font-mono text-xs text-ink">{picked.field}</span>
                    <span className="text-xs text-dim">{picked.kind === 'status' ? '' : picked.problem}</span>
                  </div>
                  <div className="mt-4 grid gap-3">
                    <section className="rounded-lg border border-line bg-raised p-3">
                      <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint"><FileCheck2 className="h-3.5 w-3.5" aria-hidden />Expected · API document{picked.kind === 'status' ? '' : `, answer ${picked.exampleStatus}`}</div>
                      <p className="mt-1.5 break-words font-mono text-xs text-ink">{picked.expected}</p>
                    </section>
                    <section className="rounded-lg border border-warn/30 bg-warn/5 p-3">
                      <div className="flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">
                        <span>Observed · captured answer <StatusCode s={picked.exampleStatus} /></span>
                        <span className="normal-case tracking-normal">{picked.count} of {picked.op.checked} answers</span>
                      </div>
                      <p className="mt-1.5 break-words font-mono text-xs text-ink">{picked.observed}</p>
                      <Link to={`/p/${programId}/traffic?open=${picked.exampleId}`} className="mt-2 inline-flex items-center gap-1 text-xs text-accent hover:underline">Open the captured answer <ArrowUpRight className="h-3 w-3" aria-hidden /></Link>
                    </section>
                  </div>
                  <div className="mt-4">
                    <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">Your decision</div>
                    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Decision on this difference">
                      {(Object.keys(DECISION) as ContractDecision[]).map((k) => (
                        <button key={k} type="button" title={DECISION[k].hint} aria-pressed={picked.review === k} disabled={decide.isPending} onClick={() => decide.mutate({ r: picked, state: picked.review === k ? null : k })} className={cn('rounded-lg border px-3 py-1.5 text-xs font-medium transition', picked.review === k ? DECISION[k].className : 'border-line text-dim hover:border-line-hot hover:text-ink')}>
                          {DECISION[k].label}
                        </button>
                      ))}
                    </div>
                    <p className="mt-2 text-[11px] text-faint">{picked.review ? DECISION[picked.review].hint : 'A difference is an observation; a field the document does not allow can be a data leak or just an outdated document.'}</p>
                  </div>
                </aside>
              )}
            </div>
          )}

          {(never.length > 0 || clean.length > 0) && (
            <details className="mt-4 rounded-xl border border-line bg-panel px-4 py-3 text-sm">
              <summary className="cursor-pointer text-dim">{clean.length} operation{clean.length === 1 ? '' : 's'} matching the document · {never.length} never called</summary>
              <div className="mt-3 grid gap-4 md:grid-cols-2">
                <ul className="space-y-1" aria-label="Matching the document">
                  {clean.map((o) => <li key={o.id} className="flex items-center gap-2 text-xs"><Method m={o.method} /><span className="truncate font-mono">{o.pathTemplate}</span><span className="ml-auto text-good">{o.passed}/{o.checked} match</span></li>)}
                </ul>
                <ul className="space-y-1" aria-label="Never called">
                  {never.map((o) => <li key={o.id} className="flex items-center gap-2 text-xs"><Method m={o.method} /><span className="truncate font-mono">{o.pathTemplate}</span><span className="ml-auto text-faint">never called</span></li>)}
                </ul>
              </div>
            </details>
          )}
        </>
      ) : null}
    </div>
  );
}

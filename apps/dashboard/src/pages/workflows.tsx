import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { HostTag } from '../components/host-tag';
import { cn, Empty, ErrorNote, Method, PageHeader, Skeleton } from '../components/ui';
import { type AuthMatrix, defectsApi, insightApi, testCasesApi } from '../lib/api';
import { accessRows } from '../lib/workflows';

/*
 * Ready workflows: a few common jobs as a short flow over what is stored.
 * Each lists the items it concerns, from recorded facts, and links to where a
 * person does the next step. No node runs, sends or edits anything.
 */
type Id = 'access' | 'deploy' | 'retest';
const TEMPLATES: Record<Id, { title: string; question: string; nodes: string[] }> = {
  access: { title: 'Access check across roles', question: 'Which operations has one role used and another never tried?', nodes: ['Recorded traffic', 'Group by operation', 'Compare test users', 'Your test card', 'Verdict'] },
  deploy: { title: 'What changed since you tested', question: 'Which answers are new since your verdict?', nodes: ['Your verdicts', 'Traffic imported after', 'New answers', 'Test again', 'Verdict'] },
  retest: { title: 'Retest a fixed bug', question: 'Which fixes still wait for someone to check them?', nodes: ['Findings marked fixed', 'Send again from your proxy', 'Read it back', 'Compare with proof', 'Verify or reopen'] },
};
const IDS = Object.keys(TEMPLATES) as Id[];

function Nodes({ names }: { names: string[] }) {
  return (
    <ol aria-label="Flow" className="mb-4 flex flex-col rounded-xl border border-line bg-[radial-gradient(circle,var(--color-line-hot)_1px,transparent_1px)] bg-[length:20px_20px] p-4 md:flex-row md:items-stretch md:overflow-x-auto md:py-6">
      {names.map((n, i) => (
        <li key={n} className="flex flex-col items-center md:min-w-[9.5rem] md:flex-1 md:flex-row">
          <span className="w-full flex-1 rounded-lg border border-line-hot bg-panel px-3 py-2 text-sm text-ink"><span className="block font-mono text-[10px] text-faint">{i + 1}</span>{n}</span>
          {i < names.length - 1 && <span aria-hidden className="h-3 w-0.5 shrink-0 bg-line-hot md:h-0.5 md:w-5" />}
        </li>
      ))}
    </ol>
  );
}

function Row({ method, path, host, many, note, to, action }: { method?: string; path: string; host?: string; many: boolean; note: ReactNode; to: string; action: string }) {
  return (
    <li className="hud flex flex-wrap items-center gap-3 px-4 py-2.5">
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2 text-sm">{method && <Method m={method} />}<span className="break-all font-mono text-xs text-ink">{path}</span>{many && host && <HostTag host={host} />}</span>
        <span className="mt-0.5 block text-xs text-dim">{note}</span>
      </span>
      <Link to={to} className="rounded-lg border border-line px-2.5 py-1 text-xs text-ink hover:border-accent">{action}</Link>
    </li>
  );
}

const hostsOf = (m: AuthMatrix | undefined) => new Set(m?.rows.map((r) => r.endpoint.host)).size;

export function WorkflowsPage() {
  const { programId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const asked = params.get('w') as Id | null;
  const id: Id = asked && IDS.includes(asked) ? asked : 'access';
  const [all, setAll] = useState(false);
  const matrix = useQuery({ queryKey: ['program', programId, 'auth-matrix'], queryFn: () => insightApi.matrix(programId) });
  const cases = useQuery({ queryKey: ['program', programId, 'test-cases'], queryFn: () => testCasesApi.list(programId) });
  const queue = useQuery({ queryKey: ['program', programId, 'retest-queue'], queryFn: () => defectsApi.queue(programId) });
  const many = hostsOf(matrix.data) > 1;
  const access = matrix.data ? accessRows(matrix.data) : undefined;
  const changed = cases.data?.filter((c) => c.endpoint && c.changed);
  const fixed = queue.data?.rows.filter((r) => r.state === 'fixed');
  const counts: Record<Id, number | undefined> = { access: access?.length, deploy: changed?.length, retest: fixed?.length };
  const t = TEMPLATES[id];
  const items = id === 'access'
    ? access?.map((r) => <Row key={r.endpoint.id} method={r.endpoint.method} path={r.endpoint.pathTemplate} host={r.endpoint.host} many={many} note={<>Used by {r.used.join(', ')}. Never recorded for {r.never.join(', ')}.</>} to={`/p/${programId}/analyze/${r.endpoint.id}`} action="Analyse" />)
    : id === 'deploy'
      ? changed?.map((c) => <Row key={c.id} method={c.endpoint!.method} path={c.endpoint!.pathTemplate} host={c.endpoint!.host} many={many} note={<>{c.ref} {c.title}: now also answering {c.changed!.newStatuses.join(', ')}.</>} to={`/p/${programId}/card/${c.id}`} action="Open card" />)
      : fixed?.map((r) => <Row key={r.id} path={r.endpoint.label} many={false} note={<>{r.title}{r.fixedIn ? ` · fixed in ${r.fixedIn}` : ''}</>} to={`/p/${programId}/retest`} action="Retest" />);
  const empty: Record<Id, string> = { access: 'No operation was used by one named user and not another. Name your test users on Access Matrix.', deploy: 'Nothing new has answered differently since your verdicts.', retest: 'No finding is marked fixed and waiting.' };
  return (
    <div>
      <PageHeader title="Workflows" help="cards" subtitle="Common jobs as a short flow over what is stored. You do each step; nothing runs by itself." />
      <div className="mb-4 grid gap-3 md:grid-cols-3" role="radiogroup" aria-label="Workflow">
        {IDS.map((k) => (
          <button key={k} type="button" role="radio" aria-checked={k === id} onClick={() => { setAll(false); setParams({ w: k }, { replace: true }); }} className={cn('hud px-4 py-3 text-left', k === id && '!border-accent')}>
            <span className="flex items-center justify-between gap-2 text-sm font-semibold text-ink">{TEMPLATES[k].title}<span className="font-mono text-xs text-accent">{counts[k] ?? ''}</span></span>
            <span className="mt-1 block text-xs text-dim">{TEMPLATES[k].question}</span>
          </button>
        ))}
      </div>
      <Nodes names={t.nodes} />
      <ErrorNote error={matrix.error ?? cases.error ?? queue.error} />
      {!items ? <Skeleton /> : !items.length ? <Empty title="Nothing here">{empty[id]}</Empty> : (
        <>
          <ul aria-label={t.title} className="space-y-2">{all ? items : items.slice(0, 15)}</ul>
          {items.length > 15 && <button type="button" className="mt-2 text-xs text-accent hover:underline" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${items.length}`}</button>}
        </>
      )}
    </div>
  );
}

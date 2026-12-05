import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { HostTag } from '../components/host-tag';
import { Button, cn, Empty, ErrorNote, Method, PageHeader, Segmented, Skeleton } from '../components/ui';
import { api, type TestCase, testCasesApi } from '../lib/api';

/** Your questions on operations, by where they stand. The Test stage opens here. */

type State = 'open' | 'finding' | 'expected' | 'more';
type Filter = State | 'all' | 'changed';
const STATE: Record<State, { label: string; dot: string }> = {
  open: { label: 'Open', dot: 'bg-warn' },
  finding: { label: 'Finding', dot: 'bg-bad' },
  expected: { label: 'As expected', dot: 'bg-good' },
  more: { label: 'Needs evidence', dot: 'bg-violet' },
};
const stateOf = (c: TestCase): State => (c.defect || c.result === 'failed' ? 'finding' : c.result === 'passed' ? 'expected' : c.result === 'blocked' ? 'more' : 'open');

export function TestCardsPage() {
  const { programId = '' } = useParams();
  const navigate = useNavigate();
  const [filter, setFilter] = useState<Filter>('all');
  const [host, setHost] = useState('');
  const [endpoint, setEndpoint] = useState('');
  const cases = useQuery({ queryKey: ['program', programId, 'test-cases'], queryFn: () => testCasesApi.list(programId) });
  const eps = useQuery({ queryKey: ['program', programId, 'endpoints'], queryFn: () => api.endpoints(programId) });
  const hosts = [...new Set((eps.data ?? []).map((e) => e.host))].sort();
  const cards = (cases.data ?? []).filter((c) => c.endpoint && (!host || c.endpoint.host === host));
  const shown = cards.filter((c) => filter === 'all' || (filter === 'changed' ? c.changed : stateOf(c) === filter));
  return (
    <div>
      <PageHeader title="Test cards" help="cards" subtitle="One question per card: write what you expect, test from your proxy, compare what came back, decide." />
      <div className="hud mb-4 flex flex-wrap items-end gap-3 px-4 py-3">
        <label className="min-w-0 flex-1 text-sm text-dim">Operation to test
          <select className="mt-1 block w-full rounded-lg border border-line bg-raised px-2.5 py-1.5 font-mono text-xs text-ink" value={endpoint} onChange={(e) => setEndpoint(e.target.value)}>
            <option value="">Choose an operation…</option>
            {eps.data?.map((e) => <option key={e.id} value={e.id}>{e.method} {e.host}{e.pathTemplate}</option>)}
          </select>
        </label>
        <Button tone="primary" disabled={!endpoint} onClick={() => navigate(`/p/${programId}/card/new?endpoint=${endpoint}`)}>New test card</Button>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {/* Five states do not fit a phone: the row scrolls inside itself, never the page. */}
        <div className="max-w-full overflow-x-auto"><Segmented label="Show" hideLabel value={filter} onChange={setFilter} options={[{ value: 'all', label: `All ${cards.length}` }, ...(Object.keys(STATE) as State[]).map((s) => ({ value: s as Filter, label: `${STATE[s].label} ${cards.filter((c) => stateOf(c) === s).length}` })), { value: 'changed', label: `Changed since tested ${cards.filter((c) => c.changed).length}` }]} /></div>
        {hosts.length > 1 && (
          <select aria-label="App (host)" className="rounded-lg border border-line bg-raised px-2 py-1.5 text-xs text-ink" value={host} onChange={(e) => setHost(e.target.value)}>
            <option value="">All apps ({hosts.length} hosts)</option>
            {hosts.map((h) => <option key={h}>{h}</option>)}
          </select>
        )}
      </div>
      <ErrorNote error={cases.error} />
      {cases.isPending ? <Skeleton /> : !shown.length ? (
        <Empty title={cards.length ? 'No card in this state' : 'No test cards yet'}>{cards.length ? undefined : 'Choose an operation above, or use "Test this" on the map.'}</Empty>
      ) : (
        <ul className="space-y-2" aria-label="Test cards">
          {shown.map((c) => (
            <li key={c.id}>
              <Link to={`/p/${programId}/card/${c.id}`} className="hud flex flex-wrap items-center gap-3 px-4 py-3 hover:border-line-hot">
                <span className={cn('h-2 w-2 shrink-0 rounded-full', STATE[stateOf(c)].dot)} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-ink">{c.title}</span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-dim"><Method m={c.endpoint!.method} /><span className="truncate font-mono">{c.endpoint!.pathTemplate}</span>{hosts.length > 1 && <HostTag host={c.endpoint!.host} />}</span>
                </span>
                {c.changed && <span className="rounded border border-warn/60 px-1.5 text-[11px] text-warn">Changed since tested: now {c.changed.newStatuses.join(', ')}</span>}
                <span className="text-xs text-dim">{STATE[stateOf(c)].label}</span>
                <span className="font-mono text-xs text-faint">{c.ref}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

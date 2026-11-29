import { useQuery } from '@tanstack/react-query';
import { ArrowLeftRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { Button, cn, Empty, ErrorNote, Method, PageHeader, Skeleton, StatusCode } from '../components/ui';
import { RedactedText } from '../components/redacted-text';
import { type Run, type RunFlag, type RunRow, runsApi } from '../lib/api';
import { fmtTime } from '../lib/format';

/*
 * Run results: a list of values you sent through your proxy (Caido Automate,
 * Burp Intruder, ZAP Fuzzer), imported back. One row per request with the
 * value that changed, its status, size and time, and marks where limiting
 * began and which answers stand out. Read only: sending stays in the proxy.
 */

const FLAG: Record<RunFlag, { label: string; className: string }> = {
  'first-limit': { label: 'limiting starts', className: 'border-warn/60 bg-warn/15 text-warn' },
  'rate-limited': { label: 'limited', className: 'border-line text-faint' },
  'allowed-where-refused': { label: 'allowed where others refused', className: 'border-bad/60 bg-bad/10 text-bad' },
  'different-status': { label: 'other status', className: 'border-violet/50 bg-violet/10 text-violet' },
  'different-size': { label: 'other size', className: 'border-accent/50 bg-accent/10 text-accent' },
};
type SortKey = 'n' | 'status' | 'length' | 'ms';
const barColor = (r: RunRow) => (r.flags.includes('allowed-where-refused') ? 'var(--color-bad)' : r.status === 429 || r.flags.includes('rate-limited') || r.flags.includes('first-limit') ? 'var(--color-warn)' : r.status < 300 ? 'var(--color-good)' : r.status < 500 ? 'var(--color-dim)' : 'var(--color-violet)');

function RunView({ run, programId }: { run: Run; programId: string }) {
  const navigate = useNavigate();
  const [flagged, setFlagged] = useState(false);
  const [sort, setSort] = useState<{ k: SortKey; desc: boolean }>({ k: 'n', desc: false });
  const [pick, setPick] = useState<string[]>([]);
  const rows = useMemo(() => {
    const list = run.rows.filter((r) => !flagged || r.flags.length);
    return [...list].sort((a, b) => (a[sort.k] - b[sort.k]) * (sort.desc ? -1 : 1));
  }, [run.rows, flagged, sort]);
  const th = (k: SortKey, label: string, right = false) => (
    <th className={cn('px-3 py-2 font-medium', right && 'text-right')} aria-sort={sort.k === k ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
      <button type="button" onClick={() => setSort({ k, desc: sort.k === k ? !sort.desc : k !== 'n' })} className="uppercase tracking-[0.1em] hover:text-ink">{label}{sort.k === k ? (sort.desc ? ' ↓' : ' ↑') : ''}</button>
    </th>
  );
  return (
    <section aria-label="Run" className="min-w-0 space-y-3">
      <div className="hud px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <Method m={run.endpoint.method} />
          <Link to={`/p/${programId}/endpoints/${run.endpointId}`} className="font-mono text-sm text-ink hover:text-accent">{run.endpoint.pathTemplate}</Link>
          <span className="text-xs text-faint">{run.endpoint.host} · {fmtTime(run.start)} · {run.count} requests · changes: {run.varies.join(', ')}</span>
        </div>
        <ul className="mt-2 space-y-0.5 text-sm text-ink">{run.summary.map((s, i) => <li key={i}>{s}</li>)}</ul>
        <div className="mt-3 flex h-8 items-end gap-px overflow-hidden rounded bg-raised p-1" role="img" aria-label="One bar per request, in the order sent: green answered, grey refused, amber limited, red allowed where others were refused">
          {run.rows.map((r) => <span key={r.id} title={`#${r.n} ${r.status} · ${r.value}`} className="min-w-[2px] flex-1 rounded-sm" style={{ background: barColor(r), height: r.flags.length ? '100%' : '60%' }} />)}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" aria-pressed={flagged} onClick={() => setFlagged(!flagged)} className={cn('rounded-full border px-3 py-1 text-xs', flagged ? 'border-accent bg-accent/10 text-ink' : 'border-line text-dim hover:text-ink')}>
          Only marked rows ({run.rows.filter((r) => r.flags.length).length})
        </button>
        <span className="text-xs text-faint">Tick two rows to compare them side by side, for example a refused answer and the one that got through.</span>
        <Button className="ml-auto" disabled={pick.length !== 2} onClick={() => navigate(`/p/${programId}/compare?a=${pick[0]}&b=${pick[1]}`)}><ArrowLeftRight className="h-4 w-4" aria-hidden /> Compare the two</Button>
      </div>
      <div className="max-h-[36rem] overflow-auto rounded-xl border border-line">
        <table className="w-full text-xs" aria-label="Run results">
          <thead className="sticky top-0 z-10 bg-panel text-left text-[10px] text-faint">
            <tr><th className="w-8 px-3 py-2" />{th('n', '#')}<th className="px-3 py-2 font-medium uppercase tracking-[0.1em]">Value sent</th>{th('status', 'Status')}{th('length', 'Size', true)}{th('ms', 'Time', true)}<th className="px-3 py-2 font-medium uppercase tracking-[0.1em]">Marks</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={cn('border-t border-line', r.flags.includes('allowed-where-refused') && 'bg-bad/5', r.flags.includes('first-limit') && 'bg-warn/5')}>
                <td className="px-3 py-1"><input type="checkbox" aria-label={`Pick request ${r.n}`} checked={pick.includes(r.id)} onChange={() => setPick((p) => (p.includes(r.id) ? p.filter((v) => v !== r.id) : [...p.slice(-1), r.id]))} /></td>
                <td className="px-3 py-1 font-mono text-dim">{r.n}</td>
                <td className="max-w-[26rem] px-3 py-1"><Link to={`/p/${programId}/traffic?open=${r.id}`} className="block truncate font-mono text-ink hover:text-accent" title={r.value}><RedactedText text={r.value} /></Link></td>
                <td className="px-3 py-1"><StatusCode s={r.status} /></td>
                <td className="px-3 py-1 text-right font-mono text-dim">{r.length}</td>
                <td className="px-3 py-1 text-right font-mono text-dim">{r.ms} ms</td>
                <td className="px-3 py-1"><span className="flex flex-wrap gap-1">{r.flags.map((f) => <span key={f} className={cn('rounded border px-1.5 py-0.5 text-[10px]', FLAG[f].className)}>{FLAG[f].label}</span>)}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {run.truncated && <p className="text-xs text-faint">The first {run.rows.length} requests are shown.</p>}
    </section>
  );
}

export function RunsPage() {
  const { programId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const q = useQuery({ queryKey: ['program', programId, 'runs'], queryFn: () => runsApi.list(programId) });
  const runs = q.data ?? [];
  const current = runs.find((r) => r.key === params.get('run')) ?? runs[0];
  return (
    <div>
      <PageHeader
        title="Run results"
        subtitle="Lists of values you sent through your proxy, imported back: which value changed, what each request got, where rate limiting or lockout began, and what stands out. Sending stays in your proxy."
      />
      <p className="mb-4 rounded-lg border border-line bg-raised px-3 py-2 text-xs text-dim">
        To bring a run in: in Burp Intruder's results, select the rows and use Save selected items, then import the XML on the Import page. From Caido or ZAP, import the requests the same way as other traffic. A run is five or more requests to one endpoint, close together, where only one or a few values change.
      </p>
      {q.error && <ErrorNote error={q.error} />}
      {q.isLoading && <Skeleton className="h-60" />}
      {q.data && runs.length === 0 && <Empty title="No runs yet">Import the results of a run from your proxy and they appear here.</Empty>}
      {current && (
        <div className="grid items-start gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
          <nav aria-label="Runs" className="hud max-h-[40rem] overflow-y-auto px-2 py-2">
            <ul className="space-y-0.5">
              {runs.map((r) => (
                <li key={r.key}>
                  <button type="button" aria-pressed={r.key === current.key} onClick={() => setParams({ run: r.key })} className={cn('w-full rounded-md px-2 py-1.5 text-left', r.key === current.key ? 'bg-accent/10 ring-1 ring-accent/40' : 'hover:bg-raised')}>
                    <span className="flex items-center gap-1.5"><Method m={r.endpoint.method} /><span className="truncate font-mono text-xs text-ink">{r.endpoint.pathTemplate}</span></span>
                    <span className="mt-0.5 block text-[11px] text-faint">{fmtTime(r.start)} · {r.count} requests · {r.varies.join(', ')}</span>
                    <span className="mt-0.5 block truncate text-[11px] text-dim">{r.summary[0]}</span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>
          <RunView key={current.key} run={current} programId={programId} />
        </div>
      )}
    </div>
  );
}

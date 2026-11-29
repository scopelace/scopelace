import { useQuery } from '@tanstack/react-query';
import { KeyRound } from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router';
import { RedactedText } from '../components/redacted-text';
import { cn, Empty, Method, PageHeader, StatusCode } from '../components/ui';
import { findingsApi, insightApi } from '../lib/api';

/*
 * One test user's journey through the app, in order: what they did, where a
 * credential was handed out, where state changed. The quickest way to see the
 * app's business flow (sign up → create → pay → share) and where to look.
 */

const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** embedded: shown inside another page (no page header of its own). */
export function TimelinePage({ embedded = false }: { embedded?: boolean } = {}) {
  const { programId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const ids = useQuery({ queryKey: ['program', programId, 'identities'], queryFn: () => insightApi.identities(programId) });
  const who = params.get('user') ?? ids.data?.[0]?.label ?? 'anonymous';
  const rows = useQuery({ queryKey: ['program', programId, 'timeline', who], queryFn: () => findingsApi.timeline(programId, who), enabled: Boolean(ids.data) });
  const sessions = new Map<number, NonNullable<typeof rows.data>>();
  for (const r of rows.data ?? []) sessions.set(r.session, [...(sessions.get(r.session) ?? []), r]);
  const users = [...(ids.data ?? []).map((i) => ({ label: i.label, color: i.color })), { label: 'anonymous', color: 'var(--color-faint)' }];

  return (
    <div>
      {!embedded && <PageHeader title="Session timeline" help="timeline" subtitle="What one test user did, in order. Writes (POST, PUT, PATCH, DELETE) stand out; a key marks where a response handed out a credential. A pause of ten minutes starts a new session." />}
      <div className="mb-4 flex flex-wrap gap-1.5" role="group" aria-label="Test user">
        {users.map((u) => (
          <button key={u.label} type="button" aria-pressed={who === u.label} onClick={() => setParams({ user: u.label })} className={cn('flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs', who === u.label ? 'border-accent/60 bg-accent/10 text-ink' : 'border-line text-dim hover:border-line-hot hover:text-ink')}>
            <span className="h-2 w-2 rounded-full" style={{ background: u.color }} aria-hidden /> {u.label === 'anonymous' ? 'no named credential' : u.label}
          </button>
        ))}
      </div>
      {ids.data && ids.data.length === 0 && <p className="mb-3 text-sm text-dim">Name your test users on the <Link className="text-accent" to={`/p/${programId}/access`}>Access Matrix</Link> to see each one's journey.</p>}
      {rows.data?.length === 0 && <Empty title="Nothing captured for this user">Browse the app as them, through Caido or the browser extension.</Empty>}
      <div className="space-y-6">
        {[...sessions.entries()].map(([n, list]) => (
          <section key={n} aria-label={`Session ${n + 1}`}>
            <h2 className="mb-2 text-xs text-dim">Session {n + 1} · {new Date(list[0]!.at).toLocaleString()} · {list.length} requests · {list.filter((r) => WRITES.has(r.method)).length} writes</h2>
            <ol className="relative space-y-1 border-l border-line pl-4">
              {list.map((r) => (
                <li key={r.id} className={cn('relative flex flex-wrap items-center gap-2 text-sm', !WRITES.has(r.method) && 'opacity-80')}>
                  <span className={cn('absolute -left-[1.3rem] h-2 w-2 rounded-full', WRITES.has(r.method) ? 'bg-accent' : 'bg-line-hot')} aria-hidden />
                  <span className="w-16 shrink-0 font-mono text-[11px] text-faint">{new Date(r.at).toLocaleTimeString()}</span>
                  <Method m={r.method} />
                  <Link to={`/p/${programId}/endpoints/${r.endpointId}?tab=requests`} className={cn('min-w-0 flex-1 truncate font-mono text-xs hover:text-accent', WRITES.has(r.method) && 'font-semibold')}><RedactedText text={r.path} /></Link>
                  <StatusCode s={r.status} />
                  {r.issued.length > 0 && <span className="flex items-center gap-1 text-[11px] text-violet" title={`Issued ${r.issued.join(', ')}`}><KeyRound className="h-3 w-3" aria-hidden /> issued {r.issued[0]!.split(':')[0]}</span>}
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
    </div>
  );
}

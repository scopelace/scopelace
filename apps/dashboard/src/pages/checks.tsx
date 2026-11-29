import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, EyeOff } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { Button, cn, Empty, ErrorNote, Method, PageHeader, Skeleton } from '../components/ui';
import { RedactedText } from '../components/redacted-text';
import { api, type Check, type CheckMute, type CheckRole, checksApi, type MuteReason } from '../lib/api';
import { fmtTime } from '../lib/format';

/*
 * Checks: what your captured traffic says is worth a look, for security
 * research or for QA. Each one quotes what was seen and links the requests,
 * says what is not known, and what the next check shows either way. They are
 * built from stored traffic by fixed rules, not by a model, and send nothing.
 */

const KIND: Record<string, string> = {
  'one-user': 'Access between users', 'sensitive-field': 'Sensitive data', 'missing-headers': 'Security headers', 'cookie-flags': 'Cookie flags', 'verbose-error': 'Revealing errors', 'login-changed': 'Login changed',
  'field-change': 'Response changed', 'error-spike': 'Server errors', slow: 'Slow', inconsistent: 'Different results', 'double-submit': 'Sent twice', burst: 'Many calls at once', untested: 'Not tested',
};
const TRIGGER: Record<string, string> = { 'new-endpoint': 'new endpoint', 'new-field': 'new field', 'one-user': 'one user only', 'new-error': 'new error', 'error-jump': 'more errors', 'login-changed': 'login changed' };
const STRENGTH = { strong: ['Strong evidence', 'border-good/50 bg-good/10 text-good'], some: ['Some evidence', 'border-warn/50 bg-warn/10 text-warn'], limited: ['Limited evidence', 'border-line text-dim'] } as const;

const REASON: Record<MuteReason, string> = { 'not-useful': 'Not useful', expected: 'Expected behaviour', known: 'Already known', 'false-alarm': 'False alarm' };

function HideForm({ c, programId, onDone }: { c: Check; programId: string; onDone: () => void }) {
  const qc = useQueryClient();
  const hosts = [...new Set(c.endpoints.map((e) => e.host))];
  const [scope, setScope] = useState<'check' | 'host' | 'everywhere'>('check');
  const [reason, setReason] = useState<MuteReason>('not-useful');
  const [note, setNote] = useState('');
  const save = useMutation({
    mutationFn: () => checksApi.mute(programId, { kind: c.kind, scope, checkKey: c.key, host: hosts[0], reason, note: note.trim() || undefined }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['program', programId, 'checks'] }); onDone(); },
  });
  const kind = KIND[c.kind] ?? c.kind;
  return (
    <form aria-label="Hide this check" className="mt-3 rounded-lg border border-line bg-raised p-3 text-xs" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <fieldset className="flex flex-wrap gap-x-4 gap-y-1">
        <legend className="mb-1 font-medium text-ink">Hide</legend>
        <label className="flex items-center gap-1.5"><input type="radio" name={`scope-${c.key}`} checked={scope === 'check'} onChange={() => setScope('check')} />this check</label>
        {hosts.length === 1 && <label className="flex items-center gap-1.5"><input type="radio" name={`scope-${c.key}`} checked={scope === 'host'} onChange={() => setScope('host')} />every “{kind}” check on {hosts[0]}</label>}
        <label className="flex items-center gap-1.5"><input type="radio" name={`scope-${c.key}`} checked={scope === 'everywhere'} onChange={() => setScope('everywhere')} />every “{kind}” check</label>
      </fieldset>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <select aria-label="Why" value={reason} onChange={(e) => setReason(e.target.value as MuteReason)} className="rounded-md border border-line bg-panel px-1.5 py-1 text-ink">
          {(Object.keys(REASON) as MuteReason[]).map((r) => <option key={r} value={r}>{REASON[r]}</option>)}
        </select>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" aria-label="Note" maxLength={500} className="min-w-40 flex-1 rounded-md border border-line bg-panel px-2 py-1 text-ink" />
        <Button type="submit" disabled={save.isPending}>Hide</Button>
        <button type="button" onClick={onDone} className="text-dim hover:text-ink">Cancel</button>
      </div>
      <p className="mt-1.5 text-faint">Hidden checks stay under “Hidden” at the bottom and no longer ask the local model to look again.</p>
      <ErrorNote error={save.error} />
    </form>
  );
}

function CheckCard({ c, programId }: { c: Check; programId: string }) {
  const [all, setAll] = useState(false);
  const [hiding, setHiding] = useState(false);
  const eps = all ? c.endpoints : c.endpoints.slice(0, 6);
  return (
    <article aria-label={c.title} className={cn('rounded-xl border border-l-[3px] bg-panel p-4', c.isNew ? 'border-line border-l-accent' : 'border-line border-l-line-hot')}>
      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <span className="rounded border border-line px-1.5 py-0.5 text-dim">{KIND[c.kind] ?? c.kind}</span>
        {c.isNew && <span className="rounded border border-accent/50 bg-accent/10 px-1.5 py-0.5 font-medium text-accent">New since the last import{TRIGGER[c.trigger] ? ` · ${TRIGGER[c.trigger]}` : ''}</span>}
        <span className={cn('rounded border px-1.5 py-0.5 font-medium', STRENGTH[c.strength][1])}>{STRENGTH[c.strength][0]}</span>
        {!hiding && <button type="button" onClick={() => setHiding(true)} className="ml-auto inline-flex items-center gap-1 text-dim hover:text-ink" aria-label={`Hide: ${c.title}`}><EyeOff className="h-3.5 w-3.5" aria-hidden /> Hide</button>}
      </div>
      <h3 className="mt-2 font-semibold text-ink"><RedactedText text={c.title} /></h3>
      <p className="mt-1 text-sm text-dim">{c.why}</p>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <section className="rounded-lg border border-line bg-raised p-3">
          <h4 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">What was seen</h4>
          <ul className="mt-1.5 space-y-1 text-xs">{c.seen.map((s, i) => <li key={i} className="break-words font-mono text-ink"><RedactedText text={s} /></li>)}</ul>
          {c.exampleIds.length > 0 && (
            <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-dim">
              Requests:
              {c.exampleIds.map((id, i) => <Link key={id} to={`/p/${programId}/traffic?open=${id}`} className="text-accent hover:underline">request {i + 1}</Link>)}
              {c.exampleIds.length === 2 && ['field-change', 'login-changed'].includes(c.kind) && <Link to={`/p/${programId}/compare?a=${c.exampleIds[0]}&b=${c.exampleIds[1]}`} className="text-accent hover:underline">compare before and after</Link>}
            </p>
          )}
        </section>
        <section className="rounded-lg border border-line bg-raised p-3">
          <h4 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">Not known yet</h4>
          <p className="mt-1.5 text-xs text-dim">{c.unknown}</p>
          <h4 className="mt-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">Next check</h4>
          <p className="mt-1.5 text-xs text-ink">{c.next}</p>
        </section>
      </div>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <p className="rounded-lg border border-good/30 bg-good/5 p-2.5 text-xs"><span className="font-semibold text-good">If all is well: </span><span className="text-dim">{c.ifSafe}</span></p>
        <p className="rounded-lg border border-warn/30 bg-warn/5 p-2.5 text-xs"><span className="font-semibold text-warn">If not: </span><span className="text-dim">{c.ifNot}</span></p>
      </div>
      <ul className="mt-3 flex flex-wrap items-center gap-1.5" aria-label="Endpoints">
        {eps.map((e) => (
          <li key={e.id}>
            <Link to={`/p/${programId}/endpoints/${e.id}`} className="inline-flex items-center gap-1 rounded-md border border-line bg-raised px-1.5 py-0.5 hover:border-accent">
              <Method m={e.method} /><span className="font-mono text-[11px] text-dim">{e.pathTemplate}</span>
            </Link>
          </li>
        ))}
        {c.endpoints.length > 6 && <li><button type="button" onClick={() => setAll(!all)} className="text-[11px] text-accent hover:underline">{all ? 'Fewer' : `+${c.endpoints.length - 6} more`}</button></li>}
        {c.kind === 'untested' && <li><Link to={`/p/${programId}/test-next`} className="text-[11px] text-accent hover:underline">Open Test next →</Link></li>}
      </ul>
      {hiding && <HideForm c={c} programId={programId} onDone={() => setHiding(false)} />}
    </article>
  );
}

function muteText(m: CheckMute) {
  const kind = KIND[m.kind] ?? m.kind;
  return m.checkKey ? 'this check' : m.host ? `every “${kind}” check on ${m.host}` : `every “${kind}” check`;
}

function Hidden({ rows, mutes, programId }: { rows: { check: Check; muteId: string }[]; mutes: CheckMute[]; programId: string }) {
  const qc = useQueryClient();
  const show = useMutation({ mutationFn: (id: string) => checksApi.unmute(programId, id), onSuccess: () => qc.invalidateQueries({ queryKey: ['program', programId, 'checks'] }) });
  if (!rows.length) return null;
  return (
    <details className="mt-6 rounded-xl border border-line bg-panel p-3">
      <summary className="cursor-pointer text-sm text-dim">Hidden ({rows.length})</summary>
      <ul className="mt-2 divide-y divide-line text-sm">
        {rows.map(({ check, muteId }) => {
          const m = mutes.find((x) => x.id === muteId);
          return (
            <li key={check.key} className="flex flex-wrap items-center gap-2 py-2">
              <span className="rounded border border-line px-1.5 py-0.5 text-[11px] text-dim">{KIND[check.kind] ?? check.kind}</span>
              <span className="min-w-0 flex-1 truncate text-ink"><RedactedText text={check.title} /></span>
              {m && <span className="text-xs text-faint">{REASON[m.reason] ?? m.reason} · {muteText(m)}{m.note ? ` · ${m.note}` : ''}</span>}
              <button type="button" disabled={show.isPending} onClick={() => show.mutate(muteId)} className="text-xs text-accent hover:underline">Show again</button>
            </li>
          );
        })}
      </ul>
      <ErrorNote error={show.error} />
    </details>
  );
}

export function ChecksPage() {
  const { programId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const programs = useQuery({ queryKey: ['programs'], queryFn: api.programs });
  const focus = programs.data?.find((p) => p.id === programId)?.scope.focus ?? 'security';
  const role: CheckRole = params.get('role') === 'qa' || (!params.get('role') && focus === 'qa') ? 'qa' : 'research';
  const [onlyNew, setOnlyNew] = useState(false);
  const [kind, setKind] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['program', programId, 'checks', role], queryFn: () => checksApi.list(programId, role) });
  const list = (q.data?.checks ?? []).filter((c) => (!onlyNew || c.isNew) && (!kind || c.kind === kind));
  const kinds = [...new Set((q.data?.checks ?? []).map((c) => c.kind))];
  const exportAssertions = async () => {
    const data = await checksApi.assertions(programId);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    a.download = `${programId}-assertions.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const tab = (r: CheckRole, label: string, n?: number) => (
    <button key={r} type="button" role="tab" aria-selected={role === r} onClick={() => { setKind(null); setParams({ role: r }); }} className={cn('-mb-px border-b-2 px-3 py-2 text-sm', role === r ? 'border-accent text-ink' : 'border-transparent text-dim hover:text-ink')}>
      {label} {n !== undefined && <span className="ml-1 tabular-nums text-faint">{n}</span>}
    </button>
  );

  return (
    <div className="max-w-6xl">
      <PageHeader
        title="Checks"
        subtitle="What your captured traffic says is worth a look. Built from stored traffic by fixed rules: each quotes what was seen, links the requests, and says what the next check shows either way. Nothing is sent."
        action={role === 'qa' ? <Button onClick={() => void exportAssertions()}><Download className="h-4 w-4" aria-hidden /> Draft assertions (.json)</Button> : undefined}
      />
      <div role="tablist" aria-label="Checks for" className="mb-3 flex gap-1 border-b border-line">
        {tab('research', 'Security research', q.data?.counts.research)}
        {tab('qa', 'QA', q.data?.counts.qa)}
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        <button type="button" aria-pressed={onlyNew} onClick={() => setOnlyNew(!onlyNew)} className={cn('rounded-full border px-3 py-1 text-xs', onlyNew ? 'border-accent bg-accent/10 text-ink' : 'border-line text-dim hover:text-ink')}>
          Only new since the last import{q.data ? ` (${q.data.checks.filter((c) => c.isNew).length})` : ''}
        </button>
        {kinds.length > 1 && kinds.map((k) => (
          <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(kind === k ? null : k)} className={cn('rounded-full border px-3 py-1 text-xs', kind === k ? 'border-accent bg-accent/10 text-ink' : 'border-line text-dim hover:text-ink')}>
            {KIND[k] ?? k} <span className="font-mono text-faint">{(q.data?.checks ?? []).filter((c) => c.kind === k).length}</span>
          </button>
        ))}
        <span className="ml-auto text-[11px] text-faint">{q.data?.since ? `"New" means after ${fmtTime(q.data.since)}, when the latest import starts.` : 'One import so far: nothing to compare with yet.'}</span>
      </div>
      {role === 'research' && q.data && q.data.users < 2 && (
        <p className="mb-3 rounded-lg border border-line bg-raised px-3 py-2 text-xs text-dim">Name two or more test users in <Link to={`/p/${programId}/access`} className="text-accent hover:underline">Access Matrix</Link> to see which object routes only one of them has called.</p>
      )}
      {q.error && <ErrorNote error={q.error} />}
      {q.isLoading && <Skeleton className="h-40" />}
      <div className="space-y-3">
        {q.data && list.length === 0 && <Empty title="Nothing to check here">{onlyNew || kind ? 'Clear the filters to see every check.' : 'The traffic so far shows nothing these rules look for.'}</Empty>}
        {list.map((c) => <CheckCard key={c.key} c={c} programId={programId} />)}
      </div>
      {q.data && <Hidden rows={q.data.hidden} mutes={q.data.mutes} programId={programId} />}
    </div>
  );
}

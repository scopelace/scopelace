import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { prettyBody, RedactedText } from '../components/redacted-text';
import { Button, cn, CopyButton, ErrorNote, Method, PageHeader, Panel, Segmented, Skeleton, StatusCode } from '../components/ui';
import { HttpView } from '../components/http-view';
import { api, type CardRequest, findingsApi, type TestCardData, testCasesApi } from '../lib/api';
import { sourceLabel } from '../lib/evidence';
import { fmtTime } from '../lib/format';
import { curlCommand, rawRequest } from '../lib/http-text';
import { RealValuesNote } from '../components/real-values-note';
import { useRealValues } from '../lib/real-values';

/*
 * One test on one operation, start to finish: your question and the status you
 * expect, a recorded request to take to your proxy, what came back, expected
 * next to recorded, and your verdict. It is a test case underneath, so it also
 * shows on Test cases, in test runs and in the report. Nothing is sent from
 * here and nothing about what to change is proposed.
 */

const STATUS_LIST = /^\s*[1-5](\d\d|xx)(\s*(,|\/|or)\s*[1-5](\d\d|xx))*\s*$/i;
const field = 'mt-1 block w-full rounded-lg border border-line bg-raised px-2.5 py-1.5 text-sm text-ink';

function Step({ n, title, who, children }: { n: number; title: string; who: 'you' | 'ScopeLace'; children: ReactNode }) {
  return (
    <section aria-label={title} className="hud px-4 py-4">
      <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-ink">
        <span className="grid h-6 w-6 place-items-center rounded-full border border-accent/60 font-mono text-[11px] text-accent">{n}</span>
        {title}
        <span className="ml-auto text-[11px] font-normal text-faint">{who}</span>
      </h2>
      {children}
    </section>
  );
}

const NODES = [
  { kind: 'You', title: 'Question' },
  { kind: 'Recorded request', title: 'Send from proxy' },
  { kind: 'Read back', title: 'Came back' },
  { kind: 'Compare', title: 'Expected vs recorded' },
  { kind: 'You', title: 'Verdict' },
] as const;

/**
 * The card as a flow: one node per step, left to right. It only shows where the
 * card stands and what you are looking at; no node runs or sends anything.
 */
function Flow({ at, selected, onSelect, notes }: { at: number; selected: number; onSelect: (i: number) => void; notes: string[] }) {
  return (
    <ol aria-label="Flow" className="flex flex-col rounded-xl border border-line bg-[radial-gradient(circle,var(--color-line-hot)_1px,transparent_1px)] bg-[length:20px_20px] px-4 py-4 md:flex-row md:items-stretch md:overflow-x-auto md:py-8">
      {NODES.map((n, i) => (
        <li key={n.title} className="flex flex-col items-center md:min-w-[10rem] md:flex-1 md:flex-row">
          <button
            type="button"
            aria-pressed={i === selected}
            aria-current={i === at ? 'step' : undefined}
            onClick={() => onSelect(i)}
            className={cn('w-full min-w-0 flex-1 rounded-lg border bg-panel px-3 py-2 text-left transition hover:border-line-hot', i === selected ? 'border-accent shadow-[0_0_0_3px_color-mix(in_oklab,var(--color-accent)_18%,transparent)]' : i < at ? 'border-accent/50' : i === at ? 'border-warn' : 'border-line')}
          >
            <span className={cn('block text-[10px]', i < at ? 'text-accent' : i === at ? 'text-warn' : 'text-faint')}>{n.kind}</span>
            <span className="block text-sm font-medium text-ink">{n.title}</span>
            <span className="mt-0.5 block truncate text-[11px] text-dim">{notes[i]}</span>
          </button>
          {i < NODES.length - 1 && <span aria-hidden className={cn('h-3 w-0.5 shrink-0 md:h-0.5 md:w-5', i < at ? 'bg-accent' : 'bg-line-hot')} />}
        </li>
      ))}
    </ol>
  );
}

/** The stored request and response behind a node, side by side. */
function Exchanged({ programId, r }: { programId: string; r: CardRequest }) {
  const x = useQuery({ queryKey: ['program', programId, 'exchange', r.id], queryFn: () => api.exchange(programId, r.id) });
  if (!x.data) return null;
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <Panel title="Request"><HttpView exchange={x.data} part="request" className="max-h-80" /></Panel>
      <Panel title={`Response · ${x.data.status}`}><HttpView exchange={x.data} part="response" className="max-h-80" /></Panel>
    </div>
  );
}

/** The two answers next to each other; lines of the second that the first does not have are marked. */
function Answers({ programId, before, after }: { programId: string; before: CardRequest; after: CardRequest }) {
  const a = useQuery({ queryKey: ['program', programId, 'exchange', before.id], queryFn: () => api.exchange(programId, before.id) });
  const b = useQuery({ queryKey: ['program', programId, 'exchange', after.id], queryFn: () => api.exchange(programId, after.id) });
  if (!a.data || !b.data) return null;
  const body = (x: typeof a.data) => (x!.entry.response.content.text ? prettyBody(x!.entry.response.content.text, x!.entry.response.content.mimeType) : '');
  const seen = new Set(body(a.data).split('\n'));
  const column = (title: string, r: CardRequest, text: string, mark: boolean) => (
    <figure className="min-w-0 rounded-lg border border-line bg-raised">
      <figcaption className="flex items-center gap-2 border-b border-line px-3 py-1.5 text-xs text-dim">{title} · {r.identity ?? 'no named user'} <StatusCode s={r.status} /></figcaption>
      <pre className="max-h-72 overflow-auto p-3 font-mono text-[11px] whitespace-pre-wrap break-all">
        {text ? text.split('\n').slice(0, 200).map((l, i) => <div key={i} className={cn(mark && !seen.has(l) && 'bg-warn/15')}><RedactedText text={l || ' '} /></div>) : <span className="text-faint">No response body was stored.</span>}
      </pre>
    </figure>
  );
  const same = body(a.data) !== '' && body(a.data) === body(b.data);
  return (
    <div className="mt-3">
      <div className="grid gap-3 lg:grid-cols-2">{column('Before', before, body(a.data), false)}{column('Came back', after, body(b.data), true)}</div>
      <p className="mt-1 text-[11px] text-faint">{same ? 'The two stored response bodies are identical.' : 'Marked lines appear only in what came back.'} Long bodies are cut at 200 lines.</p>
    </div>
  );
}

function NewCard({ programId, endpointId }: { programId: string; endpointId: string }) {
  const navigate = useNavigate();
  const eps = useQuery({ queryKey: ['program', programId, 'endpoints'], queryFn: () => api.endpoints(programId) });
  const ep = eps.data?.find((e) => e.id === endpointId);
  const [title, setTitle] = useState('');
  const [status, setStatus] = useState('');
  const [note, setNote] = useState('');
  const badStatus = status.trim() !== '' && !STATUS_LIST.test(status);
  const create = useMutation({
    mutationFn: () => testCasesApi.create(programId, { title: title.trim(), expected: [status.trim() && `Status: ${status.trim()}`, note.trim()].filter(Boolean).join('. ') || null, endpointId, tags: ['card'] }),
    onSuccess: (c) => navigate(`/p/${programId}/card/${c.id}`, { replace: true }),
  });
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="New test card" subtitle="Write down the question before you test, so the answer can be compared with it." />
      {ep && <p className="mb-3 flex items-center gap-2 text-sm"><Method m={ep.method} /><span className="font-mono text-ink">{ep.pathTemplate}</span></p>}
      <Step n={1} title="Question" who="you">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (title.trim() && !badStatus) create.mutate(); }}>
          <label className="block text-sm text-dim">What do you want to know?<input className={field} value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} placeholder="Can a member of another company read this profile?" /></label>
          <label className="block text-sm text-dim">Expected status<input className={field} value={status} onChange={(e) => setStatus(e.target.value)} placeholder="403 or 404" aria-invalid={badStatus} /></label>
          {badStatus && <p className="text-xs text-warn">Status codes such as 200, 403 or 404, or a class such as 2xx.</p>}
          <label className="block text-sm text-dim">Anything else you expect (optional)<input className={field} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} /></label>
          <Button tone="primary" type="submit" disabled={!title.trim() || badStatus || !ep || create.isPending}>Create the card</Button>
          <ErrorNote error={create.error} />
        </form>
      </Step>
    </div>
  );
}

function Lane({ programId, label, r }: { programId: string; label: string; r: CardRequest }) {
  const box = 'rounded-lg border border-line bg-raised px-3 py-2 text-xs';
  return (
    <li className="flex flex-wrap items-center gap-2">
      <span className="w-20 text-[11px] text-faint">{label}</span>
      <span className={box}>{r.identity ?? 'no named user'}</span>
      <ArrowRight className="h-4 w-4 text-faint" aria-hidden />
      <Link to={`/p/${programId}/traffic?endpointId=${r.endpointId}&open=${r.id}`} className={cn(box, 'flex min-w-0 items-center gap-2 hover:border-accent')} title="Open this request"><Method m={r.method} /><span className="break-all font-mono text-ink">{r.path}</span></Link>
      <ArrowRight className="h-4 w-4 text-faint" aria-hidden />
      <span className={cn(box, r.meets === false && 'border-bad/60', r.meets === true && 'border-good/60')}><StatusCode s={r.status} /></span>
      <span className="text-[11px] text-faint">{r.capturedAt ? fmtTime(r.capturedAt) : 'capture time unavailable'} · {sourceLabel(r.source)}</span>
    </li>
  );
}

function Card({ programId, data, refresh, refreshing }: { programId: string; data: TestCardData; refresh: () => void; refreshing: boolean }) {
  const qc = useQueryClient();
  const c = data.case;
  const ep = c.endpoint!;
  const all = useQuery({ queryKey: ['program', programId, 'test-cases'], queryFn: () => testCasesApi.list(programId) });
  const changed = all.data?.find((x) => x.id === c.id)?.changed;
  const [baseId, setBaseId] = useState(data.before[0]?.id ?? '');
  const [pickedId, setPickedId] = useState('');
  const [severity, setSeverity] = useState('medium');
  const base = data.before.find((r) => r.id === baseId) ?? data.before[0];
  const picked = data.returned.find((r) => r.id === pickedId) ?? data.returned[0];
  const decided = c.result !== 'not-run';
  const at = decided ? 5 : picked ? 3 : 1;
  const [view, setView] = useState<'flow' | 'steps'>('flow');
  const [node, setNode] = useState<number | null>(null);
  const selected = node ?? Math.min(at, 4);
  const shows = (i: number) => view === 'steps' || selected === i;
  const full = useQuery({ queryKey: ['program', programId, 'exchange', base?.id], queryFn: () => api.exchange(programId, base!.id), enabled: Boolean(base) });
  const real = useRealValues(programId, full.data);
  const expected = data.expectedStatuses.join(' or ');
  const recorded = picked && `Recorded ${picked.status} for ${picked.method} ${picked.path} as ${picked.identity ?? 'no named user'} (${picked.capturedAt ? `captured ${picked.capturedAt}` : 'capture time unavailable'}, ${sourceLabel(picked.source)}).`;
  const done = () => void qc.invalidateQueries({ queryKey: ['program', programId] });
  const confirm = useMutation({
    mutationFn: async () => {
      await testCasesApi.result(programId, c.id, { result: 'failed', actual: recorded! });
      const logged = await testCasesApi.defect(programId, c.id, severity);
      if (base) await findingsApi.addEvidence(programId, logged.defect!.id, { exchangeId: base.id, role: 'baseline', caption: 'Recorded before the test' });
      await findingsApi.addEvidence(programId, logged.defect!.id, { exchangeId: picked!.id, role: 'proof', caption: 'What came back' });
    },
    onSettled: done,
  });
  const decide = useMutation({ mutationFn: (result: 'passed' | 'blocked' | 'not-run') => testCasesApi.result(programId, c.id, { result, ...(result !== 'not-run' && { note: result === 'passed' ? recorded : `Needs more evidence. ${recorded ?? ''}`.trim() }) }), onSuccess: done });

  return (
    <div className="space-y-3">
      <PageHeader title={c.title} subtitle={`Test card ${c.ref}. You send requests from your proxy; ScopeLace keeps the record.`} />
      <p className="flex flex-wrap items-center gap-2 text-sm"><Method m={ep.method} /><span className="font-mono text-ink">{ep.pathTemplate}</span><span className="text-faint">{ep.host}</span></p>

      {changed && (
        <p role="note" className="rounded-lg border border-warn/60 bg-warn/10 px-3 py-2 text-sm text-ink">
          Changed since you tested it: {changed.requests} new request{changed.requests === 1 ? '' : 's'}, now also answering {changed.newStatuses.join(', ')}.{' '}
          {!c.defect && <button type="button" className="text-accent underline" onClick={() => decide.mutate('not-run')}>Test it again</button>}
        </p>
      )}
      <Segmented label="View" hideLabel value={view} onChange={setView} options={[{ value: 'flow', label: 'Flow' }, { value: 'steps', label: 'All steps' }]} />
      {view === 'flow' && (
        <Flow at={at} selected={selected} onSelect={setNode} notes={[data.expectedStatuses.length ? `expects ${data.expectedStatuses.join(' or ')}` : 'no status named', base ? `${base.status} · ${base.identity ?? 'no named user'}` : 'nothing recorded', picked ? `${picked.status} · ${picked.identity ?? 'no named user'}` : 'waiting', !picked ? 'waiting' : picked.meets === null ? 'compare by hand' : picked.meets ? 'as expected' : 'not as expected', c.defect ? `finding · ${c.defect.severity}` : decided ? (c.result === 'passed' ? 'as expected' : 'needs evidence') : 'open']} />
      )}

      {shows(0) && (
        <Step n={1} title="Question" who="you">
          <p className="text-sm text-ink">{c.title}</p>
          <p className="mt-1 text-xs text-dim">Expected: {c.expected ?? 'nothing written'}</p>
        </Step>
      )}

      {shows(1) && (
        <Step n={2} title="Take a recorded request to your proxy" who="you">
          {base ? (
            <>
              <label className="block text-sm text-dim">Starting from
                <select className={field} value={base.id} onChange={(e) => setBaseId(e.target.value)}>
                  {data.before.map((r) => <option key={r.id} value={r.id}>{r.status} · {r.path} · {r.identity ?? 'no named user'}</option>)}
                </select>
              </label>
              <div className="mt-3 flex flex-wrap gap-2">
                <Link to={`/p/${programId}/endpoints/${ep.id}?tab=requests&request=${base.id}`} className="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-on-accent hover:bg-accent-strong">Edit a copy and open in Caido or Burp</Link>
                {real.shown && <CopyButton text={rawRequest(real.shown)} label="Copy raw" />}
                {real.shown && <CopyButton text={curlCommand(real.shown)} label="Copy as curl" />}
              </div>
              <p className="mt-2 text-xs text-faint">For ZAP, copy the request into its editor.</p>
              <div className="mt-1"><RealValuesNote state={real} /></div>
            </>
          ) : <p className="text-sm text-dim">No request was recorded on this endpoint before the card was written.</p>}
        </Step>
      )}
      {view === 'flow' && selected === 1 && base && <Exchanged programId={programId} r={base} />}

      {shows(2) && (
        <Step n={3} title="Back from your proxy" who="ScopeLace">
          {data.returned.length ? (
            <ul className="space-y-1">
              {data.returned.map((r) => (
                <li key={r.id}>
                  <label className="flex cursor-pointer flex-wrap items-center gap-2 rounded-md px-2 py-1 text-xs hover:bg-raised">
                    <input type="radio" name="returned" checked={r.id === picked?.id} onChange={() => setPickedId(r.id)} />
                    <StatusCode s={r.status} /><span className="font-mono text-ink">{r.path}</span><span className="text-dim">{r.identity ?? 'no named user'}</span>
                    <span className="text-faint">{sourceLabel(r.source)} · imported {fmtTime(r.importedAt)}</span>
                  </label>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-dim">Nothing new on this endpoint since the card was written. Sync your proxy or <Link className="text-accent hover:underline" to={`/p/${programId}/import`}>import the file</Link>, then check again. This does not mean the request failed.</p>
          )}
          <Button size="sm" className="mt-2" onClick={refresh} disabled={refreshing}><RefreshCw className="h-3.5 w-3.5" aria-hidden /> Check again</Button>
        </Step>
      )}
      {view === 'flow' && selected === 2 && picked && <Exchanged programId={programId} r={picked} />}

      {shows(3) && (
        <Step n={4} title="Expected and recorded" who="ScopeLace">
          {picked ? (
            <>
              <p role="status" className={cn('text-sm', picked.meets === false ? 'text-bad' : picked.meets ? 'text-good' : 'text-dim')}>
                {picked.meets === null ? (picked.status ? 'No expected status on this card: compare by hand.' : 'No response was recorded.') : picked.meets ? `Expected ${expected}, recorded ${picked.status}: as expected.` : `Expected ${expected}, recorded ${picked.status}: not as expected.`}
              </p>
              <ol aria-label="Recorded sequence" className="mt-3 space-y-2">
                {base && <Lane programId={programId} label="Before" r={base} />}
                <Lane programId={programId} label="Came back" r={picked} />
              </ol>
              {base && <Answers programId={programId} before={base} after={picked} />}
              <p className="mt-2 text-[11px] text-faint">Each line is a stored request; open it to read it. A status alone does not show impact: read the response.</p>
            </>
          ) : <p className="text-sm text-dim">Waiting for a request to compare.</p>}
        </Step>
      )}

      {shows(4) && (
        <Step n={5} title="Your verdict" who="you">
          {c.defect ? (
            <p className="text-sm text-ink">Finding logged ({c.defect.severity}). <Link className="text-accent hover:underline" to={`/p/${programId}/findings?open=${c.defect.id}`}>Open it</Link> or see it in the <Link className="text-accent hover:underline" to={`/p/${programId}/report`}>report</Link>.</p>
          ) : c.result !== 'not-run' ? (
            <p className="text-sm text-ink">Recorded as {c.result === 'passed' ? 'as expected' : c.result === 'blocked' ? 'needs more evidence' : c.result}. <button type="button" className="text-accent hover:underline" onClick={() => decide.mutate('not-run')}>Decide again</button></p>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <select aria-label="Severity" className="rounded-lg border border-line bg-raised px-2 py-1.5 text-sm" value={severity} onChange={(e) => setSeverity(e.target.value)}>
                {['critical', 'high', 'medium', 'low', 'info'].map((s) => <option key={s}>{s}</option>)}
              </select>
              <Button tone="primary" disabled={!picked || confirm.isPending} onClick={() => confirm.mutate()}>Confirm finding</Button>
              <Button disabled={!picked || decide.isPending} onClick={() => decide.mutate('passed')}>As expected</Button>
              <Button disabled={decide.isPending} onClick={() => decide.mutate('blocked')}>Need more evidence</Button>
            </div>
          )}
          <ErrorNote error={confirm.error ?? decide.error} />
        </Step>
      )}
    </div>
  );
}

export function TestCardPage() {
  const { programId = '', caseId = '' } = useParams();
  const [params] = useSearchParams();
  const isNew = caseId === 'new';
  const q = useQuery({ queryKey: ['program', programId, 'test-card', caseId], queryFn: () => testCasesApi.card(programId, caseId), enabled: !isNew });
  if (isNew) return <NewCard programId={programId} endpointId={params.get('endpoint') ?? ''} />;
  if (q.error) return <ErrorNote error={q.error} />;
  if (!q.data) return <Skeleton />;
  if (!q.data.case.endpoint) return <p className="text-sm text-dim">This test case has no endpoint. Link one on Test cases to use it as a card.</p>;
  return <Card key={q.data.case.id} programId={programId} data={q.data} refresh={() => void q.refetch()} refreshing={q.isFetching} />;
}

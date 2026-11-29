import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Paperclip, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { aiApi, findingsApi, type Hypothesis } from '../lib/api';
import { FindingComments } from './finding-comments';
import { FindingReviewPanel } from './finding-review';
import { ProofView } from './proof-view';
import { Button, cn, ErrorNote, Method } from './ui';

/*
 * The extra detail a finding needs before it is reported: a CVSS v3.1
 * vector (scored on the server), a CWE, the expected and actual result, screenshots or files, and the other
 * endpoints where the same bug may live.
 */

const METRICS: { id: string; label: string; values: [string, string][] }[] = [
  { id: 'AV', label: 'Attack vector', values: [['N', 'Network'], ['A', 'Adjacent'], ['L', 'Local'], ['P', 'Physical']] },
  { id: 'AC', label: 'Complexity', values: [['L', 'Low'], ['H', 'High']] },
  { id: 'PR', label: 'Privileges', values: [['N', 'None'], ['L', 'Low'], ['H', 'High']] },
  { id: 'UI', label: 'User interaction', values: [['N', 'None'], ['R', 'Required']] },
  { id: 'S', label: 'Scope', values: [['U', 'Unchanged'], ['C', 'Changed']] },
  { id: 'C', label: 'Confidentiality', values: [['H', 'High'], ['L', 'Low'], ['N', 'None']] },
  { id: 'I', label: 'Integrity', values: [['H', 'High'], ['L', 'Low'], ['N', 'None']] },
  { id: 'A', label: 'Availability', values: [['H', 'High'], ['L', 'Low'], ['N', 'None']] },
];
const DEFAULT = { AV: 'N', AC: 'L', PR: 'L', UI: 'N', S: 'U', C: 'H', I: 'N', A: 'N' };

function parse(vector: string | null): Record<string, string> {
  const out: Record<string, string> = { ...DEFAULT };
  for (const p of (vector ?? '').split('/').slice(1)) {
    const [k, v] = p.split(':');
    if (k && v) out[k] = v;
  }
  return out;
}

const ratingTone = (s: number) => (s >= 9 ? 'text-bad font-bold' : s >= 7 ? 'text-bad' : s >= 4 ? 'text-warn' : s > 0 ? 'text-accent' : 'text-dim');

function Cvss({ h, programId }: { h: Hypothesis; programId: string }) {
  const qc = useQueryClient();
  const [m, setM] = useState(() => parse(h.cvss));
  const [cwe, setCwe] = useState(h.cwe ?? '');
  const classes = useQuery({ queryKey: ['program', programId, 'finding-classes'], queryFn: () => findingsApi.classes(programId) });
  const cls = classes.data?.byId[h.id];
  const suggestions = cls ? (classes.data?.cwe[cls] ?? []) : [];
  const vector = `CVSS:3.1/${METRICS.map((x) => `${x.id}:${m[x.id]}`).join('/')}`;
  const save = useMutation({
    mutationFn: (body: { cvss?: string | null; cwe?: string | null }) => findingsApi.details(programId, h.id, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['program', programId] }),
  });
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="text-xs font-medium uppercase tracking-wider text-dim">CVSS v3.1</span>
        {h.cvssScore !== null ? <span className={cn('font-mono text-sm', ratingTone(h.cvssScore))}>{h.cvssScore.toFixed(1)}</span> : <span className="text-xs text-faint">not scored</span>}
        {h.cvss && <code className="font-mono text-[11px] text-faint">{h.cvss}</code>}
        {cls && <span className="ml-auto rounded bg-raised px-1.5 py-0.5 text-[11px] text-dim">class: {classes.data?.classes[cls]?.label}</span>}
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-4">
        {METRICS.map((x) => (
          <label key={x.id} className="text-[11px] text-dim">
            {x.label}
            <select value={m[x.id]} onChange={(e) => setM({ ...m, [x.id]: e.target.value })} className="mt-0.5 block w-full rounded border border-line bg-raised px-1 py-0.5 text-xs text-ink">
              {x.values.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button className="px-2 py-1 text-xs" disabled={save.isPending || vector === h.cvss} onClick={() => save.mutate({ cvss: vector })}>Score it</Button>
        {h.cvss && <Button className="px-2 py-1 text-xs" disabled={save.isPending} onClick={() => save.mutate({ cvss: null })}>Clear</Button>}
        <label className="ml-2 flex items-center gap-1.5 text-xs text-dim">
          CWE
          <input list={`cwe-${h.id}`} value={cwe} onChange={(e) => setCwe(e.target.value)} onBlur={() => cwe !== (h.cwe ?? '') && save.mutate({ cwe: cwe || null })} placeholder="CWE-639" className="w-24 rounded border border-line bg-raised px-1.5 py-0.5 font-mono text-xs text-ink" />
          <datalist id={`cwe-${h.id}`}>{suggestions.map((c) => <option key={c} value={c} />)}</datalist>
        </label>
        {suggestions.length > 0 && !h.cwe && <span className="text-[11px] text-faint">usual: {suggestions.slice(0, 3).join(', ')}</span>}
      </div>
      <ErrorNote error={save.error} />
    </div>
  );
}

/** Expected and actual result, as a bug ticket has them. Saved when you leave the field. */
function BugFields({ h, programId }: { h: Hypothesis; programId: string }) {
  const qc = useQueryClient();
  const [v, setV] = useState({ expected: h.expected ?? '', actual: h.actual ?? '' });
  const save = useMutation({
    mutationFn: (body: { expected?: string | null; actual?: string | null }) => findingsApi.details(programId, h.id, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['program', programId] }),
  });
  const field = (k: 'expected' | 'actual', label: string, hint: string) => (
    <label className="block min-w-0 text-xs text-dim">
      {label}
      <textarea
        value={v[k]}
        rows={2}
        maxLength={4000}
        placeholder={hint}
        onChange={(e) => setV({ ...v, [k]: e.target.value })}
        onBlur={() => v[k].trim() !== (h[k] ?? '') && save.mutate({ [k]: v[k].trim() || null })}
        className="mt-0.5 block w-full rounded border border-line bg-raised px-2 py-1 text-sm text-ink placeholder:text-faint"
      />
    </label>
  );
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="text-xs font-medium uppercase tracking-wider text-dim">Expected and actual</span>
        <span className="text-[11px] text-faint">{save.isPending ? 'Saving…' : save.isSuccess ? 'Saved' : 'Goes into the report, the defects CSV and JUnit.'}</span>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {field('expected', 'Expected result', 'e.g. 403 Forbidden, no task data')}
        {field('actual', 'Actual result', 'e.g. 200 OK with the other workspace’s task')}
      </div>
      <ErrorNote error={save.error} />
      <FindingReviewPanel h={h} programId={programId} onUse={(expected, actual) => {
        const next = { expected: expected || v.expected, actual: actual || v.actual };
        setV(next);
        save.mutate({ expected: next.expected.trim() || null, actual: next.actual.trim() || null });
      }} />
    </div>
  );
}

function Attachments({ h, programId }: { h: Hypothesis; programId: string }) {
  const qc = useQueryClient();
  const file = useRef<HTMLInputElement>(null);
  const key = ['program', programId, 'attachments', h.id];
  const list = useQuery({ queryKey: key, queryFn: () => findingsApi.attachments(programId, h.id) });
  const add = useMutation({ mutationFn: (f: File) => findingsApi.attach(programId, h.id, f), onSuccess: () => qc.invalidateQueries({ queryKey: key }) });
  const del = useMutation({ mutationFn: (id: string) => findingsApi.detach(programId, id), onSuccess: () => qc.invalidateQueries({ queryKey: key }) });
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium uppercase tracking-wider text-dim">Attachments</span>
        <Button className="px-2 py-1 text-xs" disabled={add.isPending} onClick={() => file.current?.click()}><Paperclip className="h-3.5 w-3.5" aria-hidden /> Add screenshot or file</Button>
        <input ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/gif,application/pdf,text/plain" className="hidden" aria-label="Attachment file" onChange={(e) => { const f = e.target.files?.[0]; if (f) add.mutate(f); e.target.value = ''; }} />
        <span className="text-[11px] text-warn">Files are not redacted: crop or blur tokens and personal data first.</span>
      </div>
      <ul className="flex flex-wrap gap-2">
        {list.data?.map((a) => (
          <li key={a.id} className="group relative w-36 overflow-hidden rounded-md border border-line">
            <a href={findingsApi.url(programId, a.id)} target="_blank" rel="noreferrer" className="block">
              {a.mime.startsWith('image/') ? <img src={findingsApi.url(programId, a.id)} alt={a.name} className="h-20 w-full object-cover" /> : <div className="grid h-20 place-items-center bg-raised font-mono text-[11px] text-dim">{a.mime === 'application/pdf' ? 'PDF' : 'TXT'}</div>}
              <div className="truncate px-1.5 py-1 text-[11px] text-dim">{a.name}</div>
            </a>
            <button type="button" onClick={() => del.mutate(a.id)} aria-label={`Remove ${a.name}`} className="absolute top-1 right-1 rounded bg-panel/90 p-1 text-faint opacity-0 group-hover:opacity-100 hover:text-bad"><Trash2 className="h-3.5 w-3.5" /></button>
          </li>
        ))}
      </ul>
      <ErrorNote error={add.error ?? del.error} />
    </div>
  );
}

function Variants({ h, programId }: { h: Hypothesis; programId: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['program', programId, 'variants', h.id], queryFn: () => findingsApi.variants(programId, h.id) });
  const [added, setAdded] = useState<Set<string>>(new Set());
  const copy = useMutation({
    mutationFn: (endpointId: string) => aiApi.createHypothesis(programId, { endpointId, title: h.title, rationale: `Variant of "${h.title}" on ${h.endpoint.method} ${h.endpoint.pathTemplate}. ${h.rationale}`, verify: h.verifySteps }),
    onSuccess: (_r, endpointId) => {
      setAdded(new Set([...added, endpointId]));
      void qc.invalidateQueries({ queryKey: ['program', programId, 'hypotheses'] });
    },
  });
  const list = q.data?.variants ?? [];
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium uppercase tracking-wider text-dim">Same weakness elsewhere <span className="normal-case tracking-normal text-faint">check these too: same shape, same route, shared object IDs{list.length ? ` · ${list.filter((v) => !v.alreadyHasClass && v.review !== 'tested' && v.review !== 'skip').length} not tested yet` : ''}</span></span>
        <Link to={`/p/${programId}/rules?fromFinding=${h.id}`} className="ml-auto rounded-md border border-line px-2 py-0.5 text-xs text-accent hover:border-accent">Watch for this elsewhere</Link>
      </div>
      {q.data && list.length === 0 && <p className="text-xs text-faint">No similar or linked endpoints.</p>}
      <ul className="divide-y divide-line rounded-md border border-line">
        {list.slice(0, 10).map((v) => (
          <li key={v.endpoint.id} className="flex flex-wrap items-center gap-2 px-2 py-1.5 text-xs">
            <Link to={`/p/${programId}/endpoints/${v.endpoint.id}`} className="flex min-w-0 items-center gap-1.5 hover:text-accent"><Method m={v.endpoint.method} /><span className="truncate font-mono">{v.endpoint.pathTemplate}</span></Link>
            <span className="text-faint">{v.reasons.join(' · ')}</span>
            {v.review && <span className={cn('rounded px-1.5 py-0.5 text-[10px] font-medium', v.review === 'tested' ? 'bg-good/10 text-good' : v.review === 'testing' ? 'bg-violet/15 text-violet' : v.review === 'skip' ? 'bg-line text-faint' : 'bg-warn/10 text-warn')}>{v.review === 'untested' ? 'not tested' : v.review}</span>}
            {v.alreadyHasClass || added.has(v.endpoint.id) ? (
              <span className="ml-auto text-good">already tracked</span>
            ) : (
              <button type="button" disabled={copy.isPending} onClick={() => copy.mutate(v.endpoint.id)} className="ml-auto text-accent hover:underline">Add as hypothesis</button>
            )}
          </li>
        ))}
      </ul>
      <ErrorNote error={copy.error ?? q.error} />
    </div>
  );
}

/** Captured requests linked as proof of concept: a baseline (expected behaviour) and the proof. */
function EvidenceList({ h, programId }: { h: Hypothesis; programId: string }) {
  const qc = useQueryClient();
  const key = ['program', programId, 'evidence', h.id];
  const list = useQuery({ queryKey: key, queryFn: () => findingsApi.evidence(programId, h.id) });
  const del = useMutation({ mutationFn: (id: string) => findingsApi.removeEvidence(programId, id), onSuccess: () => qc.invalidateQueries({ queryKey: key }) });
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium uppercase tracking-wider text-dim">Proof of concept</span>
        <span className="text-[11px] text-faint">Add captured requests from an endpoint&apos;s Requests tab: a baseline (what should happen) and the proof (what does).</span>
      </div>
      {list.data && list.data.length === 0 && <p className="text-xs text-faint">No requests linked yet. The report then has no proof of concept for this finding.</p>}
      <ul className="space-y-1">
        {list.data?.map((ev) => (
          <li key={ev.id} className="flex flex-wrap items-center gap-2 text-xs">
            <span className={cn('rounded border px-1.5', ev.role === 'proof' ? 'border-bad/50 text-bad' : 'border-line text-dim')}>{ev.role}</span>
            <Link to={`/p/${programId}/traffic?open=${ev.exchange.id}`} className="min-w-0 flex-1 truncate font-mono hover:text-accent">{ev.exchange.method} {ev.exchange.url}</Link>
            <span className="font-mono text-dim">{ev.exchange.status}</span>
            {ev.identity && <span className="text-dim">as {ev.identity}</span>}
            {ev.caption && <span className="text-faint">{ev.caption}</span>}
            <button type="button" onClick={() => del.mutate(ev.id)} aria-label={`Remove ${ev.role} ${ev.exchange.url}`} className="inline-grid h-6 w-6 shrink-0 place-items-center rounded-md text-faint transition hover:bg-bad/10 hover:text-bad"><Trash2 className="h-3.5 w-3.5" /></button>
          </li>
        ))}
      </ul>
      <ErrorNote error={list.error ?? del.error} />
    </div>
  );
}

export function FindingDetails({ h, programId }: { h: Hypothesis; programId: string }) {
  return (
    <div className="mt-3 space-y-4 border-t border-line pt-3">
      <Variants h={h} programId={programId} />
      <EvidenceList h={h} programId={programId} />
      <ProofView programId={programId} findingId={h.id} />
      <BugFields h={h} programId={programId} />
      {h.status === 'confirmed' && (
        <p className="text-xs text-dim">
          Defect status: <span className="text-ink">{{ open: 'open', fixed: `fixed${h.fixedIn ? ` in ${h.fixedIn}` : ''}, waiting for retest`, verified: `verified fixed${h.verifiedIn ? ` on ${h.verifiedIn}` : ''}`, reopened: 'reopened' }[h.defectState ?? 'open']}</span>
          {h.reopenCount ? ` · reopened ${h.reopenCount}×` : ''} · <Link to={`/p/${programId}/retest`} className="text-accent hover:underline">mark fixed, verify or reopen in the Retest queue</Link>
        </p>
      )}
      {/* A score belongs to a confirmed finding; scoring an idea makes it look decided. */}
      {h.status === 'confirmed' ? <Cvss h={h} programId={programId} /> : <p className="text-xs text-faint">CVSS scoring opens once the finding is confirmed.</p>}
      <Attachments h={h} programId={programId} />
      <FindingComments programId={programId} findingId={h.id} />
    </div>
  );
}

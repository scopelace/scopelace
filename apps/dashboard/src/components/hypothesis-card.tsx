import { SubmissionTracker } from './submission-tracker';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { aiApi, findingsApi, type Hypothesis } from '../lib/api';
import { fmtTime } from '../lib/format';
import { FindingDetails } from './finding-details';
import { RedactedText } from './redacted-text';
import { Button, ErrorNote, Method, Severity, cn } from './ui';

const SEVERITIES = ['info', 'low', 'medium', 'high', 'critical'];
/** Where a hypothesis came from: local AI, Claude, a tool's result file, a module, or a person. */
/** The card's left edge: severity once confirmed, amber while unverified, none when refuted. */
const EDGE: Record<string, string> = {
  critical: 'border-l-bad',
  high: 'border-l-bad',
  medium: 'border-l-warn',
  low: 'border-l-info',
  info: 'border-l-line-hot',
  unverified: 'border-l-warn/60',
  refuted: 'border-l-line',
};

export function originLabel(h: { source: string; model: string | null }): string {
  if (h.source === 'ai') return h.model === 'claude-code' ? 'Claude Code' : `local AI · ${h.model}`;
  if (h.source === 'tool') return `tool · ${h.model ?? 'unknown'}`;
  if (h.source === 'module') return `module · ${h.model ?? ''}`;
  return 'manual';
}

const STRENGTH = {
  strong: { label: 'Strong evidence', className: 'border-good/50 bg-good/10 text-good', hint: 'Two or more of the facts it quotes were found in your captured traffic' },
  some: { label: 'Some evidence', className: 'border-warn/50 bg-warn/10 text-warn', hint: 'One of the facts it quotes was found in your captured traffic' },
  limited: { label: 'Limited evidence', className: 'border-line-hot text-dim', hint: 'None of the facts it quotes were found in your captured traffic' },
} as const;
const NOT_USEFUL = ['Not supported by the traffic', 'Already known', 'Not relevant to this app', 'Too vague to check'];

/** What a model idea rests on: quoted facts (checked against the traffic), what is unknown, and what each outcome would mean. */
function IdeaEvidence({ h, programId }: { h: Hypothesis; programId: string }) {
  const g = h.grounding;
  if (!g) return null;
  return (
    <div className="mt-3 space-y-3">
      <div className="grid gap-3 md:grid-cols-2">
        <section className="rounded-lg border border-line bg-raised p-3">
          <h4 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">What was seen in your traffic</h4>
          <ul className="mt-1.5 space-y-1 text-xs">
            {g.observed.map((f, i) => (
              <li key={i} className="flex items-start gap-1.5">
                <span className={f.found ? 'text-good' : 'text-faint'} aria-label={f.found ? 'Found in the traffic' : 'Not found in the traffic'}>{f.found ? '✓' : '–'}</span>
                <span className={cn('break-words font-mono', f.found ? 'text-ink' : 'text-faint line-through')}><RedactedText text={f.text} /></span>
              </li>
            ))}
          </ul>
          {g.exampleIds.length > 0 && (
            <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-dim">
              From
              {g.exampleIds.map((id, i) => <Link key={id} to={`/p/${programId}/traffic?open=${id}`} className="text-accent hover:underline">request {i + 1}</Link>)}
            </p>
          )}
        </section>
        <section className="rounded-lg border border-line bg-raised p-3">
          <h4 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">Not known yet</h4>
          {g.unknown.length ? (
            <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-dim">{g.unknown.map((u, i) => <li key={i}>{u}</li>)}</ul>
          ) : (
            <p className="mt-1.5 text-xs text-faint">The model named nothing; ownership, roles and policy are usually unknown from traffic alone.</p>
          )}
        </section>
      </div>
      {(g.ifSafe || g.ifNot) && (
        <div className="grid gap-3 md:grid-cols-2">
          {g.ifSafe && <p className="rounded-lg border border-good/30 bg-good/5 p-2.5 text-xs"><span className="font-semibold text-good">If the app is safe: </span><span className="text-dim">{g.ifSafe}</span></p>}
          {g.ifNot && <p className="rounded-lg border border-warn/30 bg-warn/5 p-2.5 text-xs"><span className="font-semibold text-warn">If the weakness is real: </span><span className="text-dim">{g.ifNot}</span>{g.modelSeverity && <span className="ml-1 text-faint" title="The model's estimate of how bad it would be if the check proves it real. You set the real severity when you confirm it."> The model rates it {g.modelSeverity} if real.</span>}</p>}
        </div>
      )}
      {g.exampleIds[0] && (
        <p className="text-[11px] text-faint">
          To check it, open <Link to={`/p/${programId}/traffic?open=${g.exampleIds[0]}`} className="text-accent hover:underline">the request</Link> → Edit a copy, or open it in Caido Replay or Burp Repeater from the endpoint&apos;s Requests tab; change and send it there. It comes back under Back from Proxy, next to the original.
        </p>
      )}
    </div>
  );
}

/** Was this idea worth your time? Counted per model on the AI page. */
function IdeaFeedback({ h, programId }: { h: Hypothesis; programId: string }) {
  const qc = useQueryClient();
  const [asking, setAsking] = useState(false);
  const send = useMutation({
    mutationFn: ({ v, reason }: { v: 'useful' | 'not-useful' | null; reason?: string }) => aiApi.feedback(h.id, v, reason),
    onSuccess: () => {
      setAsking(false);
      void qc.invalidateQueries({ queryKey: ['program', programId] });
      void qc.invalidateQueries({ queryKey: ['ai-model-scores'] });
    },
  });
  if (h.source !== 'ai') return null;
  const chip = (on: boolean) => cn('rounded-md border px-2 py-0.5 text-xs transition', on ? 'border-accent/60 bg-accent/10 text-ink' : 'border-line text-dim hover:border-line-hot hover:text-ink');
  return (
    <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs text-dim" role="group" aria-label="Was this idea useful?">
      <span>Was this idea useful?</span>
      <button type="button" aria-pressed={h.feedback === 'useful'} className={chip(h.feedback === 'useful')} onClick={() => send.mutate({ v: h.feedback === 'useful' ? null : 'useful' })}>Useful</button>
      <button type="button" aria-pressed={h.feedback === 'not-useful'} className={chip(h.feedback === 'not-useful')} onClick={() => (h.feedback === 'not-useful' ? send.mutate({ v: null }) : setAsking(!asking))}>Not useful</button>
      {h.feedback === 'not-useful' && h.feedbackReason && <span className="text-faint">· {h.feedbackReason}</span>}
      {asking && NOT_USEFUL.map((r) => <button key={r} type="button" className={chip(false)} onClick={() => send.mutate({ v: 'not-useful', reason: r })}>{r}</button>)}
    </div>
  );
}

/** Ideas with the same title on endpoints of the same kind are shown as one card. */
export function ideaKey(h: Hypothesis): string {
  return h.title.toLowerCase().replace(/\/\S+/g, '').replace(/\d+/g, '#').replace(/[^a-z#]+/g, ' ').trim();
}

/** The other endpoints the same idea was raised on, each with its own card behind a link. */
function AlsoSeen({ others, programId }: { others: Hypothesis[]; programId: string }) {
  if (!others.length) return null;
  return (
    <div className="mt-3 rounded-lg border border-line bg-raised px-3 py-2 text-xs" aria-label="Seen on other endpoints">
      <span className="font-medium text-ink">Seen on {others.length + 1} endpoints.</span> <span className="text-faint">The same idea, raised separately for each. Check one first; if it holds, check the rest.</span>
      <ul className="mt-1.5 flex flex-wrap gap-1.5">
        {others.map((o) => (
          <li key={o.id}>
            <Link to={`/p/${programId}/endpoints/${o.endpoint.id}`} className="inline-flex items-center gap-1 rounded-md border border-line bg-panel px-1.5 py-0.5 hover:border-accent">
              <Method m={o.endpoint.method} /><span className="font-mono text-[11px] text-dim">{o.endpoint.pathTemplate}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

const TEAM_NAME = /^[\w .@-]{0,40}$/;

/** Who handles this finding: a chip that opens a small field (a team name, or empty for anyone). */
function AssigneeField({ h, programId }: { h: Hypothesis; programId: string }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(h.assignee ?? '');
  const save = useMutation({
    mutationFn: () => findingsApi.details(programId, h.id, { assignee: name.trim() || null }),
    onSuccess: () => { setEditing(false); void qc.invalidateQueries({ queryKey: ['program', programId] }); },
  });
  if (!editing)
    return (
      <button type="button" onClick={() => setEditing(true)} title={h.assignedAt ? `Assigned on ${fmtTime(h.assignedAt)}` : 'Assign to a team member'} className={cn('rounded-full border px-1.5 py-0.5', h.assignee ? 'border-accent/40 text-accent' : 'border-dashed border-line text-faint hover:text-ink')}>
        {h.assignee ? `Assigned to ${h.assignee}` : 'Assign'}
      </button>
    );
  const ok = TEAM_NAME.test(name.trim());
  return (
    <form className="inline-flex items-center gap-1" aria-label={`Assign ${h.title}`} onSubmit={(e) => { e.preventDefault(); if (ok) save.mutate(); }}>
      <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="team name, empty for anyone" aria-label="Assigned to" className="w-40 rounded border border-line bg-raised px-1.5 py-0.5 text-xs text-ink outline-none focus:border-accent" />
      <button type="submit" disabled={!ok || save.isPending} className="rounded border border-line px-1.5 py-0.5 hover:border-accent">Save</button>
      <button type="button" onClick={() => { setEditing(false); setName(h.assignee ?? ''); }} className="text-faint hover:text-ink">Cancel</button>
      {save.error && <span className="text-bad">{(save.error as Error).message}</span>}
    </form>
  );
}

export function HypothesisCard({ h, programId, showEndpoint = true, defaultOpen = false, alsoOn = [] }: { h: Hypothesis; programId: string; showEndpoint?: boolean; defaultOpen?: boolean; alsoOn?: Hypothesis[] }) {
  const [more, setMore] = useState(defaultOpen);
  const qc = useQueryClient();
  const [checked, setChecked] = useState<boolean[]>(() => h.verifySteps.map(() => false));
  const [notes, setNotes] = useState(h.notes ?? '');
  const [severity, setSeverity] = useState(h.severity ?? 'medium');
  const decide = useMutation({
    mutationFn: (status: Hypothesis['status']) => aiApi.decide(h.id, { status, notes, ...(status === 'confirmed' && { severity }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['program', programId] }),
  });
  const allChecked = checked.every(Boolean);
  const plausible = useMutation({
    mutationFn: (on: boolean) => findingsApi.details(programId, h.id, { plausible: on }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['program', programId] }),
  });

  return (
    <article id={`finding-${h.id}`} className={cn('rounded-xl border border-l-[3px] bg-panel p-4', defaultOpen ? 'border-accent' : 'border-line', EDGE[h.status === 'confirmed' ? (h.severity ?? 'info') : h.status] ?? 'border-l-line')} aria-label={h.title}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold">{h.title}{h.author && <span className="ml-2 rounded bg-violet/15 px-1.5 py-0.5 align-middle text-[10px] font-normal text-violet" title="From a teammate's merged file">by {h.author}</span>}</h3>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-dim">
            <span className={cn('rounded border px-1.5 py-0.5 font-medium', h.status === 'confirmed' ? 'border-good/50 text-good' : h.status === 'refuted' ? 'border-line text-faint' : 'border-warn/50 text-warn')}>
              {h.status === 'unverified' ? 'Unverified hypothesis' : h.status === 'confirmed' ? 'Confirmed finding' : 'Refuted'}
            </span>
            {h.severity && <Severity s={h.severity} />}
            {h.status === 'confirmed' && h.cvssScore !== null && h.cvssScore !== undefined && <span className="font-mono">CVSS {h.cvssScore.toFixed(1)}</span>}
            {h.cwe && <span className="font-mono">{h.cwe}</span>}
            {h.strength && <span title={STRENGTH[h.strength].hint} className={cn('rounded border px-1.5 py-0.5 font-medium', STRENGTH[h.strength].className)}>{STRENGTH[h.strength].label}</span>}
            <span className="text-faint">{originLabel(h)}{h.source === 'ai' && !h.strength ? ' · evidence not checked (older idea)' : ''} · {fmtTime(h.createdAt)}</span>
            <AssigneeField h={h} programId={programId} />
          </div>
        </div>
        {showEndpoint && (
          <Link to={`/p/${programId}/endpoints/${h.endpoint.id}`} className="flex items-center gap-1.5 rounded-md border border-line px-2 py-1 hover:border-accent">
            <Method m={h.endpoint.method} /> <span className="font-mono text-xs">{h.endpoint.pathTemplate}</span>
          </Link>
        )}
      </div>
      <p className="mt-3 text-sm"><RedactedText text={h.rationale} /></p>
      <IdeaEvidence h={h} programId={programId} />
      <AlsoSeen others={alsoOn} programId={programId} />
      <fieldset className="mt-3">
        <legend className="text-xs font-medium uppercase tracking-wider text-dim">Check by hand</legend>
        <ul className="mt-1 space-y-1 text-sm">
          {h.verifySteps.map((step, i) => (
            <li key={i}>
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" checked={checked[i] ?? false} disabled={h.status !== 'unverified'} onChange={(e) => setChecked(checked.map((c, j) => (j === i ? e.target.checked : c)))} />
                <span>{step}</span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      {h.status === 'unverified' ? (
        <div className="mt-3 space-y-2">
          <textarea
            aria-label="Evidence notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            placeholder="How did you reproduce it (or why is it not an issue)? Required to confirm."
            className="w-full rounded-lg border border-line bg-raised p-2 text-sm"
          />
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label="Severity" value={severity} onChange={(e) => setSeverity(e.target.value)} className="rounded-lg border border-line bg-raised px-2 py-1.5 text-sm">
              {SEVERITIES.map((s) => <option key={s}>{s}</option>)}
            </select>
            <Button tone="primary" disabled={decide.isPending || notes.trim().length < 10} title={allChecked ? '' : 'Tip: work through the checklist first'} onClick={() => decide.mutate('confirmed')}>
              Confirm finding
            </Button>
            <Button disabled={decide.isPending} onClick={() => decide.mutate('refuted')}>Refute</Button>
            <label className="ml-auto flex items-center gap-1.5 text-xs text-dim" title="Not shown to work: listed apart from the findings, under Plausible risks (not demonstrated)">
              <input type="checkbox" checked={h.plausible ?? false} disabled={plausible.isPending} onChange={(e) => plausible.mutate(e.target.checked)} />
              List in the report as a plausible risk
            </label>
          </div>
          <ErrorNote error={decide.error ?? plausible.error} />
        </div>
      ) : (
        <div className="mt-3 text-sm">
          {h.notes && <p className="rounded-lg bg-raised p-2"><span className="text-dim">Evidence: </span><RedactedText text={h.notes} /></p>}
          {h.status === 'confirmed' && <SubmissionTracker programId={programId} h={h} />}
          <Button className="mt-2 px-2 py-0.5 text-xs" onClick={() => decide.mutate('unverified')}>Reopen</Button>
        </div>
      )}
      <IdeaFeedback h={h} programId={programId} />
      <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className="mt-3 text-xs text-accent hover:underline">
        {more ? 'Hide details' : h.status === 'confirmed' ? 'Same weakness elsewhere, proof, CVSS, attachments…' : 'Same weakness elsewhere, proof, attachments…'}
      </button>
      {more && <FindingDetails h={h} programId={programId} />}
    </article>
  );
}

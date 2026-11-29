import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeDollarSign, Copy, Send } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { bountyApi, type Hypothesis, money, SUBMISSION_PLATFORM_LABEL, SUBMISSION_STATE_LABEL, type SubmissionState } from '../lib/api';
import { fmtTime } from '../lib/format';
import { Button, cn, ErrorNote } from './ui';

/*
 * On a confirmed finding: where you reported it (a bug bounty platform, an
 * issue tracker such as Jira or GitHub, or the client by email), what state
 * it is in there and, for bounties, the payout. Before reporting, a hint when
 * an earlier finding of yours (any program) looks like the same bug.
 */

export const STATE_TONE: Record<SubmissionState, string> = {
  submitted: 'border-info/50 text-info',
  'needs-info': 'border-warn/50 text-warn',
  triaged: 'border-accent/50 text-accent',
  resolved: 'border-good/50 text-good',
  paid: 'border-good bg-good/15 text-good',
  duplicate: 'border-line text-faint',
  informative: 'border-line text-faint',
  'not-applicable': 'border-line text-faint',
};

const INPUT = 'rounded-md border border-line bg-base px-2 py-1 text-xs text-ink';

export function SubmissionTracker({ programId, h }: { programId: string; h: Hypothesis }) {
  const qc = useQueryClient();
  const s = h.submission ?? null;
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ platform: s?.platform ?? 'hackerone', reference: s?.reference ?? '', submittedAt: (s?.submittedAt ?? new Date().toISOString()).slice(0, 10) });
  const similar = useQuery({ queryKey: ['program', programId, 'similar', h.id], queryFn: () => bountyApi.similar(programId, h.id), enabled: !s });
  const done = () => {
    setOpen(false);
    void qc.invalidateQueries({ queryKey: ['program', programId] });
    void qc.invalidateQueries({ queryKey: ['bounties'] });
  };
  const save = useMutation({ mutationFn: (body: Parameters<typeof bountyApi.save>[2]) => bountyApi.save(programId, h.id, body), onSuccess: done });
  const remove = useMutation({ mutationFn: () => bountyApi.remove(programId, h.id), onSuccess: done });
  const [payout, setPayout] = useState(s?.payout?.toString() ?? '');

  const hint = !s && similar.data && similar.data.length > 0 && (
    <div className="rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-xs" role="note" aria-label="Possible duplicate">
      <div className="flex items-center gap-1.5 font-medium text-warn"><Copy className="h-3.5 w-3.5" aria-hidden /> Check before reporting: it looks like an earlier finding of yours</div>
      <ul className="mt-1 space-y-0.5 text-dim">
        {similar.data.slice(0, 3).map((x) => (
          <li key={x.id}>
            <Link to={`/p/${x.programId}/findings?view=list#finding-${x.id}`} className="text-ink hover:text-accent">{x.title}</Link>
            {' '}· {x.programName} · {x.why}
            {x.submission && <> · {SUBMISSION_PLATFORM_LABEL[x.submission.platform] ?? x.submission.platform} {x.submission.reference ?? ''} ({SUBMISSION_STATE_LABEL[x.submission.state as SubmissionState] ?? x.submission.state})</>}
          </li>
        ))}
      </ul>
    </div>
  );

  if (!s && !open) {
    return (
      <div className="mt-3 space-y-2">
        {hint}
        <Button className="px-2 py-1 text-xs" onClick={() => setOpen(true)}><Send className="h-3.5 w-3.5" aria-hidden /> Track where it was reported</Button>
      </div>
    );
  }
  if (!s || open) {
    return (
      <form className="mt-3 space-y-2 rounded-lg border border-line bg-raised/50 p-3" aria-label="Submission" onSubmit={(e) => { e.preventDefault(); save.mutate({ platform: form.platform, reference: form.reference, submittedAt: form.submittedAt }); }}>
        {hint}
        <div className="flex flex-wrap items-center gap-2 text-xs text-dim">
          <label className="inline-flex items-center gap-1.5">Reported to
            <select value={form.platform} onChange={(e) => setForm({ ...form, platform: e.target.value })} className={INPUT}>
              {Object.entries(SUBMISSION_PLATFORM_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="inline-flex items-center gap-1.5">Ticket or report ID / link
            <input value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} placeholder="#123456, PROJ-42 or a link" className={cn(INPUT, 'w-48 font-mono')} />
          </label>
          <label className="inline-flex items-center gap-1.5">On
            <input type="date" value={form.submittedAt} onChange={(e) => setForm({ ...form, submittedAt: e.target.value })} className={INPUT} />
          </label>
          <Button type="submit" tone="primary" className="px-2 py-1 text-xs" disabled={save.isPending}>Save</Button>
          <Button className="px-2 py-1 text-xs" onClick={() => setOpen(false)}>Cancel</Button>
        </div>
        <ErrorNote error={save.error} />
      </form>
    );
  }
  return (
    <section aria-label="Submission" className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-raised/50 px-3 py-2 text-xs">
      <Send className="h-3.5 w-3.5 text-faint" aria-hidden />
      <span className="text-ink">{SUBMISSION_PLATFORM_LABEL[s.platform] ?? s.platform}</span>
      {s.reference && (/^https?:\/\//.test(s.reference) ? <a href={s.reference} target="_blank" rel="noreferrer noopener" className="font-mono text-accent hover:underline">{s.reference.replace(/^https?:\/\//, '').slice(0, 40)}</a> : <span className="font-mono text-dim">{s.reference}</span>)}
      <span className="text-faint">since {fmtTime(s.submittedAt).split(',')[0]}</span>
      <select aria-label="State where it was reported" value={s.state} disabled={save.isPending} onChange={(e) => save.mutate({ state: e.target.value as SubmissionState })} className={cn('rounded-full border bg-transparent px-2 py-0.5 text-xs font-medium', STATE_TONE[s.state])}>
        {Object.entries(SUBMISSION_STATE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
      <label className="inline-flex items-center gap-1 text-dim">
        <BadgeDollarSign className="h-3.5 w-3.5" aria-hidden />
        <input aria-label="Payout" inputMode="decimal" value={payout} onChange={(e) => setPayout(e.target.value)} onBlur={() => { const v = payout.trim() === '' ? null : Number(payout); if (v !== s.payout && (v === null || Number.isFinite(v))) save.mutate({ payout: v }); }} placeholder="payout" className={cn(INPUT, 'w-20 text-right font-mono')} />
        <select aria-label="Currency" value={s.currency} onChange={(e) => save.mutate({ currency: e.target.value })} className={INPUT}>
          {['USD', 'EUR', 'GBP', 'CHF', 'CAD', 'AUD', 'INR', 'JPY'].map((c) => <option key={c}>{c}</option>)}
        </select>
      </label>
      {s.state === 'paid' && s.payout ? <span className="font-medium text-good">{money(s.payout, s.currency)} paid</span> : null}
      <span className="ml-auto flex items-center gap-2">
        <button type="button" onClick={() => { setForm({ platform: s.platform, reference: s.reference ?? '', submittedAt: s.submittedAt.slice(0, 10) }); setOpen(true); }} className="text-accent hover:underline">Edit</button>
        <button type="button" onClick={() => remove.mutate()} className="text-faint hover:text-bad">Remove</button>
      </span>
      <ErrorNote error={save.error ?? remove.error} />
    </section>
  );
}

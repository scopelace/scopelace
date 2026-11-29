import { useMutation } from '@tanstack/react-query';
import { Bot, Copy } from 'lucide-react';
import { useState } from 'react';
import { adviceApi, type FindingReview, type Hypothesis } from '../lib/api';
import { RedactedText } from './redacted-text';
import { Button, cn, ErrorNote } from './ui';

/*
 * "Review with the model": the local model reads this finding as written and
 * its linked captures, says whether the evidence supports it, what is
 * missing and what one check by hand would settle it. Its suggested expected
 * and actual result can be used in one click. Nothing is sent to the target,
 * and answers are not stored.
 */

const VERDICT: Record<FindingReview['verdict'], [string, string]> = {
  supported: ['Evidence supports it', 'border-good/50 bg-good/10 text-good'],
  weak: ['Evidence is thin', 'border-warn/50 bg-warn/10 text-warn'],
  contradicted: ['Evidence points the other way', 'border-bad/50 bg-bad/10 text-bad'],
  unclear: ['Cannot tell from the evidence', 'border-line bg-raised text-dim'],
};

export function FindingReviewPanel({ h, programId, onUse }: { h: Hypothesis; programId: string; onUse: (expected: string, actual: string) => void }) {
  const [thread, setThread] = useState<{ question: string; reply: FindingReview }[]>([]);
  const [question, setQuestion] = useState('');
  const [used, setUsed] = useState<number | null>(null);
  const ask = useMutation({
    mutationFn: (q: string) => adviceApi.reviewFinding(programId, h.id, { question: q, history: thread.map((t) => ({ question: t.question || 'Review', answer: [t.reply.why, t.reply.answer].filter(Boolean).join(' ') })) }),
    onSuccess: (reply, q) => { setThread((t) => [...t, { question: q, reply }]); setQuestion(''); },
  });
  const copy = (steps: string[]) => void navigator.clipboard?.writeText(steps.map((s, i) => `${i + 1}. ${s}`).join('\n'));

  return (
    <div className="space-y-2 rounded-lg border border-dashed border-violet/40 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Bot className="h-4 w-4 text-violet" aria-hidden />
        <span className="text-xs font-medium uppercase tracking-wider text-dim">Review with the model</span>
        <span className="text-[11px] text-faint">Checks this finding against its captured requests. Ask again any time, for example after linking a proof.</span>
      </div>
      {thread.map((t, i) => {
        const r = t.reply;
        const [label, tone] = VERDICT[r.verdict];
        return (
          <div key={i} className="space-y-2 border-t border-line pt-2 text-sm first:border-0 first:pt-0">
            <div className="text-xs text-dim">{t.question ? `You: ${t.question}` : 'Review'} · {r.model}{r.sentTo ? ` · sent to ${r.sentTo}` : ''} · {r.evidence} linked request{r.evidence === 1 ? '' : 's'}</div>
            <div className="flex flex-wrap items-start gap-2">
              <span className={cn('rounded border px-1.5 py-0.5 text-[11px] font-medium', tone)}>{label}</span>
              <span className="min-w-0 flex-1 text-dim"><RedactedText text={r.why} /></span>
            </div>
            {r.answer && <p className="text-dim"><RedactedText text={r.answer} /></p>}
            {r.missing.length > 0 && (
              <div><div className="text-xs font-medium text-ink">Missing</div><ul className="ml-4 list-disc text-xs text-dim">{r.missing.map((m, j) => <li key={j}><RedactedText text={m} /></li>)}</ul></div>
            )}
            {r.confirm.length > 0 && (
              <div>
                <div className="text-xs font-medium text-ink">To confirm or rule it out (send it from your proxy)</div>
                <ul className="space-y-1 text-xs">{r.confirm.map((c, j) => <li key={j}><span className="text-ink"><RedactedText text={c.check} /></span>{c.expect && <span className="text-dim"> · a correct app answers: <RedactedText text={c.expect} /></span>}</li>)}</ul>
              </div>
            )}
            {(r.suggested.expected || r.suggested.actual || r.suggested.steps.length > 0) && (
              <div className="rounded-md border border-line bg-raised p-2">
                <div className="text-xs font-medium text-ink">Suggested wording</div>
                {r.suggested.expected && <div className="text-xs text-dim"><span className="text-good">Expected:</span> <RedactedText text={r.suggested.expected} /></div>}
                {r.suggested.actual && <div className="text-xs text-dim"><span className="text-bad">Actual:</span> <RedactedText text={r.suggested.actual} /></div>}
                {r.suggested.steps.length > 0 && <ol className="ml-4 mt-1 list-decimal text-xs text-dim">{r.suggested.steps.map((s, j) => <li key={j}><RedactedText text={s} /></li>)}</ol>}
                <div className="mt-2 flex flex-wrap gap-2">
                  {(r.suggested.expected || r.suggested.actual) && (
                    <Button size="sm" onClick={() => { onUse(r.suggested.expected, r.suggested.actual); setUsed(i); }} disabled={used === i}>{used === i ? 'Used' : 'Use expected and actual'}</Button>
                  )}
                  {r.suggested.steps.length > 0 && <Button size="sm" tone="ghost" onClick={() => copy(r.suggested.steps)}><Copy className="h-3.5 w-3.5" aria-hidden /> Copy steps</Button>}
                </div>
              </div>
            )}
            {r.facts.length > 0 && (
              <details className="text-xs text-dim">
                <summary className="cursor-pointer text-faint">What the model was told about the endpoint ({r.facts.length} lines)</summary>
                <ul className="ml-4 mt-1 list-disc">{r.facts.map((l, j) => <li key={j}><RedactedText text={l} /></li>)}</ul>
              </details>
            )}
          </div>
        );
      })}
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); ask.mutate(question.trim()); }}>
        <input value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={1000} placeholder={thread.length ? 'Ask a follow-up' : 'Optional: what do you want to know? Empty for a review'} aria-label="Question about this finding" className="min-w-0 flex-1 rounded border border-line bg-raised px-2 py-1 text-sm text-ink placeholder:text-faint" />
        <Button type="submit" size="sm" disabled={ask.isPending}>{ask.isPending ? 'The model is reading…' : thread.length ? 'Ask again' : 'Review this finding'}</Button>
      </form>
      <ErrorNote error={ask.error} />
    </div>
  );
}

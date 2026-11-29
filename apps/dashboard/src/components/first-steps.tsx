import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, coverageApi } from '../lib/api';
import { cn } from './ui';

/*
 * The first hour, for who is testing (security, QA or both): a short path
 * through the app, each step ticked by itself from the data. It leaves once
 * every step is done, or when you hide it for this program. For QA it is the
 * guided first day: case, result, defect, retest, saved run, report.
 */

const LABEL = { security: 'security research', qa: 'QA', both: 'security and QA' } as const;
const key = (programId: string) => `scopelace.first-steps-hidden.${programId}`;

export function FirstSteps({ programId }: { programId: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['program', programId, 'first-steps'], queryFn: () => coverageApi.firstSteps(programId) });
  const toQa = useMutation({
    mutationFn: () => api.setFocus(programId, 'qa'),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['programs'] }); void qc.invalidateQueries({ queryKey: ['program', programId] }); },
  });
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(key(programId)) === '1';
    } catch {
      return false;
    }
  });
  const steps = q.data?.steps ?? [];
  const done = steps.filter((s) => s.done).length;
  if (hidden || !steps.length || done === steps.length) return null;
  const next = steps.find((s) => !s.done)!;
  const qaDay = q.data!.focus === 'qa';
  const hide = () => {
    setHidden(true);
    try {
      localStorage.setItem(key(programId), '1');
    } catch {
      /* this visit only */
    }
  };
  return (
    <section aria-label="First steps" className="hud mb-4 px-4 py-3">
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="text-sm font-medium text-ink">{qaDay ? 'Your first QA day' : `First steps for ${LABEL[q.data!.focus]}`}</h2>
        <span className="font-mono text-xs text-dim">{done} of {steps.length} done{qaDay && ' · about ten minutes'}</span>
        {q.data!.focus === 'security' ? (
          <button type="button" onClick={() => toQa.mutate()} disabled={toQa.isPending} className="text-xs text-faint hover:text-ink">Testing as QA? Switch to the QA day</button>
        ) : (
          <Link to={`/p/${programId}/settings`} className="text-xs text-faint hover:text-ink">Not your role? Change who is testing</Link>
        )}
        <button type="button" onClick={hide} aria-label="Hide first steps" className="ml-auto inline-grid h-6 w-6 shrink-0 place-items-center rounded-md text-faint transition hover:bg-raised hover:text-ink"><X className="h-4 w-4" /></button>
      </div>
      <ol className={cn('grid gap-2 sm:grid-cols-2', qaDay ? 'xl:grid-cols-7 lg:grid-cols-4' : 'xl:grid-cols-4')}>
        {steps.map((s, i) => (
          <li key={s.id}>
            <Link
              to={`/p/${programId}/${s.to}`}
              className={cn('flex h-full items-start gap-2 rounded-md border px-3 py-2 hover:border-accent', s === next ? 'border-accent/60 bg-accent/10' : 'border-line', s.done && 'opacity-60')}
            >
              <span className={cn('mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border font-mono text-[11px]', s.done ? 'border-good bg-good/15 text-good' : 'border-line text-dim')}>
                {s.done ? <Check className="h-3 w-3" aria-label="Done" /> : i + 1}
              </span>
              <span className="min-w-0">
                <span className={cn('block text-sm', s.done ? 'text-dim line-through' : 'text-ink')}>{s.title}</span>
              </span>
            </Link>
          </li>
        ))}
      </ol>
      <p className="mt-2 flex flex-wrap items-baseline gap-x-2 text-xs text-dim" aria-label="Next step">
        <span className="font-medium text-ink">Next: {next.title}.</span>
        <span className="min-w-0 flex-1">{next.how}</span>
        <Link to={`/p/${programId}/${next.to}`} className="shrink-0 text-accent hover:underline">Go →</Link>
      </p>
    </section>
  );
}

import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router';
import { defectsApi, type Hypothesis, leadsApi } from '../lib/api';
import { stageOf } from './findings-board';
import { cn } from './ui';

/*
 * One finding, one life: a lead from a tool or an idea, checked, confirmed,
 * reported, then fixed and verified. The strip counts each stage and links to
 * where it is worked on (Leads, the board, the Retest queue), so the three
 * pages read as one list in stages.
 */

/** `board`: the board below shows the four middle stages, so the strip keeps only what it does not (leads, retest). */
export function FindingLifecycle({ programId, list, qa, board = false }: { programId: string; list: Hypothesis[]; qa: boolean; board?: boolean }) {
  const leads = useQuery({ queryKey: ['program', programId, 'leads', 'open-only'], queryFn: () => leadsApi.list(programId, { status: 'open' }), enabled: !qa });
  const queue = useQuery({ queryKey: ['program', programId, 'retest-queue'], queryFn: () => defectsApi.queue(programId) });
  const at = (s: ReturnType<typeof stageOf>) => list.filter((h) => stageOf(h) === s).length;
  const c = queue.data?.counts;
  type Step = { label: string; n: number; to: string; hint: string } | 'board';
  const middle: Step[] = board ? ['board'] : [
    { label: qa ? 'To check' : 'Ideas', n: at('idea'), to: 'findings', hint: 'Not reproduced yet' },
    { label: 'Checking', n: at('checking'), to: 'findings', hint: 'Being reproduced now' },
    { label: 'Confirmed', n: at('confirmed'), to: 'findings', hint: 'Reproduced by hand' },
    { label: qa ? 'Filed' : 'Reported', n: at('reported'), to: 'findings', hint: qa ? 'In your tracker' : 'Submitted' },
  ];
  const steps: Step[] = [
    ...(qa ? [] : [{ label: 'Leads', n: leads.data?.counts.open ?? 0, to: 'leads', hint: 'Open leads from your tools; one worth a look becomes an idea' }]),
    ...middle,
    { label: 'Fixed, to retest', n: c?.fixed ?? 0, to: 'retest', hint: 'Marked fixed: send the proof again and verify' },
    { label: 'Verified', n: c?.verified ?? 0, to: 'retest', hint: 'The fix held on retest' },
  ];
  return (
    <ol className="mb-4 flex flex-wrap items-center gap-1 text-xs" aria-label={qa ? 'Defect stages' : 'Finding stages'}>
      {steps.map((s, i) => (
        <li key={s === 'board' ? 'board' : s.label} className="flex items-center gap-1">
          {i > 0 && <ChevronRight className="h-3.5 w-3.5 text-faint" aria-hidden />}
          {s === 'board' ? <span className="px-1 text-faint">the board below</span> : (
            <Link to={`/p/${programId}/${s.to}`} title={s.hint} className={cn('rounded-md border px-2.5 py-1 hover:border-line-hot hover:text-ink', s.n ? 'border-line text-dim' : 'border-transparent text-faint')}>
              {s.label} <span className="ml-1 font-mono tabular-nums">{s.n}</span>
            </Link>
          )}
        </li>
      ))}
      {(c?.reopened ?? 0) > 0 && <li className="ml-2"><Link to={`/p/${programId}/retest`} className="rounded-md border border-bad/40 bg-bad/10 px-2.5 py-1 text-bad">{c!.reopened} reopened</Link></li>}
    </ol>
  );
}

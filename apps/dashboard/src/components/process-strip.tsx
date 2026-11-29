import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { fmtInt } from '../lib/format';
import { cn } from './ui';

/*
 * The process, always visible: Capture → Understand → Test → Verify →
 * Report. Each stage is a destination with a live count, not a wizard step:
 * you can go anywhere at any time. The stage of the page you are on is lit.
 */

export const STAGE_OF: Record<string, Stage> = {
  import: 'capture', scope: 'capture', discovery: 'capture',
  traffic: 'understand', endpoints: 'understand', contract: 'understand', hosts: 'understand', js: 'understand', map: 'understand', treemap: 'understand', relations: 'understand', surface: 'understand',
  review: 'test', 'test-next': 'test', changes: 'test', access: 'test', timeline: 'test', returned: 'test', compare: 'test', decoder: 'test', callbacks: 'test', rules: 'test', operations: 'test', ai: 'test',
  findings: 'verify', leads: 'verify', goals: 'verify', tracking: 'verify',
  report: 'report', 'test-runs': 'verify', 'test-cases': 'test', retest: 'verify', journal: 'report', coverage: 'report',
};

type Stage = 'capture' | 'understand' | 'test' | 'verify' | 'report';

export function ProcessStrip({ programId, section }: { programId: string; section: string }) {
  const stats = useQuery({ queryKey: ['program', programId, 'stats'], queryFn: () => api.stats(programId) });
  const progress = useQuery({ queryKey: ['program', programId, 'progress'], queryFn: () => api.progress(programId) });
  const s = stats.data;
  const p = progress.data;
  const active = STAGE_OF[section];
  const tested = p ? p.review.tested + p.review.skip : null;
  const toVerify = p ? p.findings.ideas : null;
  const stages: { id: Stage; label: string; to: string; detail: string }[] = [
    { id: 'capture', label: 'Capture', to: 'import', detail: s ? `${fmtInt(s.exchanges)} requests stored` : '…' },
    { id: 'understand', label: 'Understand', to: 'traffic', detail: s ? `${fmtInt(s.endpoints)} endpoints mapped` : '…' },
    { id: 'test', label: 'Test', to: 'test-next', detail: p && tested !== null ? `${tested} of ${p.endpoints} tested` : '…' },
    { id: 'verify', label: 'Verify', to: 'findings', detail: toVerify === null ? '…' : toVerify ? `${toVerify} to verify` : 'Nothing waiting' },
    { id: 'report', label: 'Report', to: 'report', detail: p ? (p.findings.confirmed ? `${p.findings.confirmed} confirmed` : 'No confirmed findings') : '…' },
  ];
  return (
    <nav aria-label="Process" className="mb-6 grid grid-cols-[repeat(5,minmax(6.5rem,1fr))] overflow-x-auto rounded-xl border border-line bg-panel [scrollbar-width:none] sm:grid-cols-5 print:hidden">
      {stages.map((st, i) => {
        const on = st.id === active;
        return (
          <Link
            key={st.id}
            to={`/p/${programId}/${st.to}`}
            aria-current={on ? 'step' : undefined}
            className={cn(
              'group relative flex min-w-0 items-center gap-3 px-3 py-2.5 transition-colors xl:px-4',
              i > 0 && 'border-l border-line',
              on ? 'bg-raised' : 'hover:bg-raised/60',
            )}
          >
            <span
              className={cn(
                'hidden h-6 w-6 shrink-0 place-items-center rounded-full border font-mono text-[11px] xl:grid',
                on ? 'border-accent bg-accent text-on-accent' : 'border-line-hot text-dim group-hover:text-ink',
              )}
              aria-hidden
            >
              {i + 1}
            </span>
            <span className="min-w-0">
              <span className={cn('block truncate text-sm font-medium', on ? 'text-ink' : 'text-dim group-hover:text-ink')}>{st.label}</span>
              <span className="line-clamp-2 block text-xs leading-snug text-faint">{st.detail}</span>
            </span>
            {on && <span className="absolute inset-x-0 bottom-0 h-0.5 bg-accent" aria-hidden />}
          </Link>
        );
      })}
    </nav>
  );
}

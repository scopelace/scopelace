import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useParams } from 'react-router';
import { api } from '../lib/api';
import { explainReason } from '../lib/reasons';
import { cn } from './ui';

/** True when the current program is set up for QA: pages then use QA names. */
export function useQaMode(): boolean {
  const { programId = '' } = useParams();
  const programs = useQuery({ queryKey: ['programs'], queryFn: api.programs, enabled: Boolean(programId) });
  return programs.data?.find((p) => p.id === programId)?.scope.focus === 'qa';
}

/**
 * One ranking tag, explained: hover for the sentence, or tap / focus it to
 * open the same text (touch screens and keyboards have no hover).
 */
export function ReasonChip({ reason, qa, className }: { reason: string; qa: boolean; className?: string }) {
  const { label, why } = explainReason(reason, qa);
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!why) return <span className={cn('rounded bg-raised px-1.5 py-0.5 text-[11px] text-dim', className)}>{label}</span>;
  return (
    <span className="relative inline-flex">
      <button
        type="button"
        title={why}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onClick={(e) => { e.stopPropagation(); setOpen(!open); }}
        onBlur={() => setOpen(false)}
        className={cn('cursor-help rounded bg-raised px-1.5 py-0.5 text-left text-[11px] text-dim underline decoration-dotted decoration-faint underline-offset-2 hover:text-ink', className)}
      >
        {label}
      </button>
      {open && (
        <span id={id} role="tooltip" className="absolute left-0 top-full z-20 mt-1 w-64 max-w-[80vw] rounded-md border border-line bg-panel p-2 text-xs leading-snug text-ink shadow-lg">
          {why}
        </span>
      )}
    </span>
  );
}

/** Tags joined as text (lists with no room for chips), in the names of the mode. */
export function reasonsText(reasons: string[], qa: boolean): string {
  return reasons.map((r) => explainReason(r, qa).label).join(' · ');
}

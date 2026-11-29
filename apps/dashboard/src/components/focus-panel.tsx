import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ProgramFocus } from '../lib/api';
import { FOCUS_CHOICES } from './setup-wizard';
import { cn, ErrorNote, Panel } from './ui';

/** Who works on this program: what the local model suggests and which rule packs come first follow it. */
export function FocusPanel({ programId }: { programId: string }) {
  const qc = useQueryClient();
  const programs = useQuery({ queryKey: ['programs'], queryFn: api.programs });
  const current: ProgramFocus = programs.data?.find((p) => p.id === programId)?.scope.focus ?? 'security';
  const save = useMutation({
    mutationFn: (focus: ProgramFocus) => api.setFocus(programId, focus),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ['programs'] }), qc.invalidateQueries({ queryKey: ['program', programId] })]),
  });
  return (
    <Panel title="Who is testing">
      <div role="radiogroup" aria-label="Who is testing" className="grid gap-2 sm:grid-cols-3">
        {FOCUS_CHOICES.map((c) => (
          <button
            key={c.id}
            type="button"
            role="radio"
            aria-checked={current === c.id}
            disabled={save.isPending}
            onClick={() => current !== c.id && save.mutate(c.id)}
            className={cn('rounded-lg border p-3 text-left', current === c.id ? 'border-accent/60 bg-accent/10' : 'border-line hover:border-dim')}
          >
            <span className="block text-sm font-medium text-ink">{c.label}</span>
            <span className="mt-0.5 block text-xs text-dim">{c.hint}</span>
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs text-faint">
        Shapes what the local model suggests for endpoints, requests and watch rules, and which rule packs come first. It changes no scope and no permission, so no password is needed.
      </p>
      <ErrorNote error={save.error} />
    </Panel>
  );
}

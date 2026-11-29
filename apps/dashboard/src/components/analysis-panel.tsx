import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type AnalysisSwitch } from '../lib/api';
import { ErrorNote, Panel } from './ui';

const SWITCHES: { id: AnalysisSwitch; label: string; hint: string }[] = [
  { id: 'newEndpoints', label: 'New endpoints', hint: 'A first look at endpoints an import added that no model has looked at yet.' },
  { id: 'highMatches', label: 'High and critical watch-rule matches', hint: 'A deeper look at endpoints with a new high or critical match.' },
  { id: 'events', label: 'When something new happens', hint: 'A look at endpoints where a check turned up something new: a secret-looking field, a new error, login answering differently, an object route only one user called. Hidden checks never count.' },
];

/** Which automatic analysis the local models do after each import. Local work only: nothing is sent anywhere. */
export function AnalysisPanel({ programId }: { programId: string }) {
  const qc = useQueryClient();
  const programs = useQuery({ queryKey: ['programs'], queryFn: api.programs });
  const saved = programs.data?.find((p) => p.id === programId)?.scope.analysis ?? {};
  // The box flips at once; it goes back if saving fails.
  const [local, setLocal] = useState<Partial<Record<AnalysisSwitch, boolean>>>({});
  const current = { ...saved, ...local };
  const save = useMutation({
    mutationFn: (patch: Partial<Record<AnalysisSwitch, boolean>>) => api.setAnalysis(programId, patch),
    onMutate: (patch) => setLocal((l) => ({ ...l, ...patch })),
    onError: () => setLocal({}),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['programs'] });
      setLocal({});
    },
  });
  return (
    <Panel title="Automatic model analysis">
      <ul className="space-y-2">
        {SWITCHES.map((s) => {
          const on = current[s.id] ?? true;
          return (
            <li key={s.id}>
              <label className="flex items-start gap-2.5 text-sm">
                <input type="checkbox" className="mt-1" checked={on} disabled={!programs.data} onChange={() => save.mutate({ [s.id]: !on })} />
                <span>
                  <span className="block text-ink">{s.label}</span>
                  <span className="block text-xs text-dim">{s.hint}</span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-xs text-faint">After each import, the local models (AI models) look at what is switched on here. Each job says why it was queued. Turn all three off to run the models only when you ask.</p>
      <ErrorNote error={save.error} />
    </Panel>
  );
}

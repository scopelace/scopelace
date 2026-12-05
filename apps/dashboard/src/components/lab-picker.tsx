import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FlaskConical, Users } from 'lucide-react';
import { useNavigate } from 'react-router';
import { api, labsApi } from '../lib/api';
import { Button, ErrorNote, Panel } from './ui';

/**
 * One click to a working program: a lab's users' recorded sessions are
 * imported and each user is named by their credential. Nothing to install or
 * record; the labs themselves only need to run when you test by hand.
 */
export function LabPicker() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const labs = useQuery({ queryKey: ['labs'], queryFn: labsApi.list });
  const load = useMutation({
    mutationFn: labsApi.load,
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: ['programs'] });
      await qc.invalidateQueries({ queryKey: ['labs'] });
      navigate(`/p/${r.programId}/access`);
    },
  });
  // TeamBoard is the lab the guided QA day is written for: loaded in QA mode, it opens on the guide.
  const qaDay = useMutation({
    mutationFn: async (id: string) => {
      const lab = labs.data?.find((l) => l.id === id);
      const programId = lab?.loaded ? lab.programId : (await labsApi.load(id)).programId;
      await api.setFocus(programId, 'qa');
      try { localStorage.removeItem(`scopelace.first-steps-hidden.${programId}`); } catch { /* nothing hidden */ }
      return programId;
    },
    onSuccess: async (programId) => {
      await qc.invalidateQueries({ queryKey: ['programs'] });
      await qc.invalidateQueries({ queryKey: ['labs'] });
      navigate(`/p/${programId}/overview`);
    },
  });
  if (!labs.data?.length) return null;
  return (
    <Panel title="See it working first: a pre-recorded sample" className="mt-6">
      <p className="mb-3 text-sm text-dim">
        Recorded traffic from practice apps with planted bugs, browsed by several test users. Loading one creates a program with the traffic imported and the users named; no proxy, model or running lab is needed. The live labs are separate and come with the source build: <code className="font-mono text-xs">pnpm start --lab</code>.
      </p>
      <ul className="grid gap-3 sm:grid-cols-2">
        {labs.data.map((l) => (
          <li key={l.id} className="flex flex-col rounded-lg border border-line bg-raised/40 p-3">
            <div className="flex items-center gap-2 font-medium text-ink"><FlaskConical className="h-4 w-4 text-accent" aria-hidden />{l.title}</div>
            <p className="mt-1 flex-1 text-xs text-dim">{l.theme}</p>
            <p className="mt-2 flex items-center gap-1.5 text-[11px] text-faint"><Users className="h-3.5 w-3.5" aria-hidden />{l.users.map((u) => `${u.label} (${u.role})`).join(', ')}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {l.loaded ? (
                <Button className="px-2 py-1 text-xs" onClick={() => navigate(`/p/${l.programId}/overview`)}>Open</Button>
              ) : (
                <Button tone="primary" className="px-2 py-1 text-xs" disabled={load.isPending} onClick={() => load.mutate(l.id)} aria-label={`Load ${l.title}`}>
                  {load.isPending && load.variables === l.id ? 'Loading…' : 'Load'}
                </Button>
              )}
              {l.id === 'teamboard' && (
                <Button className="px-2 py-1 text-xs" disabled={qaDay.isPending} onClick={() => qaDay.mutate(l.id)} title="Opens TeamBoard in QA mode with a ten-minute guide: test case, result, defect, retest, run, report">
                  {qaDay.isPending ? 'Opening…' : 'Start the QA day'}
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      <ErrorNote error={load.error ?? qaDay.error} />
    </Panel>
  );
}

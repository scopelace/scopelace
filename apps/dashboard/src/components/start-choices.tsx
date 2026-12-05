import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileUp, PlayCircle } from 'lucide-react';
import { useNavigate } from 'react-router';
import { labsApi } from '../lib/api';
import { Button, ErrorNote } from './ui';

const SAMPLE = 'teamboard';

/** The two ways in, side by side: look at the sample, or bring your own traffic. */
export function StartChoices() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const labs = useQuery({ queryKey: ['labs'], queryFn: labsApi.list });
  const sample = labs.data?.find((l) => l.id === SAMPLE);
  const open = useMutation({
    mutationFn: async () => (sample!.loaded ? sample!.programId : (await labsApi.load(SAMPLE)).programId),
    onSuccess: async (programId) => {
      await qc.invalidateQueries({ queryKey: ['programs'] });
      await qc.invalidateQueries({ queryKey: ['labs'] });
      navigate(`/p/${programId}/traffic?sample=1`);
    },
  });
  const importOwn = () => {
    const panel = document.getElementById('set-up');
    panel?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    panel?.querySelector<HTMLElement>('input, textarea, select, button')?.focus({ preventScroll: true });
  };
  return (
    <div className="mt-5">
      <div className="flex flex-wrap gap-3">
        <Button tone="primary" className="inline-flex items-center gap-2 px-4 py-2" disabled={!sample || open.isPending} onClick={() => open.mutate()}>
          <PlayCircle className="h-4 w-4" aria-hidden /> {open.isPending ? 'Opening…' : 'Try the TeamBoard sample'}
        </Button>
        <Button className="inline-flex items-center gap-2 px-4 py-2" onClick={importOwn}>
          <FileUp className="h-4 w-4" aria-hidden /> Import my traffic
        </Button>
      </div>
      <p className="mt-2 text-xs text-faint">Your own traffic needs a program first, which names what you are authorized to test.</p>
      <ErrorNote error={open.error} />
    </div>
  );
}

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { backupApi, type Program } from '../lib/api';
import { readLastProgram, rememberProgram } from '../lib/last-program';
import { Button, ErrorNote, Panel } from './ui';

/**
 * Remove a program you no longer need: its traffic, findings, notes and
 * attachments are deleted from this computer. Typing the program id and the
 * password confirm it; a backup first is offered (Settings → backup).
 */
export function RemoveProgram({ programId, name }: { programId: string; name: string }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState('');
  const remove = useMutation({
    mutationFn: () => backupApi.remove(programId, confirm),
    onSuccess: () => {
      // Gone at once, so nothing (sign-in landing, the picker) leads back to it.
      if (readLastProgram() === programId) rememberProgram(null);
      qc.setQueryData<Program[]>(['programs'], (old) => old?.filter((p) => p.id !== programId));
      void qc.invalidateQueries({ queryKey: ['programs'] });
      navigate('/programs');
    },
  });
  return (
    <Panel title="Remove this program" className="mt-4 border-bad/30">
      <p className="text-sm text-dim">
        Done with <b className="text-ink">{name}</b>, or it was only a try-out? Removing it deletes its traffic, findings, notes and attachments from this computer. It cannot be undone; want to keep a copy? <Link className="text-accent hover:underline" to={`/p/${programId}/settings`}>Download an encrypted backup</Link> first.
      </p>
      <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); remove.mutate(); }}>
        <input value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder={`Type ${programId} to confirm`} aria-label="Type the program id to confirm removal" className="w-72 rounded-lg border border-line bg-raised px-2 py-1.5 text-sm" />
        <Button type="submit" tone="danger" disabled={confirm !== programId || remove.isPending}><Trash2 className="h-4 w-4" aria-hidden /> Remove program</Button>
      </form>
      <div className="mt-2"><ErrorNote error={remove.error} /></div>
    </Panel>
  );
}

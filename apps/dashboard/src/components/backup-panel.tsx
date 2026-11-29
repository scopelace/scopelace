import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Archive, Download, Trash2, Upload } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { backupApi } from '../lib/api';
import { LeavesPreview } from './leaves-preview';
import { Button, ErrorNote, Panel } from './ui';

/*
 * Encrypted program backups (AES-256-GCM, key from the passphrase with
 * scrypt), restore under the same or a new id, and deleting a finished
 * program. Each step asks for the account password first.
 */

const input = 'w-full rounded-lg border border-line bg-raised px-2 py-1.5 text-sm';

export function BackupPanel() {
  const { programId = '' } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [rpw, setRpw] = useState('');
  const [newId, setNewId] = useState('');
  const [confirm, setConfirm] = useState('');
  const [lastBackup, setLastBackup] = useState<string | null>(null);

  const backup = useMutation({
    mutationFn: () => backupApi.backup(programId, pw),
    onSuccess: ({ blob, name }) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      URL.revokeObjectURL(a.href);
      setLastBackup(name);
      setPw('');
      setPw2('');
    },
  });
  const restore = useMutation({
    mutationFn: () => backupApi.restore(file!, rpw, newId.trim() || undefined),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['programs'] });
      navigate(`/p/${r.id}/overview`);
    },
  });
  const remove = useMutation({
    mutationFn: () => backupApi.remove(programId, confirm),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['programs'] });
      navigate('/');
    },
  });

  return (
    <Panel title="Program data: backup, restore, archive">
      <div className="grid gap-5 md:grid-cols-3">
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); backup.mutate(); }}>
          <div className="flex items-center gap-2 text-sm font-medium text-ink"><Download className="h-4 w-4 text-accent" aria-hidden /> Encrypted backup of {programId}</div>
          <p className="text-xs text-dim">Traffic, endpoints, findings with attachments, leads, coverage, test users and review status in one file. Without the passphrase it cannot be read; keep it in your password manager.</p>
          <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Passphrase (12+ characters)" aria-label="Backup passphrase" autoComplete="new-password" className={input} />
          <input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} placeholder="Repeat passphrase" aria-label="Repeat backup passphrase" autoComplete="new-password" className={input} />
          <Button type="submit" tone="primary" disabled={backup.isPending || pw.length < 12 || pw !== pw2}>{backup.isPending ? 'Encrypting…' : 'Download backup'}</Button>
          {lastBackup && <p className="text-xs text-good">Saved {lastBackup}.</p>}
          <ErrorNote error={backup.error} />
          <LeavesPreview programId={programId} />
        </form>

        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); restore.mutate(); }}>
          <div className="flex items-center gap-2 text-sm font-medium text-ink"><Upload className="h-4 w-4 text-accent" aria-hidden /> Restore a backup</div>
          <p className="text-xs text-dim">Recreates the program next to the others. Use a new id to keep a copy beside the original.</p>
          <input type="file" accept=".slbackup" aria-label="Backup file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block w-full text-xs text-dim file:mr-2 file:rounded file:border file:border-line file:bg-raised file:px-2 file:py-1 file:text-ink" />
          <input type="password" value={rpw} onChange={(e) => setRpw(e.target.value)} placeholder="Passphrase" aria-label="Restore passphrase" autoComplete="off" className={input} />
          <input value={newId} onChange={(e) => setNewId(e.target.value)} placeholder="New program id (optional)" aria-label="New program id" className={input} />
          <Button type="submit" disabled={!file || rpw.length < 12 || restore.isPending}>{restore.isPending ? 'Restoring…' : 'Restore'}</Button>
          <ErrorNote error={restore.error} />
        </form>

        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); remove.mutate(); }}>
          <div className="flex items-center gap-2 text-sm font-medium text-ink"><Archive className="h-4 w-4 text-bad" aria-hidden /> Remove this program (also on Scope &amp; Targets)</div>
          <p className="text-xs text-dim">When an engagement ends: download a backup first, then delete the program and its attachments from this computer. This cannot be undone.</p>
          <input value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder={`Type ${programId} to confirm`} aria-label="Type the program id to confirm" className={input} />
          <Button type="submit" tone="danger" disabled={confirm !== programId || remove.isPending}><Trash2 className="h-4 w-4" aria-hidden /> Delete program</Button>
          {!lastBackup && confirm === programId && <p className="text-xs text-warn">No backup downloaded in this session.</p>}
          <ErrorNote error={remove.error} />
        </form>
      </div>
    </Panel>
  );
}

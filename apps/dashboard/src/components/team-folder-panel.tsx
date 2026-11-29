import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FolderSync, RefreshCw, Square } from 'lucide-react';
import { useState } from 'react';
import { teamApi } from '../lib/api';
import { fmtTime } from '../lib/format';
import { LeavesPreview } from './leaves-preview';
import { TeamPanel } from './team-panel';
import { Button, ErrorNote, Panel } from './ui';

/*
 * Team folder: a folder the team shares with its own tool (Syncthing,
 * Dropbox, a network share, a private Git repository). ScopeLace writes your
 * work there as an encrypted file named after your handle whenever it
 * changes, and merges your teammates' files every minute. ScopeLace itself
 * still listens on this computer only.
 */

const input = 'w-full rounded-lg border border-line bg-raised px-2 py-1.5 text-sm';

export function TeamFolderPanel({ programId }: { programId: string }) {
  const qc = useQueryClient();
  const key = ['program', programId, 'team-folder'];
  const q = useQuery({ queryKey: key, queryFn: () => teamApi.state(programId), refetchInterval: 30_000 });
  const [folder, setFolder] = useState('');
  // Sharing once by file loads only when opened.
  const [byFile, setByFile] = useState(false);
  const [handle, setHandle] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const done = (s: unknown) => {
    qc.setQueryData(key, s);
    void qc.invalidateQueries({ queryKey: ['program', programId] });
  };
  const configure = useMutation({ mutationFn: () => teamApi.configure(programId, { folder, handle, passphrase: pw }), onSuccess: done });
  const sync = useMutation({ mutationFn: () => teamApi.sync(programId), onSuccess: done });
  const stop = useMutation({ mutationFn: () => teamApi.stop(programId), onSuccess: done });
  const s = q.data;
  return (
    <Panel title="Team folder" action={<FolderSync className="h-4 w-4 text-accent" aria-hidden />} className="xl:col-span-2">
      <p className="text-sm text-dim">
        Share this program with your team through a folder you already sync (Syncthing, Dropbox, a network share or a private Git repository). Your work goes there as an encrypted file named after you whenever it changes; your teammates&apos; files are merged every minute, without duplicates, with their names on their findings and notes. ScopeLace still listens on this computer only.
      </p>
      {s?.configured ? (
        <div className="mt-3 space-y-2 text-sm">
          <dl className="grid grid-cols-[8rem_1fr] gap-y-1">
            <dt className="text-dim">Folder</dt><dd className="break-all font-mono text-xs">{s.folder}</dd>
            <dt className="text-dim">You are</dt><dd>{s.handle}</dd>
            <dt className="text-dim">Your file</dt><dd>{s.lastExportAt ? `written ${fmtTime(s.lastExportAt)}` : 'not written yet'}</dd>
          </dl>
          {s.lastError && <p role="alert" className="text-xs text-bad">{s.lastError}</p>}
          <div>
            <div className="eyebrow mb-1">Teammates</div>
            {s.teammates.length === 0 && <p className="text-xs text-faint">No teammate files yet. They appear when someone sets the same folder and passphrase for this program.</p>}
            <ul className="space-y-1">
              {s.teammates.map((t) => (
                <li key={t.name} className="flex flex-wrap gap-2 text-xs">
                  <span className="font-mono">{t.name.replace(/\.slbackup$/, '')}</span>
                  {t.error ? <span className="text-bad">{t.error}</span> : <span className="text-dim">merged {fmtTime(t.at)}{t.added ? `, ${t.added} new` : ', nothing new'}</span>}
                </li>
              ))}
            </ul>
          </div>
          <div className="flex gap-2">
            <Button className="px-2 py-1 text-xs" disabled={sync.isPending} onClick={() => sync.mutate()}><RefreshCw className="h-3.5 w-3.5" aria-hidden /> Sync now</Button>
            <Button className="px-2 py-1 text-xs" disabled={stop.isPending} onClick={() => stop.mutate()}><Square className="h-3.5 w-3.5" aria-hidden /> Stop sharing</Button>
          </div>
        </div>
      ) : (
        <form className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); configure.mutate(); }}>
          <label className="text-xs text-dim sm:col-span-2">Shared folder (full path)<input value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="/Users/you/Sync/team" className={input} /></label>
          <label className="text-xs text-dim">Your name in the team folder<input value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="alice" className={input} /></label>
          <span />
          <label className="text-xs text-dim">Team passphrase (the same for everyone, 12+ characters)<input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" className={input} /></label>
          <label className="text-xs text-dim">Passphrase again<input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" className={input} /></label>
          <div className="flex items-center gap-2 sm:col-span-2">
            <Button type="submit" tone="primary" disabled={configure.isPending || !folder.trim() || !handle.trim() || pw.length < 12 || pw !== pw2}>Start sharing</Button>
            {pw2 && pw !== pw2 && <span className="text-xs text-bad">The passphrases differ.</span>}
            <span className="text-xs text-faint">Your password is asked first: your work leaves this computer, encrypted.</span>
          </div>
          <div className="sm:col-span-2"><LeavesPreview programId={programId} /></div>
        </form>
      )}
      <div className="mt-2"><ErrorNote error={q.error ?? configure.error ?? sync.error ?? stop.error} /></div>
      <details className="mt-4 border-t border-line pt-3" onToggle={(e) => setByFile((e.target as HTMLDetailsElement).open)}>
        <summary className="cursor-pointer text-sm text-dim hover:text-ink">No shared folder? Share once by file, merge a teammate&apos;s file, see who worked here (team and class work)</summary>
        {byFile && <div className="mt-3"><TeamPanel embedded /></div>}
      </details>
    </Panel>
  );
}

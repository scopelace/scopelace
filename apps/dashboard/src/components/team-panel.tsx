import type { ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { GitMerge, Share2, Users } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router';
import { backupApi } from '../lib/api';
import { fmtTime } from '../lib/format';
import { LeavesPreview } from './leaves-preview';
import { Button, ErrorNote, Panel } from './ui';

/*
 * Working as a team, or as a class, without opening ScopeLace to the
 * network: each person exports their work for the program as an encrypted
 * file with their handle; the others merge it into the same program. What is
 * already there is not duplicated; new findings and notes keep their author.
 */

const input = 'w-full rounded-lg border border-line bg-raised px-2 py-1.5 text-sm';
const LABEL: Record<string, string> = { exchange: 'requests', endpoint: 'endpoints', hypothesis: 'findings', lead: 'leads', journalEntry: 'notes', coverageItem: 'coverage items', endpointReview: 'review states', identity: 'test users', declaredEndpoint: 'documented endpoints', attachment: 'attachments', findingEvidence: 'evidence links', importRun: 'imports' };

/** Share once by file: shown inside the Team panel, under the team folder. */
export function TeamPanel({ embedded = false }: { embedded?: boolean }) {
  const { programId = '' } = useParams();
  const qc = useQueryClient();
  const [handle, setHandle] = useState(() => {
    try {
      return localStorage.getItem('scopelace.handle') ?? '';
    } catch {
      return '';
    }
  });
  const [pw, setPw] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [mpw, setMpw] = useState('');
  const [other, setOther] = useState(false);
  const people = useQuery({ queryKey: ['program', programId, 'contributors'], queryFn: () => backupApi.contributors(programId) });

  const share = useMutation({
    mutationFn: () => {
      try {
        localStorage.setItem('scopelace.handle', handle.trim());
      } catch {
        // remembered for convenience only
      }
      return backupApi.backup(programId, pw, handle.trim());
    },
    onSuccess: ({ blob, name }) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      URL.revokeObjectURL(a.href);
      setPw('');
    },
  });
  const merge = useMutation({
    mutationFn: () => backupApi.merge(programId, file!, mpw, other),
    onSuccess: () => {
      setMpw('');
      void qc.invalidateQueries({ queryKey: ['program', programId] });
    },
  });

  return (
    <Wrap embedded={embedded}>
      <p className="mb-3 text-sm text-dim">ScopeLace stays on each person&apos;s computer. To work together, each one shares an encrypted file of their work on this program, and the others merge it in: nothing already here is duplicated, and teammates&apos; findings and notes keep their name. Pass the passphrase separately (not in the same message as the file).</p>
      <div className="grid gap-5 md:grid-cols-3">
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); share.mutate(); }}>
          <div className="flex items-center gap-2 text-sm font-medium text-ink"><Share2 className="h-4 w-4 text-accent" aria-hidden /> Share my work</div>
          <input value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="Your handle (e.g. alice)" aria-label="Your handle" className={input} />
          <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Passphrase for the team (12+ characters)" aria-label="Share passphrase" autoComplete="new-password" className={input} />
          <Button type="submit" tone="primary" disabled={!handle.trim() || pw.length < 12 || share.isPending}>{share.isPending ? 'Encrypting…' : 'Download file for teammates'}</Button>
          <ErrorNote error={share.error} />
          <LeavesPreview programId={programId} />
        </form>
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); merge.mutate(); }}>
          <div className="flex items-center gap-2 text-sm font-medium text-ink"><GitMerge className="h-4 w-4 text-accent" aria-hidden /> Merge a teammate&apos;s file</div>
          <input type="file" accept=".slbackup" aria-label="Teammate file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block w-full text-xs text-dim file:mr-2 file:rounded file:border file:border-line file:bg-raised file:px-2 file:py-1 file:text-ink" />
          <input type="password" value={mpw} onChange={(e) => setMpw(e.target.value)} placeholder="Passphrase" aria-label="Merge passphrase" autoComplete="off" className={input} />
          <label className="flex items-start gap-2 text-xs text-dim"><input type="checkbox" className="mt-0.5" checked={other} onChange={(e) => setOther(e.target.checked)} /> The file is from another program id for the same target (for example a class exercise)</label>
          <Button type="submit" disabled={!file || mpw.length < 12 || merge.isPending}>{merge.isPending ? 'Merging…' : 'Merge into this program'}</Button>
          <ErrorNote error={merge.error} />
          {merge.data && (
            <div className="rounded-md border border-good/40 bg-good/5 p-2 text-xs" role="status">
              <div className="text-good">Merged {merge.data.author}&apos;s work.</div>
              <ul className="mt-1 text-dim">
                {Object.entries(merge.data.counts).filter(([k, c]) => c.added > 0 && k !== 'importRun').map(([k, c]) => <li key={k}>{c.added} new {LABEL[k] ?? k}</li>)}
                {merge.data.counts.testCase?.updated ? <li>{merge.data.counts.testCase.updated} test case{merge.data.counts.testCase.updated === 1 ? '' : 's'} brought up to date (a newer result or assignment)</li> : null}
                {Object.values(merge.data.counts).every((c) => c.added === 0 && !c.updated) && <li>Nothing new: everything in the file was already here.</li>}
              </ul>
            </div>
          )}
        </form>
        <div className="space-y-2">
          <div className="text-sm font-medium text-ink">Who worked on this program</div>
          <ul className="space-y-1 text-sm">
            {people.data?.people.map((p) => (
              <li key={p.handle ?? 'me'} className="flex items-center justify-between gap-2">
                <span className={p.handle ? 'text-violet' : 'text-ink'}>{p.handle ?? 'You (this computer)'}</span>
                <span className="text-xs text-dim">{p.findings} findings · {p.notes} notes</span>
              </li>
            ))}
          </ul>
          {people.data && people.data.merges.length > 0 && (
            <p className="text-xs text-faint">Last merge: {people.data.merges[0]!.detail.author ?? 'teammate'}, {fmtTime(people.data.merges[0]!.at)}</p>
          )}
        </div>
      </div>
    </Wrap>
  );
}

function Wrap({ embedded, children }: { embedded: boolean; children: ReactNode }) {
  if (embedded) return <div>{children}</div>;
  return <Panel title={<span className="inline-flex items-center gap-2"><Users className="h-4 w-4 text-accent" aria-hidden /> Team and class work</span>} className="mb-4">{children}</Panel>;
}

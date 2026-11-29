import { useQuery } from '@tanstack/react-query';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { backupApi } from '../lib/api';
import { fmtBytes } from '../lib/format';

/*
 * "What leaves this computer": shown before a backup, a shared file or a
 * team folder. Rows per kind, attached files (as they were added, not
 * redacted), and any text where a secret still looks unmasked.
 */

const NAMES: Record<string, string> = { exchange: 'requests', endpoint: 'endpoints', hypothesis: 'findings and ideas', lead: 'leads', journalEntry: 'notes', coverageItem: 'coverage items', endpointReview: 'test states', identity: 'test users', declaredEndpoint: 'documented endpoints', attachment: 'attachments', findingEvidence: 'evidence links', importRun: 'imports', impactStory: 'impact stories', findingComment: 'comments' };

export function LeavesPreview({ programId }: { programId: string }) {
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ['program', programId, 'leaves'], queryFn: () => backupApi.preview(programId), enabled: open });
  const d = q.data;
  return (
    <div className="mt-2 rounded-md border border-line bg-raised/40 text-xs">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-dim hover:text-ink">
        {d && d.residual.length > 0 ? <ShieldAlert className="h-3.5 w-3.5 text-bad" aria-hidden /> : <ShieldCheck className="h-3.5 w-3.5 text-good" aria-hidden />}
        What leaves this computer
      </button>
      {open && (
        <div className="space-y-2 border-t border-line px-2.5 py-2" aria-label="What leaves this computer">
          {!d && <p className="text-faint">Reading…</p>}
          {d && (
            <>
              <p className="text-dim">{Object.entries(d.counts).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${NAMES[k] ?? k}`).join(' · ') || 'Nothing yet'}. Captured traffic is redacted: secrets are masked fingerprints.</p>
              {d.attachments.length > 0 && (
                <div>
                  <p className="text-warn">{d.attachments.length} attached file{d.attachments.length === 1 ? '' : 's'}, stored as you added {d.attachments.length === 1 ? 'it' : 'them'} (not redacted): check them for tokens and personal data.</p>
                  <ul className="mt-0.5 ml-4 list-disc text-dim">{d.attachments.map((a, i) => <li key={i}>{a.name} <span className="text-faint">({a.mime}, {fmtBytes(a.bytes)})</span></li>)}</ul>
                </div>
              )}
              {d.residual.length > 0 ? (
                <div role="alert">
                  <p className="text-bad">Something still looks like a secret in:</p>
                  <ul className="mt-0.5 ml-4 list-disc text-dim">{d.residual.map((r, i) => <li key={i}>{NAMES[r.table] ?? r.table}, field {r.field}: {r.kinds.join(', ')}</li>)}</ul>
                  <p className="mt-0.5 text-faint">Edit or remove it before you share; the value is not shown here.</p>
                </div>
              ) : (
                <p className="text-good">No unmasked secret found{d.complete ? '' : ' in the part that was checked (very large program)'}.</p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

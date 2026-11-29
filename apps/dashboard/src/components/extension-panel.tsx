import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, KeyRound, Puzzle, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { ingestApi } from '../lib/api';
import { fmtTime } from '../lib/format';
import { Button, ErrorNote, Panel } from './ui';

/** Keys for the ScopeLace Recorder browser extension, and how to install it. */
export function ExtensionPanel({ programId }: { programId: string }) {
  const qc = useQueryClient();
  const keys = useQuery({ queryKey: ['program', programId, 'ingest-keys'], queryFn: () => ingestApi.list(programId) });
  const [label, setLabel] = useState('Firefox research profile');
  const [fresh, setFresh] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['program', programId, 'ingest-keys'] });
  const create = useMutation({ mutationFn: () => ingestApi.create(programId, label), onSuccess: (r) => { setFresh(r.token); setCopied(false); void refresh(); } });
  const revoke = useMutation({ mutationFn: (id: string) => ingestApi.revoke(programId, id), onSuccess: refresh });
  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:8765';

  return (
    <Panel title={<span className="inline-flex items-center gap-2"><Puzzle className="h-4 w-4 text-accent" aria-hidden />Browser extension (ScopeLace Recorder)</span>} className="mt-4">
      <p className="text-sm text-dim">
        A tab in your browser's developer tools that sends the requests you make to <b>hosts you list</b> straight into this program, with no HAR export and no proxy. It only talks to ScopeLace on this computer; scope check and redaction happen here as for any import.
      </p>
      <div className="mt-3 grid gap-4 lg:grid-cols-2">
        <div>
          <div className="mb-1.5 text-xs font-medium uppercase tracking-wider text-dim">1. Install it (once)</div>
          <ol className="ml-5 list-decimal space-y-1 text-sm text-dim">
            <li><b>Firefox:</b> open <code className="font-mono text-ink">about:debugging#/runtime/this-firefox</code> → <i>Load Temporary Add-on</i> → choose <code className="font-mono text-ink">extensions/browser/manifest.json</code> in the ScopeLace folder.</li>
            <li><b>Chrome / Edge / Brave:</b> open <code className="font-mono text-ink">chrome://extensions</code> → turn on <i>Developer mode</i> → <i>Load unpacked</i> → choose the <code className="font-mono text-ink">extensions/browser</code> folder.</li>
            <li>Open developer tools (F12) on the site you test → the <b>ScopeLace</b> tab.</li>
          </ol>
        </div>
        <div>
          <div className="mb-1.5 text-xs font-medium uppercase tracking-wider text-dim">2. Give it a key for this program</div>
          <div className="flex flex-wrap gap-2">
            <input aria-label="Key name" value={label} onChange={(e) => setLabel(e.target.value)} className="min-w-48 flex-1 rounded-lg border border-line bg-raised px-2 py-1.5 text-sm" />
            <Button tone="primary" disabled={create.isPending} onClick={() => create.mutate()}><KeyRound className="h-4 w-4" aria-hidden /> Create key</Button>
          </div>
          {fresh && (
            <div className="mt-2 rounded-md border border-accent/50 bg-accent/5 p-2 text-sm" role="status">
              <div className="mb-1 text-xs text-dim">Copy it now; it is not shown again. Paste it in the ScopeLace tab with <code className="font-mono">{origin}</code> as the address.</div>
              <div className="flex items-center gap-2">
                <code className="min-w-0 flex-1 truncate font-mono text-xs text-ink" aria-label="New key">{fresh}</code>
                <Button className="px-2 py-1 text-xs" onClick={() => { void navigator.clipboard?.writeText(fresh); setCopied(true); }}><Copy className="h-3.5 w-3.5" aria-hidden /> {copied ? 'Copied' : 'Copy'}</Button>
              </div>
            </div>
          )}
          <ErrorNote error={create.error ?? revoke.error} />
          <ul className="mt-3 divide-y divide-line text-sm">
            {keys.data?.filter((k) => (k.kind ?? 'ingest') === 'ingest').map((k) => (
              <li key={k.id} className="flex flex-wrap items-center gap-2 py-1.5">
                <span className="text-ink">{k.label}</span>
                <code className="font-mono text-xs text-faint">{k.prefix}…</code>
                <span className="ml-auto text-xs text-dim">{k.uses} batches{k.lastUsedAt ? ` · last ${fmtTime(k.lastUsedAt)}` : ' · not used yet'}</span>
                <button type="button" onClick={() => revoke.mutate(k.id)} className="inline-grid h-6 w-6 shrink-0 place-items-center rounded-md text-faint transition hover:bg-bad/10 hover:text-bad" aria-label={`Revoke ${k.label}`}><Trash2 className="h-4 w-4" /></button>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <p className="mt-3 text-xs text-faint">List in the extension only the hosts of this program's scope; anything else ScopeLace receives is still refused and counted. Revoke a key to stop it at once.</p>
    </Panel>
  );
}

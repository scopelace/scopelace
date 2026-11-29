import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Copy, KeyRound } from 'lucide-react';
import { useState } from 'react';
import { ingestApi } from '../lib/api';
import { Button, ErrorNote } from './ui';

/** Burp pushes through its extension with an ingest key, like the browser extension. */
export function BurpPanel({ programId }: { programId: string }) {
  const qc = useQueryClient();
  const [fresh, setFresh] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const create = useMutation({
    mutationFn: () => ingestApi.create(programId, 'Burp Suite'),
    onSuccess: (r) => { setFresh(r.token); setCopied(false); void qc.invalidateQueries({ queryKey: ['program', programId, 'ingest-keys'] }); },
  });
  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:8765';
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <ol className="ml-5 list-decimal space-y-1.5 text-sm text-dim">
        <li>Get <code className="font-mono text-ink">scopelace-burp.jar</code> from the release, or build it: <code className="font-mono text-ink">extensions/burp/build.sh</code> (needs a JDK 17+).</li>
        <li>Burp → <b>Extensions → Installed → Add</b> → type <i>Java</i> → pick the jar. A <b>ScopeLace</b> tab appears.</li>
        <li>Create a key here, paste it in that tab with <code className="font-mono text-ink">{origin}</code> as the address, tick <b>Send traffic to ScopeLace</b>, <b>Save</b>.</li>
        <li>Proxy traffic arrives every 3 s; <b>Repeater</b> resends are labelled and show up in <b>Back from Proxy</b> with what you changed.</li>
      </ol>
      <div>
        <Button tone="primary" disabled={create.isPending} onClick={() => create.mutate()}><KeyRound className="h-4 w-4" aria-hidden /> Create a key for Burp</Button>
        {fresh && (
          <div className="mt-2 rounded-md border border-accent/50 bg-accent/5 p-2 text-sm" role="status">
            <div className="mb-1 text-xs text-dim">Copy it now; it is not shown again.</div>
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate font-mono text-xs text-ink" aria-label="New Burp key">{fresh}</code>
              <Button className="px-2 py-1 text-xs" onClick={() => { void navigator.clipboard?.writeText(fresh); setCopied(true); }}><Copy className="h-3.5 w-3.5" aria-hidden /> {copied ? 'Copied' : 'Copy'}</Button>
            </div>
          </div>
        )}
        <ErrorNote error={create.error} />
        <p className="mt-3 text-xs text-faint">The extension only copies traffic: it never changes, drops or sends a request, and refuses any ScopeLace address that is not on this machine. Keep <i>Only Burp&apos;s target scope</i> ticked; ScopeLace refuses out-of-scope hosts anyway. Revoke the key (list below) to stop it at once.</p>
      </div>
    </div>
  );
}

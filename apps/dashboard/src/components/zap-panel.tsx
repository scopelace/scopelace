import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { zapApi } from '../lib/api';
import { fmtTime } from '../lib/format';
import { Button, ErrorNote } from './ui';

/** Read-only pull from a local OWASP ZAP: history comes in, nothing goes back. */
export function ZapPanel({ programId }: { programId: string }) {
  const qc = useQueryClient();
  const [key, setKey] = useState('');
  const status = useQuery({ queryKey: ['zap-status'], queryFn: zapApi.status, refetchInterval: 30_000 });
  const state = useQuery({ queryKey: ['program', programId, 'zap'], queryFn: () => zapApi.state(programId) });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['zap-status'] });
    void qc.invalidateQueries({ queryKey: ['program', programId] });
  };
  const save = useMutation({ mutationFn: () => zapApi.setKey(key), onSuccess: () => { setKey(''); refresh(); } });
  const clear = useMutation({ mutationFn: zapApi.clearKey, onSuccess: refresh });
  const sync = useMutation({ mutationFn: () => zapApi.sync(programId), onSuccess: refresh });
  const watch = useMutation({ mutationFn: (on: boolean) => zapApi.watch(programId, on), onSuccess: refresh });
  const s = status.data;
  const st = state.data;
  const ready = s?.reachable && s.authorized;

  return (
    <div>
      <dl className="grid grid-cols-[9rem_1fr] gap-y-1.5 text-sm">
        <dt className="text-dim">ZAP API</dt>
        <dd className="font-mono text-xs">{s?.endpoint ?? '…'} {s && (s.reachable ? <span className="text-good">reachable</span> : <span className="text-bad">not reachable</span>)}</dd>
        <dt className="text-dim">API key</dt>
        <dd>
          {s?.authorized ? <span className="text-good">accepted · ZAP {s.version} · {s.messages} messages in history</span> : s?.keySet ? <span className="text-bad">not accepted</span> : <span className="text-warn">not set</span>}
          {s?.error && !s.authorized && <span className="mt-1 block text-xs text-dim">ZAP said: <span className="text-bad">{s.error}</span></span>}
          {s?.version && s.versionMatches === false && <span className="ml-2 text-xs text-warn">untested version; check results</span>}
        </dd>
        {st && (
          <>
            <dt className="text-dim">Last sync</dt>
            <dd>{st.lastSyncAt ? `${fmtTime(st.lastSyncAt)} · ${st.imported} imported in total · up to history #${st.lastId}` : 'never'}{st.lastError && <span className="ml-2 text-bad">{st.lastError}</span>}</dd>
          </>
        )}
      </dl>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {!s?.keySet ? (
          <>
            <input type="password" aria-label="ZAP API key" autoComplete="off" placeholder="ZAP API key" value={key} onChange={(e) => setKey(e.target.value)} className="w-80 rounded-lg border border-line bg-raised px-2 py-1.5 text-sm" />
            <Button disabled={key.length < 8 || save.isPending} onClick={() => save.mutate()}>Save key</Button>
          </>
        ) : (
          <>
            <Button onClick={() => void qc.invalidateQueries({ queryKey: ['zap-status'] })} disabled={status.isFetching}><RefreshCw className="h-4 w-4" aria-hidden /> Check again</Button>
            <Button onClick={() => clear.mutate()}>Forget key</Button>
          </>
        )}
        <Button tone="primary" disabled={!ready || sync.isPending} onClick={() => sync.mutate()}><RefreshCw className="h-4 w-4" aria-hidden /> Sync now</Button>
        <label className="inline-flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={!ready} checked={st?.watch ?? false} onChange={(e) => watch.mutate(e.target.checked)} /> Keep syncing (every 15 s)
        </label>
      </div>
      {sync.data && <p className="mt-2 text-sm text-dim">Fetched {sync.data.fetched} new messages from ZAP; kept {sync.data.kept}, refused {sync.data.refused}.</p>}
      <div className="mt-2"><ErrorNote error={save.error ?? sync.error ?? watch.error ?? clear.error} /></div>
      <ol className="mt-3 ml-5 list-decimal space-y-1 text-xs text-dim">
        <li>ZAP → <b>Tools → Options → API</b>: keep the API enabled, copy the <b>API Key</b>, and check that 127.0.0.1 is allowed to use it.</li>
        <li>ZAP listens on 127.0.0.1:8080 by default; another port: start ScopeLace with <code className="font-mono">SCOPELACE_ZAP_URL=http://127.0.0.1:PORT</code>.</li>
        <li>Requests you resend from ZAP&apos;s <b>Requester</b> come in labelled as manual resends and show up in <b>Back from Proxy</b>.</li>
      </ol>
      <p className="mt-2 text-xs text-faint">ScopeLace only calls ZAP&apos;s read-only views (version, message count, history); it never starts a scan or sends a request through ZAP. The key is stored with owner-only permissions and never shown again.</p>
    </div>
  );
}

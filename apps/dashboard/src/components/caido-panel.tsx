import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { caidoApi } from '../lib/api';
import { fmtTime } from '../lib/format';
import { Button, ErrorNote, Panel } from './ui';

/** Read-only connection to a local Caido: ScopeLace only ever reads from it. */
export function CaidoPanel({ programId, bare = false }: { programId: string; bare?: boolean }) {
  const qc = useQueryClient();
  const [token, setToken] = useState('');
  const status = useQuery({ queryKey: ['caido-status'], queryFn: caidoApi.status, refetchInterval: 30_000 });
  const [pressed, setPressed] = useState(false);
  const state = useQuery({ queryKey: ['program', programId, 'caido'], queryFn: () => caidoApi.state(programId), refetchInterval: (q) => (pressed || q.state.data?.running || q.state.data?.watch ? 3_000 : false) });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['caido-status'] });
    void qc.invalidateQueries({ queryKey: ['program', programId] });
  };
  const save = useMutation({ mutationFn: () => caidoApi.setToken(token), onSuccess: () => { setToken(''); refresh(); } });
  const clear = useMutation({ mutationFn: caidoApi.clearToken, onSuccess: refresh });
  const sync = useMutation({ mutationFn: () => caidoApi.sync(programId), onMutate: () => setPressed(true), onSettled: () => { setPressed(false); refresh(); } });
  const skip = useMutation({ mutationFn: () => caidoApi.skipHistory(programId), onSuccess: refresh });
  const watch = useMutation({ mutationFn: (on: boolean) => caidoApi.watch(programId, on), onSuccess: refresh });
  const s = status.data;
  const st = state.data;
  const ready = s?.reachable && s.capability?.compatible && s.authorized;

  return (
    <Wrap bare={bare}>
      <dl className="grid grid-cols-[9rem_minmax(0,1fr)] gap-y-1.5 text-sm">
        <dt className="text-dim">Caido API</dt>
        <dd className="break-all font-mono text-xs">{s?.endpoint ?? '…'} {s && (s.reachable ? <span className="text-good">reachable</span> : <span className="text-bad">not reachable</span>)}</dd>
        {s && !s.reachable && (
          <>
            <dt className="text-dim">What to try</dt>
            <dd className="break-words text-xs text-dim">
              ScopeLace looked for Caido at <span className="font-mono">{s.endpoint}</span> and nothing answered. Is Caido&apos;s local instance started (opening the Caido app is not enough)? Does it listen on this address? If it uses another port, start ScopeLace with <span className="break-all font-mono">SCOPELACE_CAIDO_URL=http://127.0.0.1:&lt;port&gt;</span>. Another program may already hold the port Caido wants (Docker, for example). Then <b>Check again</b>.
            </dd>
          </>
        )}
        <dt className="text-dim">Compatibility</dt>
        <dd>{s?.capability ? (s.capability.compatible ? <span className="text-good">compatible (checked against {s.testedVersion})</span> : <span className="text-bad">missing {s.capability.missing.join(', ')}</span>) : '…'}</dd>
        <dt className="text-dim">Access token</dt>
        <dd>
          {s?.tokenSet ? (
            <>
              <span className={s.authorized ? 'text-good' : 'text-bad'}>{s.authorized ? `accepted · Caido ${s.version}` : 'not accepted'}</span>
              {!s.authorized && (
                <span className="mt-1 block text-xs text-dim">
                  {s.error ? <>Caido said: <span className="text-bad">{s.error}</span>. </> : null}
                  Check that Caido is running and signed in, then <b>Check again</b>. Use a token from Caido&apos;s own settings for this instance; if it was replaced or expired, <b>Forget token</b> and paste the new one.
                </span>
              )}
            </>
          ) : (
            <span className="text-warn">not set</span>
          )}
          {s?.version && s.versionMatches === false && <span className="ml-2 text-xs text-warn">untested version; check results</span>}
        </dd>
        {st && (
          <>
            <dt className="text-dim">Last sync</dt>
            <dd>{st.lastSyncAt ? `${fmtTime(st.lastSyncAt)} · ${st.imported} imported in total` : 'never'}{st.lastError && <span className="ml-2 text-bad">{st.lastError}</span>}</dd>
          </>
        )}
      </dl>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {!s?.tokenSet ? (
          <>
            <input type="password" aria-label="Caido access token" autoComplete="off" placeholder="Caido access token" value={token} onChange={(e) => setToken(e.target.value)} className="w-80 rounded-lg border border-line bg-raised px-2 py-1.5 text-sm" />
            <Button disabled={token.length < 10 || save.isPending} onClick={() => save.mutate()}>Save token</Button>
          </>
        ) : (
          <>
            <Button onClick={() => void qc.invalidateQueries({ queryKey: ['caido-status'] })} disabled={status.isFetching}><RefreshCw className="h-4 w-4" aria-hidden /> Check again</Button>
            <Button onClick={() => clear.mutate()}>Forget token</Button>
          </>
        )}
        <Button tone="primary" disabled={!ready || sync.isPending} onClick={() => sync.mutate()}><RefreshCw className="h-4 w-4" aria-hidden /> Sync now</Button>
        <label className="inline-flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={!ready} checked={st?.watch ?? false} onChange={(e) => watch.mutate(e.target.checked)} /> Keep syncing (every 15 s)
        </label>
        <Button disabled={!ready || sync.isPending || Boolean(st?.running) || skip.isPending} onClick={() => skip.mutate()} title="What Caido already holds is not read; new requests are">Skip older history</Button>
      </div>
      {st?.running && <p className="mt-2 text-sm text-dim" role="status">Reading Caido&apos;s history: {st.running.read.toLocaleString()} requests read, {st.running.kept.toLocaleString()} kept so far…</p>}
      {skip.isSuccess && <p className="mt-2 text-sm text-dim" role="status">Older history skipped. Browse again, then sync.</p>}
      {sync.data && <p className="mt-2 text-sm text-dim">Fetched {sync.data.fetched} new requests from Caido; kept {sync.data.summary?.kept ?? 0}, refused {sync.data.summary?.refused.total ?? 0}.{sync.data.tooLarge ? ` ${sync.data.tooLarge} too large or damaged to read.` : ''}</p>}
      <div className="mt-2"><ErrorNote error={save.error ?? skip.error ?? sync.error ?? watch.error ?? clear.error} /></div>
      <p className="mt-3 text-xs text-faint">The token is stored in ScopeLace's data folder with owner-only permissions and is never shown again. Every request still passes this program's scope and redaction. Requests you resend from Caido Replay come back with the next sync and show up in Back from Proxy.</p>
    </Wrap>
  );
}

function Wrap({ bare, children }: { bare: boolean; children: React.ReactNode }) {
  return bare ? <div>{children}</div> : <Panel title="Live from Caido (read-only)" className="mt-6">{children}</Panel>;
}

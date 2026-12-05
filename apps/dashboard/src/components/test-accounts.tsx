import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Star, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { sessionValuesApi, type TestAccount, testAccountsApi } from '../lib/api';
import { Button, cn, ErrorNote } from './ui';

/*
 * Your own test users' sessions, pasted once per program. They fill what a
 * request still has masked, and let you open the same request as another
 * user in one click. ScopeLace keeps them in a private file, never in the
 * database, backups or shared files, and shows only their shape.
 */

export function useTestAccounts(programId?: string) {
  return useQuery({ queryKey: ['test-accounts', programId], queryFn: () => testAccountsApi.list(programId!), enabled: !!programId });
}

/** The per-program switch, on unless turned off, that keeps real values for your own views and proxy. */
export function KeepSessionValues({ programId }: { programId: string }) {
  const qc = useQueryClient();
  const key = ['session-values', programId];
  const state = useQuery({ queryKey: key, queryFn: () => sessionValuesApi.get(programId) });
  const done = (v: { enabled: boolean; kept: number }) => {
    qc.setQueryData(key, v);
    void qc.invalidateQueries({ queryKey: ['real-values', programId] });
  };
  const set = useMutation({ mutationFn: (on: boolean) => sessionValuesApi.set(programId, on), onSuccess: done });
  const clear = useMutation({ mutationFn: () => sessionValuesApi.clear(programId), onSuccess: done });
  if (!state.data) return null;
  const { enabled, kept } = state.data;
  return (
    <div className="space-y-1 text-[11px] text-faint">
      <label className="flex items-start gap-2 text-xs text-dim">
        <input type="checkbox" className="mt-0.5" checked={enabled} disabled={set.isPending} onChange={(e) => set.mutate(e.target.checked)} />
        <span>Keep real session values, so I see them and requests open in my proxy ready to send</span>
      </label>
      <p>
        {enabled
          ? `${kept} value${kept === 1 ? '' : 's'} kept in a file on this computer (not encrypted). Reports, exports, backups and AI still see only masked values. Import a file again to cover requests captured before.`
          : 'Off: cookies and tokens are only kept masked. Switching on covers requests captured from then on.'}
        {enabled && kept > 0 && <button type="button" onClick={() => clear.mutate()} className="ml-2 text-accent hover:underline">Delete kept values</button>}
      </p>
      <ErrorNote error={set.error ?? clear.error} />
    </div>
  );
}

export function TestAccountsManager({ programId, onClose }: { programId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const list = useTestAccounts(programId);
  const [name, setName] = useState('');
  const [session, setSession] = useState('');
  const [editing, setEditing] = useState<TestAccount | null>(null);
  const done = () => {
    void qc.invalidateQueries({ queryKey: ['test-accounts', programId] });
    setName('');
    setSession('');
    setEditing(null);
  };
  const save = useMutation({ mutationFn: () => testAccountsApi.save(programId, { ...(editing && { id: editing.id }), name, ...(session.trim() && { session }) }), onSuccess: done });
  const star = useMutation({ mutationFn: (a: TestAccount) => testAccountsApi.save(programId, { id: a.id, name: a.name, isDefault: true }), onSuccess: done });
  const remove = useMutation({ mutationFn: (id: string) => testAccountsApi.remove(programId, id), onSuccess: done });
  return (
    <section aria-label="Test accounts" className="space-y-3 rounded-lg border border-line bg-raised p-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-medium text-ink">Test accounts</h3>
          <p className="text-xs text-dim">Your own test users' sessions. The starred one fills masked values; pick any other to open a request as that user.</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close test accounts" className="rounded p-1 text-faint hover:text-ink"><X className="h-4 w-4" aria-hidden /></button>
      </div>
      {!!list.data?.length && (
        <ul className="divide-y divide-line rounded-md border border-line bg-panel">
          {list.data.map((a) => (
            <li key={a.id} className="flex items-center gap-2 px-3 py-2 text-xs">
              <button type="button" onClick={() => star.mutate(a)} disabled={a.isDefault} aria-label={a.isDefault ? `${a.name} fills masked values` : `Use ${a.name} to fill masked values`} title={a.isDefault ? 'Fills masked values' : 'Use this one to fill masked values'} className={cn('rounded p-0.5', a.isDefault ? 'text-warn' : 'text-faint hover:text-ink')}>
                <Star className={cn('h-3.5 w-3.5', a.isDefault && 'fill-current')} aria-hidden />
              </button>
              <span className="font-medium text-ink">{a.name}</span>
              <span className="min-w-0 flex-1 truncate text-faint">{a.headers.map((h) => `${h.name} (${h.shape})`).join(' · ')}</span>
              <button type="button" onClick={() => { setEditing(a); setName(a.name); setSession(''); }} className="text-accent hover:underline">Replace session</button>
              <button type="button" onClick={() => remove.mutate(a.id)} aria-label={`Remove ${a.name}`} className="rounded p-0.5 text-faint hover:text-bad"><Trash2 className="h-3.5 w-3.5" aria-hidden /></button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs text-dim" htmlFor="ta-name">{editing ? `New session for ${editing.name}` : 'Add an account'}</label>
          <input id="ta-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="alice, admin, viewer" maxLength={40} className="w-44 rounded-md border border-line bg-base px-2 py-1 text-xs text-ink" />
          {editing && <button type="button" onClick={done} className="text-xs text-faint hover:text-ink">Cancel</button>}
        </div>
        <textarea aria-label="Session to paste" value={session} onChange={(e) => setSession(e.target.value)} rows={3} spellCheck={false} placeholder="Paste a request copied from your proxy while signed in as this user, or just its Cookie / Authorization lines. Only session headers are kept." className="w-full rounded-md border border-line bg-base p-2 font-mono text-[11px] text-ink" />
        <div className="flex items-center gap-2">
          <Button type="submit" tone="primary" disabled={!name.trim() || (!editing && !session.trim()) || save.isPending}><KeyRound className="h-4 w-4" aria-hidden /> {editing ? 'Save' : 'Add account'}</Button>
          <span className="text-[11px] text-faint">Kept in a private file on this computer: never in backups, shares or team files, never shown here.</span>
        </div>
      </form>
      <ErrorNote error={save.error ?? remove.error ?? star.error} />
    </section>
  );
}

import { ShieldCheck } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { authApi, setStepUpHandler } from '../lib/api';
import { Button } from './ui';

/**
 * The step-up dialog. Any API call that needs a fresh password confirmation
 * opens it, names the action, and continues the call once the password is
 * confirmed (valid five minutes for this browser session).
 */
export function StepUpHost() {
  const [pending, setPending] = useState<{ action: string; resolve: (ok: boolean) => void } | null>(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [caps, setCaps] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    setStepUpHandler((action) => new Promise<boolean>((resolve) => setPending({ action, resolve })));
    return () => setStepUpHandler(null);
  }, []);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (pending && !d.open) d.showModal();
    if (!pending && d.open) d.close();
  }, [pending]);

  const finish = (ok: boolean) => {
    pending?.resolve(ok);
    setPending(null);
    setPassword('');
    setError(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!pending) return;
    setBusy(true);
    try {
      await authApi.stepUp(password, pending.action);
      finish(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        finish(false);
      }}
      className="m-auto w-full max-w-md border border-line bg-panel p-0 text-ink backdrop:bg-black/60"
      aria-label="Confirm your password"
    >
      <form onSubmit={submit} className="p-6">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="h-5 w-5 text-accent" aria-hidden />
          <h2 className="font-mono text-sm font-semibold tracking-[0.18em]">CONFIRM IT'S YOU</h2>
        </div>
        <p className="mt-3 text-sm text-dim">
          Enter your password to <span className="text-ink">{pending?.action}</span>. Sensitive actions then stay unlocked for five minutes in this browser.
        </p>
        <label className="mt-4 block text-sm text-dim">
          Password
          <input
            type="password"
            autoFocus
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onKeyUp={(e) => setCaps(e.getModifierState('CapsLock'))}
            onKeyDown={(e) => setCaps(e.getModifierState('CapsLock'))}
            className="mt-1 w-full rounded-md border border-line bg-raised px-3 py-2 font-mono text-ink"
          />
        </label>
        {caps && <p role="status" className="mt-1 text-xs text-warn">Caps Lock is on.</p>}
        {error && (
          <p role="alert" className="mt-3 text-sm text-bad">
            {error}
          </p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" onClick={() => finish(false)}>
            Cancel
          </Button>
          <Button type="submit" tone="primary" disabled={!password || busy}>
            {busy ? 'Checking…' : 'Confirm'}
          </Button>
        </div>
      </form>
    </dialog>
  );
}

import { useMutation } from '@tanstack/react-query';
import { systemApi } from '../lib/api';
import { Button, ErrorNote, Panel } from './ui';

/** Is there a newer ScopeLace? Asked only when you press the button. */
export function UpdatePanel() {
  const check = useMutation({ mutationFn: systemApi.checkUpdate });
  const r = check.data;
  return (
    <Panel title="Updates">
      <p className="text-sm text-dim">Pressing the button asks GitHub for the newest release. ScopeLace never checks by itself, and nothing about your data is sent.</p>
      <Button className="mt-3" onClick={() => check.mutate()} disabled={check.isPending}>{check.isPending ? 'Asking GitHub…' : 'Check for updates'}</Button>
      {r && (
        <p role="status" className="mt-2 text-sm text-ink">
          {r.newer ? <>Version {r.latest} is available; you have {r.current}. <a className="text-accent underline" href={r.page} target="_blank" rel="noreferrer">See the release</a>, stop ScopeLace, then run the install line again. Your data stays.</> : r.latest ? `You have ${r.current}; the newest release is ${r.latest}.` : 'No release is published yet.'}
        </p>
      )}
      <ErrorNote error={check.error} />
    </Panel>
  );
}

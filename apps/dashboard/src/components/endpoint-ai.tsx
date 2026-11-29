import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, Clipboard, Send, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { aiApi, type AiTask, claudeApi } from '../lib/api';
import { HypothesisCard } from './hypothesis-card';
import { Button, cn, ErrorNote, Panel } from './ui';

type Mode = 'send' | 'copy';

/**
 * Escalating one endpoint to Claude. Two ways, both behind a password
 * confirmation: send it to the Claude Code CLI on this computer (your own
 * Claude sign-in; the answer comes back as unverified hypotheses), or copy a
 * handoff text and paste it into Claude yourself.
 */
function ClaudeDialog({ programId, endpointId, onClose }: { programId: string; endpointId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<Mode>('send');
  const preview = useQuery({ queryKey: ['claude-preview', endpointId], queryFn: () => claudeApi.preview(programId, endpointId) });
  const handoff = useQuery({ queryKey: ['handoff', endpointId], queryFn: () => aiApi.handoffPreview(programId, endpointId), enabled: mode === 'copy' });
  const copy = useMutation({
    mutationFn: async () => {
      const r = await aiApi.handoffCopy(programId, endpointId);
      await navigator.clipboard.writeText(r.markdown);
    },
  });
  const send = useMutation({
    mutationFn: () => claudeApi.send(programId, endpointId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['program', programId] }),
  });
  const available = Boolean(preview.data?.version);

  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/60 p-6" role="dialog" aria-modal="true" aria-label="Escalate to Claude">
      <div className="hud flex max-h-full w-full max-w-3xl flex-col !bg-panel">
        <header className="border-b border-line px-5 py-3">
          <h2 className="flex items-center gap-2 font-semibold">
            <Sparkles className="h-4 w-4 text-accent" aria-hidden /> Escalate to Claude
          </h2>
          <div className="mt-3 flex gap-2" role="tablist">
            {(['send', 'copy'] as Mode[]).map((m) => (
              <button
                key={m}
                role="tab"
                aria-selected={mode === m}
                onClick={() => setMode(m)}
                className={cn('rounded-md border px-3 py-1 text-sm', mode === m ? 'border-accent/60 bg-accent/10 text-ink' : 'border-line text-dim')}
              >
                {m === 'send' ? 'Send to Claude Code' : 'Copy and paste myself'}
              </button>
            ))}
          </div>
          <p className="mt-3 text-sm text-dim">
            {mode === 'send'
              ? 'ScopeLace runs the Claude Code CLI on this computer with your own Claude sign-in. Claude gets the text below and nothing else: no tools, no files, no web. Its answer comes back as unverified hypotheses.'
              : 'ScopeLace sends nothing. Copy the redacted text below and paste it into Claude yourself.'}{' '}
            You will be asked for your password first; the action is recorded in the audit log.
          </p>
        </header>

        {mode === 'send' && !available && preview.data && (
          <div role="note" className="mx-5 mt-4 rounded-md border border-warn/50 bg-warn/10 px-3 py-2 text-sm">
            Claude Code is not available: {preview.data.error}. Install the Claude Code CLI (<code className="font-mono">curl -fsSL https://claude.ai/install.sh | bash</code> on macOS and Linux), run <code className="font-mono">claude</code> once to sign in, then reopen this window.
          </div>
        )}
        {mode === 'send' && preview.data?.warning && (
          <div role="note" className="mx-5 mt-4 rounded-md border border-warn/50 bg-warn/10 px-3 py-2 text-sm">{preview.data.warning}</div>
        )}

        <pre className="m-5 flex-1 overflow-auto rounded-md bg-raised p-3 font-mono text-xs whitespace-pre-wrap" aria-label="Exactly what will be shared">
          {mode === 'send' ? (preview.data?.prompt ?? 'Preparing…') : (handoff.data?.markdown ?? 'Preparing…')}
        </pre>

        <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3">
          <span className="mr-auto font-mono text-xs text-faint">
            {mode === 'send' && preview.data && `${preview.data.chars} characters · ${available ? `claude ${preview.data.version}` : 'not installed'}`}
          </span>
          <ErrorNote error={mode === 'send' ? send.error : copy.error} />
          {mode === 'send' && send.isSuccess && <span className="text-sm text-good">Sent to Claude Code. Results appear here and in Findings.</span>}
          {mode === 'copy' && copy.isSuccess && <span className="text-sm text-good">Copied and recorded.</span>}
          <Button onClick={onClose}>Close</Button>
          {mode === 'send' ? (
            <Button tone="primary" disabled={!available || send.isPending || send.isSuccess} onClick={() => send.mutate()}>
              <Send className="h-4 w-4" aria-hidden /> I reviewed it: send
            </Button>
          ) : (
            <Button tone="primary" disabled={!handoff.data || copy.isPending} onClick={() => copy.mutate()}>
              <Clipboard className="h-4 w-4" aria-hidden /> I reviewed it: copy
            </Button>
          )}
        </footer>
      </div>
    </div>
  );
}

export function EndpointAi({ programId, endpointId }: { programId: string; endpointId: string }) {
  const qc = useQueryClient();
  const [claude, setClaude] = useState(false);
  const hyps = useQuery({ queryKey: ['program', programId, 'hypotheses'], queryFn: () => aiApi.hypotheses(programId) });
  const run = useMutation({
    mutationFn: (task: AiTask) => aiApi.enqueue(programId, task, [endpointId]),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['program', programId] }),
  });
  const mine = (hyps.data ?? []).filter((h) => h.endpointId === endpointId);

  return (
    <Panel
      title="AI analysis and hypotheses"
      className="mt-4"
      action={
        <div className="flex flex-wrap gap-2">
          <Button disabled={run.isPending} onClick={() => run.mutate('triage')}><Bot className="h-4 w-4" aria-hidden /> Triage</Button>
          <Button disabled={run.isPending} onClick={() => run.mutate('deep')}>Deep analysis</Button>
          <Button disabled={run.isPending} onClick={() => run.mutate('second-opinion')}>Second opinion</Button>
          <Button onClick={() => setClaude(true)}><Sparkles className="h-4 w-4" aria-hidden /> Escalate to Claude</Button>
        </div>
      }
    >
      <ErrorNote error={run.error} />
      {run.data && <p className="mb-3 text-sm text-dim">Queued on {run.data.model}: {run.data.reason}. Results appear here and in Findings.</p>}
      <div className="space-y-3">
        {mine.length === 0 && <p className="text-sm text-dim">No hypotheses for this endpoint yet.</p>}
        {mine.map((h) => <HypothesisCard key={h.id} h={h} programId={programId} showEndpoint={false} />)}
      </div>
      {claude && <ClaudeDialog programId={programId} endpointId={endpointId} onClose={() => setClaude(false)} />}
    </Panel>
  );
}

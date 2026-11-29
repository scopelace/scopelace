import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { aiApi, type AiStatus, type ModelServer } from '../lib/api';
import { Button, ErrorNote, Panel } from './ui';

/*
 * Bring your own local model server: Ollama, or anything that speaks the
 * OpenAI-compatible API on this computer, and which model does which job.
 * Test lists what the server offers before anything is saved; saving asks
 * for the password, because this is where redacted traffic goes.
 */

const PRESETS: { id: string; label: string; api: ModelServer['api']; url: string }[] = [
  { id: 'ollama', label: 'Ollama', api: 'ollama', url: 'http://127.0.0.1:11434' },
  { id: 'lmstudio', label: 'LM Studio', api: 'openai', url: 'http://127.0.0.1:1234' },
  { id: 'llamacpp', label: 'llama.cpp server', api: 'openai', url: 'http://127.0.0.1:8080' },
  { id: 'vllm', label: 'vLLM', api: 'openai', url: 'http://127.0.0.1:8000' },
  { id: 'jan', label: 'Jan', api: 'openai', url: 'http://127.0.0.1:1337' },
  { id: 'other', label: 'Other (OpenAI-compatible)', api: 'openai', url: 'http://127.0.0.1:' },
];
const JOBS: { key: keyof ModelServer['models']; label: string; hint: string }[] = [
  { key: 'triage', label: 'Quick look', hint: 'Every new endpoint, request questions, rule drafts. A small fast model.' },
  { key: 'deep', label: 'Careful look', hint: 'Endpoints with high-severity matches. The largest model you can run.' },
  { key: 'secondOpinion', label: 'Second opinion', hint: 'Optional: a different model that checks the first.' },
];
const INPUT = 'w-full rounded-md border border-line bg-raised px-2.5 py-1.5 font-mono text-sm text-ink';

const presetOf = (api: ModelServer['api'], url: string) => PRESETS.find((p) => p.api === api && p.url === url)?.id ?? (api === 'ollama' ? 'ollama' : 'other');

export function ModelServerPanel({ status }: { status: AiStatus | undefined }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<ModelServer | null>(null);
  const [offered, setOffered] = useState<string[] | null>(null);
  // Typed key, or null = leave the saved one as it is; '' = remove it.
  const [key, setKey] = useState<string | null>(null);
  useEffect(() => {
    if (status && !draft) {
      const m = Object.fromEntries(status.roles.map((r) => [r.role === 'second-opinion' ? 'secondOpinion' : r.role, r.model])) as ModelServer['models'];
      setDraft({ api: status.ollama.api ?? 'ollama', url: status.ollama.url, models: m });
      setOffered(status.installed);
    }
  }, [status, draft]);
  const test = useMutation({ mutationFn: () => aiApi.testServer(draft!.api, draft!.url, key ?? undefined), onSuccess: (r) => setOffered(r.ok ? r.models : null) });
  const save = useMutation({ mutationFn: () => aiApi.setServer({ ...draft!, ...(key !== null && { apiKey: key }) }), onSuccess: () => { setKey(null); void qc.invalidateQueries({ queryKey: ['ai-status'] }); } });
  if (!draft) return <Panel title="Your model server"><p className="text-sm text-dim">Loading…</p></Panel>;

  const preset = presetOf(draft.api, draft.url);
  const choices = [...new Set([...(offered ?? []), ...Object.values(draft.models)])];
  return (
    <Panel title="Your model server" className="lg:col-span-2">
      <div className="grid gap-3 sm:grid-cols-[14rem_1fr_auto] sm:items-end">
        <label className="block text-xs text-dim">
          Server
          <select
            aria-label="Model server"
            className={`${INPUT} mt-1 font-sans`}
            value={preset}
            onChange={(e) => {
              const p = PRESETS.find((x) => x.id === e.target.value)!;
              setDraft({ ...draft, api: p.api, url: p.url });
              setOffered(null);
            }}
          >
            {PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label>
        <label className="block text-xs text-dim">
          Address on this computer
          <input aria-label="Model server address" className={`${INPUT} mt-1`} value={draft.url} onChange={(e) => { setDraft({ ...draft, url: e.target.value }); setOffered(null); }} />
        </label>
        <Button disabled={test.isPending} onClick={() => test.mutate()}>{test.isPending ? 'Testing…' : 'Test connection'}</Button>
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="block min-w-64 flex-1 text-xs text-dim">
          API key <span className="text-faint">(only if your server asks for one: vLLM --api-key, LM Studio with a key, a proxy in front of Ollama)</span>
          <input aria-label="Model server API key" type="password" autoComplete="off" className={`${INPUT} mt-1`} value={key ?? ''} onChange={(e) => setKey(e.target.value)} placeholder={status?.ollama.hasKey ? 'A key is saved: type to replace it' : 'No key'} />
        </label>
        {status?.ollama.hasKey && key === null && <Button size="sm" tone="ghost" onClick={() => setKey('')}>Remove the saved key</Button>}
        {key === '' && status?.ollama.hasKey && <span className="text-xs text-warn">The key is removed when you save.</span>}
      </div>
      <p className="mt-1.5 text-xs" role="status">
        {test.data ? (
          test.data.ok ? <span className="text-good">Reachable: {test.data.models.length} model{test.data.models.length === 1 ? '' : 's'} offered.</span> : <span className="text-bad">Not reachable: {test.data.error}</span>
        ) : status ? (
          <span className={status.ollama.reachable ? 'text-good' : 'text-warn'}>{status.ollama.reachable ? `In use and reachable at ${status.ollama.url}.` : `In use but not reachable at ${status.ollama.url}${status.ollama.error ? `: ${status.ollama.error}` : ''}.`}</span>
        ) : null}
      </p>
      <ErrorNote error={test.error} />

      <table className="mt-3 w-full text-sm">
        <thead className="text-left text-xs text-dim"><tr><th className="pb-2 font-normal">Job</th><th className="pb-2 font-normal">Model</th></tr></thead>
        <tbody>
          {JOBS.map((j) => (
            <tr key={j.key} className="border-t border-line align-top">
              <td className="py-2 pr-3">
                <div className="text-ink">{j.label}</div>
                <div className="text-xs text-faint">{j.hint}</div>
              </td>
              <td className="py-2">
                <input
                  aria-label={`Model for ${j.label}`}
                  list="offered-models"
                  className={INPUT}
                  value={draft.models[j.key]}
                  onChange={(e) => setDraft({ ...draft, models: { ...draft.models, [j.key]: e.target.value } })}
                />
                {offered && draft.models[j.key] && draft.models[j.key] !== 'auto' && !offered.includes(draft.models[j.key]) && (
                  <div className="mt-0.5 text-xs text-warn">Not offered by this server: jobs fall back to another model.</div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <datalist id="offered-models">{choices.map((m) => <option key={m} value={m} />)}{draft.api === 'openai' && <option value="auto" />}</datalist>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button tone="primary" disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Save'}</Button>
        {save.isSuccess && <span className="text-xs text-good">Saved. New jobs use it now.</span>}
        <span className="text-xs text-faint">Only addresses on this computer are accepted. The key is stored in the data folder for your user only, sent only to this server, and never shown again. Saving asks for your password. One large model runs at a time.</span>
      </div>
      <ErrorNote error={save.error} />
    </Panel>
  );
}

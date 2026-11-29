import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Cloud, CloudOff, ShieldAlert, Trash2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { type CloudPresetId, cloudApi } from '../lib/api';
import { Button, cn, ErrorNote, Panel } from './ui';

/*
 * Settings → AI → Cloud models: the providers you added (never their keys),
 * where each one sends, this month's spend against your limit, and your
 * organisation's policy when one is in place. Adding a provider sends
 * nothing: a program has to be switched to it, with your password.
 */

const INPUT = 'mt-1 w-full rounded-md border border-line bg-raised px-2.5 py-1.5 text-sm text-ink';
const usd = (n: number) => `$${n < 1 ? n.toFixed(3) : n.toFixed(2)}`;

export function CloudModelsPanel({ className }: { className?: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['cloud-models'], queryFn: cloudApi.overview });
  const done = () => void qc.invalidateQueries({ queryKey: ['cloud-models'] }).then(() => qc.invalidateQueries({ queryKey: ['system'] }));
  const [adding, setAdding] = useState(false);
  const [tested, setTested] = useState<Record<string, string>>({});
  const remove = useMutation({ mutationFn: cloudApi.remove, onSuccess: done });
  const test = useMutation({
    mutationFn: cloudApi.test,
    onSuccess: (r, id) => setTested((t) => ({ ...t, [id]: r.ok ? `Works · ${r.latencyMs} ms` : r.error })),
  });
  const [limit, setLimit] = useState('');
  const saveLimit = useMutation({ mutationFn: (v: number | null) => cloudApi.limit(v), onSuccess: () => { setLimit(''); done(); } });
  const o = q.data;
  const off = o?.policy.cloudModels === 'off';

  return (
    <Panel title="Cloud models (optional)" className={className ?? ""} action={<Cloud className="h-4 w-4 text-dim" aria-hidden />}>
      <p className="text-sm text-dim">
        Off unless you switch a program to one. Then only the jobs you pick for that program go out, with secrets masked, and every call is in the audit log.
        Your local model keeps doing everything else.
      </p>
      {o?.policy.source && (
        <p role="note" className="mt-2 flex items-start gap-2 rounded-md border border-warn/40 bg-warn/10 px-2.5 py-1.5 text-xs text-ink">
          <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" aria-hidden />
          <span>
            {off ? 'Your organisation’s policy switches cloud models off.' : `Your organisation’s policy${o.policy.allowedProviders ? ` allows only ${o.policy.allowedProviders.join(', ')}` : ''}${o.policy.maxMonthlyUsd !== null ? `${o.policy.allowedProviders ? ', and' : ''} caps spending at ${usd(o.policy.maxMonthlyUsd)} a month` : ''}.`}
            <span className="block text-faint">{o.policy.source}</span>
          </span>
        </p>
      )}
      {o && (
        <ul className="mt-3 space-y-2" aria-label="Cloud model providers">
          {o.providers.length === 0 && <li className="flex items-center gap-2 text-sm text-dim"><CloudOff className="h-4 w-4 text-good" aria-hidden /> No provider added: nothing can be sent.</li>}
          {o.providers.map((p) => (
            <li key={p.id} className={cn('rounded-lg border px-3 py-2 text-sm', p.blocked ? 'border-line opacity-60' : 'border-line')}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-ink">{p.label}</span>
                <span className="font-mono text-xs text-dim">{p.model}</span>
                <span className="rounded border border-warn/40 bg-warn/10 px-1.5 text-[11px] text-warn">sends to {p.where}</span>
                <span className="ml-auto flex items-center gap-2">
                  <button type="button" disabled={test.isPending || Boolean(p.blocked)} onClick={() => test.mutate(p.id)} className="text-xs text-accent hover:underline disabled:opacity-50" title="A one-line request with no program data">Test</button>
                  <button type="button" disabled={remove.isPending} onClick={() => remove.mutate(p.id)} aria-label={`Remove ${p.label}`} className="text-faint hover:text-bad"><Trash2 className="h-3.5 w-3.5" /></button>
                </span>
              </div>
              <div className="mt-0.5 text-xs text-faint">
                {p.hasKey ? 'Key saved (never shown again)' : p.preset === 'bedrock' ? 'Your AWS credentials' : p.preset === 'vertex' ? 'Your Google Cloud sign-in' : 'No key'}
                {' · '}{p.price ? `${usd(p.price.in)} in / ${usd(p.price.out)} out per million tokens` : 'price not set: calls are counted, not costed'}
                {p.blocked && <span className="text-warn"> · {p.blocked}</span>}
              </div>
              {tested[p.id] && <div className={cn('mt-0.5 text-xs', tested[p.id]!.startsWith('Works') ? 'text-good' : 'text-bad')}>{tested[p.id]}</div>}
            </li>
          ))}
        </ul>
      )}
      {o && !off && (adding ? <AddProvider onDone={() => { setAdding(false); done(); }} /> : <Button className="mt-3" onClick={() => setAdding(true)} disabled={!o.presets.length}>Add a provider</Button>)}
      {o && (
        <div className="mt-4 border-t border-line pt-3 text-sm">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-ink">This month ({o.spend.month}): <b>{usd(o.spend.usd)}</b>{o.effectiveLimitUsd !== null && <span className="text-dim"> of {usd(o.effectiveLimitUsd)}</span>}</span>
            <span className="text-xs text-dim">{o.spend.calls} call{o.spend.calls === 1 ? '' : 's'} · {o.spend.inTokens.toLocaleString()} tokens in, {o.spend.outTokens.toLocaleString()} out{o.spend.unpriced ? ` · ${o.spend.unpriced} without a price` : ''}</span>
          </div>
          {o.effectiveLimitUsd !== null && (
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-raised" aria-hidden><div className={cn('h-full', o.spend.usd >= o.effectiveLimitUsd ? 'bg-bad' : 'bg-accent')} style={{ width: `${Math.min(100, (o.spend.usd / Math.max(o.effectiveLimitUsd, 0.0001)) * 100)}%` }} /></div>
          )}
          <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); saveLimit.mutate(limit.trim() === '' ? null : Number(limit)); }}>
            <label className="text-xs text-dim">Monthly limit (USD; empty for none)
              <input className={cn(INPUT, 'w-40')} inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder={o.monthlyLimitUsd === null ? 'none' : String(o.monthlyLimitUsd)} aria-label="Monthly limit in US dollars" />
            </label>
            <Button size="sm" type="submit" disabled={saveLimit.isPending}>Save limit</Button>
            <span className="text-xs text-faint">Calls stop once it is reached.</span>
          </form>
        </div>
      )}
      <ErrorNote error={q.error ?? remove.error ?? test.error ?? saveLimit.error} />
    </Panel>
  );
}

function AddProvider({ onDone }: { onDone: () => void }) {
  const q = useQuery({ queryKey: ['cloud-models'], queryFn: cloudApi.overview });
  const presets = q.data?.presets ?? [];
  const [preset, setPreset] = useState<CloudPresetId | ''>('');
  const P = presets.find((p) => p.id === preset);
  const [f, setF] = useState({ model: '', apiKey: '', region: '', resource: '', project: '', priceIn: '', priceOut: '' });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({
    mutationFn: () => cloudApi.save({ preset, ...Object.fromEntries(Object.entries(f).filter(([, v]) => v.trim() !== '')) }),
    onSuccess: onDone,
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  return (
    <form onSubmit={submit} className="mt-3 space-y-2 rounded-lg border border-line p-3" aria-label="Add a cloud model provider">
      <label className="block text-xs text-dim">Provider
        <select className={INPUT} value={preset} onChange={(e) => { const id = e.target.value as CloudPresetId; setPreset(id); setF({ ...f, model: presets.find((p) => p.id === id)?.defaultModel ?? '' }); }} aria-label="Provider">
          <option value="">Choose…</option>
          <optgroup label="Claude (Anthropic SDK)">{presets.filter((p) => p.connector === 'anthropic').map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</optgroup>
          <optgroup label="OpenAI-style API">{presets.filter((p) => p.connector === 'openai-style').map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</optgroup>
        </select>
      </label>
      {P && (
        <>
          <p className="rounded-md border border-warn/40 bg-warn/10 px-2.5 py-1.5 text-xs text-ink">Sends to: <b>{P.where}</b></p>
          <label className="block text-xs text-dim">Model or deployment<input className={INPUT} value={f.model} onChange={set('model')} aria-label="Model" required /><span className="text-faint">{P.modelHint}</span></label>
          {(P.needs === 'key' || P.needs === 'key+resource' || P.id === 'bedrock') && (
            <label className="block text-xs text-dim">API key{P.id === 'bedrock' && ' (optional: a Bedrock API key instead of your AWS credentials)'}
              <input className={INPUT} type="password" autoComplete="off" value={f.apiKey} onChange={set('apiKey')} aria-label="API key" required={P.needs !== 'aws'} />
              <span className="text-faint">Stored in your data folder, readable by you only, never shown again.</span>
            </label>
          )}
          {P.needs === 'key+resource' && <label className="block text-xs text-dim">Azure resource name<input className={INPUT} value={f.resource} onChange={set('resource')} aria-label="Resource" required /></label>}
          {P.needs === 'aws' && <label className="block text-xs text-dim">AWS region<input className={INPUT} value={f.region} onChange={set('region')} placeholder="us-east-1" aria-label="Region" required /></label>}
          {P.needs === 'gcp' && (
            <>
              <label className="block text-xs text-dim">Google Cloud project ID<input className={INPUT} value={f.project} onChange={set('project')} aria-label="Project" required /></label>
              <label className="block text-xs text-dim">Region<input className={INPUT} value={f.region} onChange={set('region')} placeholder="global" aria-label="Region" /></label>
            </>
          )}
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-xs text-dim">Price in (USD / million tokens)<input className={INPUT} inputMode="decimal" value={f.priceIn} onChange={set('priceIn')} placeholder={P.connector === 'anthropic' ? 'known for Claude' : 'optional'} aria-label="Price in" /></label>
            <label className="block text-xs text-dim">Price out (USD / million tokens)<input className={INPUT} inputMode="decimal" value={f.priceOut} onChange={set('priceOut')} placeholder={P.connector === 'anthropic' ? 'known for Claude' : 'optional'} aria-label="Price out" /></label>
          </div>
        </>
      )}
      <div className="flex gap-2">
        <Button type="submit" tone="primary" size="sm" disabled={!P || save.isPending}>{save.isPending ? 'Saving…' : 'Save provider'}</Button>
        <Button type="button" tone="ghost" size="sm" onClick={onDone}>Cancel</Button>
      </div>
      <p className="text-xs text-faint">Saving sends nothing. Use Test for a one-line check, then switch a program to it in that program's Settings.</p>
      <ErrorNote error={save.error} />
    </form>
  );
}

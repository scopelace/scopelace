import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Cpu, ExternalLink, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { aiApi, type AiStatus, type ModelServer } from '../lib/api';
import { CATALOG, fits, isInstalled, TIERS, tierFor, type CatalogJob, type CatalogModel, type Tier } from '../lib/model-catalog';
import { Chip, CopyButton, ErrorNote, cn } from './ui';

/*
 * The model catalog: which local models suit which job, what each needs in
 * memory, and whether it fits this computer. Installed models can be put on
 * a job in one click (saving asks for the password, like the server panel).
 * Nothing is downloaded from here: the pull command is shown to run yourself.
 */

const JOB_LABEL: Record<CatalogJob, string> = { triage: 'Quick look', deep: 'Careful look', secondOpinion: 'Second opinion' };
const KIND: Record<CatalogModel['kind'], { label: string; className: string }> = {
  security: { label: 'Security', className: 'border-violet/40 bg-violet/10 text-violet' },
  code: { label: 'Code & API', className: 'border-accent/40 bg-accent/10 text-accent' },
  general: { label: 'General', className: 'border-line-hot text-dim' },
};
const FIT = {
  fits: { label: 'Fits this computer', className: 'text-good' },
  tight: { label: 'Tight: close other apps', className: 'text-warn' },
  'too-big': { label: 'Too large for this memory', className: 'text-bad' },
  unknown: { label: 'Memory unknown', className: 'text-faint' },
} as const;

export function ModelCatalog({ status }: { status: AiStatus | undefined }) {
  const qc = useQueryClient();
  const hw = status?.hardware;
  const mine = tierFor(hw?.totalGb);
  const [tier, setTier] = useState<Tier | 'all'>('all');
  const installed = status?.installed ?? [];
  const isOllama = (status?.ollama.api ?? 'ollama') === 'ollama';
  const current = Object.fromEntries((status?.roles ?? []).map((r) => [r.role === 'second-opinion' ? 'secondOpinion' : r.role, r.model])) as ModelServer['models'];
  const use = useMutation({
    mutationFn: ({ job, model }: { job: CatalogJob; model: string }) => aiApi.setServer({ api: status!.ollama.api ?? 'ollama', url: status!.ollama.url, models: { ...current, [job]: model } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['ai-status'] }),
  });
  const shown = CATALOG.filter((m) => tier === 'all' || m.tier === tier);

  return (
    <section aria-label="Model catalog" className="hud px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-ink">Model catalog</h2>
          <p className="text-xs text-faint">Starting candidates by job and memory, with licence and official source. Try them on your own traffic before trusting one.</p>
        </div>
        {hw && (
          <div className="flex items-center gap-2 rounded-lg border border-line bg-raised px-3 py-1.5 text-xs text-dim" aria-label="This computer">
            <Cpu className="h-4 w-4 text-accent" aria-hidden />
            <span>This computer: <b className="font-mono text-ink">{hw.totalGb} GB</b> memory{hw.unifiedMemory ? ', shared with the GPU' : ''} · <span className="font-mono">{hw.freeGb} GB</span> free now</span>
          </div>
        )}
      </div>

      <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-3" role="group" aria-label="Hardware presets">
        {(Object.keys(TIERS) as Tier[]).map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={tier === t}
            onClick={() => setTier(tier === t ? 'all' : t)}
            className={cn('rounded-xl border px-3 py-2.5 text-left transition', tier === t ? 'border-accent/60 bg-accent/10' : 'border-line hover:border-line-hot')}
          >
            <span className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-ink">{TIERS[t].label} <span className="font-mono text-xs text-dim">{TIERS[t].memory}</span></span>
              {mine === t && <span className="rounded-full bg-good/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-good">This computer</span>}
            </span>
            <span className="mt-0.5 block text-xs text-faint">{TIERS[t].advice}</span>
          </button>
        ))}
      </div>
      {hw && !hw.unifiedMemory && <p className="mt-2 text-[11px] text-faint">GPU memory is separate from system memory here and not measured: a model larger than your GPU still runs, on the processor, but slower.</p>}

      <ul className="mt-3 divide-y divide-line">
        {shown.map((m) => {
          const fit = fits(m, hw?.totalGb);
          const have = isInstalled(m, installed);
          return (
            <li key={m.id} className="grid grid-cols-1 gap-3 py-3.5 lg:grid-cols-[minmax(0,1fr)_13rem_19rem] lg:items-center" aria-label={m.name}>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-ink">{m.name}</span>
                  <span className={cn('rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider', KIND[m.kind].className)}>{KIND[m.kind].label}</span>
                  <span className="text-xs text-faint">{m.maker} · {m.params}</span>
                </div>
                <p className="mt-0.5 text-xs text-dim">{m.good}</p>
                <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                  <span className={m.licenceClear ? 'text-faint' : 'text-warn'}>
                    <ShieldCheck className="mr-1 inline h-3 w-3" aria-hidden />Licence: {m.licence}
                  </span>
                  <a href={m.source} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-accent hover:underline">Official page <ExternalLink className="h-3 w-3" aria-hidden /></a>
                </p>
              </div>
              <div className="text-xs">
                <div className="text-dim">Download <span className="font-mono text-ink">~{m.downloadGb} GB</span> · needs <span className="font-mono text-ink">~{m.needGb} GB</span></div>
                <div className={cn('mt-0.5 font-medium', FIT[fit].className)}>{FIT[fit].label}</div>
                <div className="mt-0.5 text-faint">Best for {m.jobs.map((j) => JOB_LABEL[j]).join(', ')}</div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 lg:justify-end">
                {have ? (
                  <>
                    <span className="mr-1 text-xs font-medium text-good">Installed</span>
                    {m.jobs.map((j) => (
                      <Chip key={j} active={current[j] === have} onClick={() => use.mutate({ job: j, model: have })} title={current[j] === have ? `Used for ${JOB_LABEL[j]}` : `Use for ${JOB_LABEL[j]}`}>
                        {current[j] === have ? '✓ ' : ''}{JOB_LABEL[j]}
                      </Chip>
                    ))}
                  </>
                ) : isOllama ? (
                  <span className="flex w-full min-w-0 items-center gap-1.5">
                    <code className="min-w-0 flex-1 truncate rounded-md border border-line bg-raised px-2 py-1 font-mono text-[11px] text-ink" title={`ollama pull ${m.tag}`}>ollama pull {m.tag}</code>
                    <CopyButton text={`ollama pull ${m.tag}`} label="Copy" />
                  </span>
                ) : (
                  <span className="text-xs text-faint">Search “{m.name}” in your model server</span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <ErrorNote error={use.error} />
      <p className="mt-2 border-t border-line pt-2 text-[11px] text-faint">
        Where the model runs: ScopeLace checks that the server address is on this computer, not whether that server passes requests on to a cloud model. Treat a server you did not set up yourself as an unverified route. Uncensored re-uploads and attack-focused models are left out on purpose.
      </p>
    </section>
  );
}

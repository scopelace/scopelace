import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { ModelCatalog } from '../components/model-catalog';
import { ModelScores } from '../components/model-scores';
import { CloudModelsPanel } from '../components/cloud-models-panel';
import { ModelServerPanel } from '../components/model-server-panel';
import { Button, ErrorNote, Method, PageHeader, Panel, Stat, cn } from '../components/ui';
import { aiApi, type AiJob } from '../lib/api';
import { fmtTime } from '../lib/format';

const STATUS_TONE: Record<AiJob['status'], string> = {
  queued: 'text-dim',
  running: 'text-accent',
  done: 'text-good',
  failed: 'text-bad',
  cancelled: 'text-faint',
};

export function AiOps() {
  const { programId = '' } = useParams();
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ['ai-status'], queryFn: aiApi.status, refetchInterval: 10_000 });
  const jobs = useQuery({
    queryKey: ['program', programId, 'ai-jobs'],
    queryFn: () => aiApi.jobs(programId),
    refetchInterval: (q) => (q.state.data?.some((j) => j.status === 'queued' || j.status === 'running') ? 2_000 : false),
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['program', programId] });
    void qc.invalidateQueries({ queryKey: ['ai-status'] });
  };
  const triageAll = useMutation({ mutationFn: () => aiApi.enqueue(programId, 'triage'), onSuccess: refresh });
  const act = useMutation({ mutationFn: ({ id, op }: { id: string; op: 'cancel' | 'retry' }) => (op === 'cancel' ? aiApi.cancel(id) : aiApi.retry(id)), onSuccess: refresh });
  const s = status.data;
  const count = (k: string) => s?.queue[k] ?? 0;

  return (
    <div>
      <PageHeader
        title="AI models"
        subtitle="Your local models: Ollama or any OpenAI-compatible server on this computer, and optionally a cloud model for the programs and jobs you choose. Each job records which model ran and why. Results are ideas until a person verifies them."
        action={
          <Button tone="primary" disabled={!s?.ollama.reachable || triageAll.isPending} onClick={() => triageAll.mutate()}>
            <Bot className="h-4 w-4" aria-hidden /> Triage all endpoints
          </Button>
        }
      />
      <ErrorNote error={triageAll.error ?? act.error} />
      {triageAll.data && <p className="mb-3 text-sm text-dim">Queued {triageAll.data.queued} jobs on {triageAll.data.model}: {triageAll.data.reason}.</p>}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label={s?.ollama.api === 'openai' ? 'Model server' : 'Ollama'} value={s ? (s.ollama.reachable ? 'Online' : 'Offline') : '…'} tone={s?.ollama.reachable ? 'good' : 'bad'} hint={s?.ollama.url} />
        <Stat label="Queued" value={count('queued')} />
        <Stat label="Running" value={count('running')} tone={count('running') ? 'warn' : undefined} />
        <Stat label="Done" value={count('done')} tone="good" />
        <Stat label="Failed" value={count('failed')} tone={count('failed') ? 'bad' : undefined} />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <ModelServerPanel status={s} />
        <CloudModelsPanel className="lg:col-span-2" />
      </div>
      <div className="mt-4"><ModelScores programId={programId} /></div>
      <div className="mt-4"><ModelCatalog status={s} /></div>
      <Panel title="Jobs" className="mt-4">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-dim">
              <tr>
                <th className="pb-2 font-normal">Queued</th><th className="pb-2 font-normal">Task</th><th className="pb-2 font-normal">Endpoint</th>
                <th className="pb-2 font-normal">Model and reason</th><th className="pb-2 font-normal">Status</th><th className="pb-2 text-right font-normal">Latency</th><th />
              </tr>
            </thead>
            <tbody>
              {jobs.data?.map((j) => (
                <tr key={j.id} className="border-t border-line align-top">
                  <td className="whitespace-nowrap py-1.5 pr-2 text-xs text-dim">{fmtTime(j.createdAt)}</td>
                  <td className="text-xs">{j.task}</td>
                  <td className="pr-2">
                    <Link className="flex items-center gap-1.5 hover:text-accent" to={`/p/${programId}/endpoints/${j.endpointId}`}>
                      <Method m={j.endpoint.method} /> <span className="font-mono text-xs">{j.endpoint.pathTemplate}</span>
                    </Link>
                  </td>
                  <td className="pr-2 text-xs"><div className="font-mono">{j.model}</div><div className="text-faint">{j.reason}</div></td>
                  <td className={cn('text-xs font-semibold', STATUS_TONE[j.status])}>
                    {j.status}
                    {j.error && <div className="max-w-xs truncate font-normal text-bad" title={j.error}>{j.error}</div>}
                  </td>
                  <td className="text-right text-xs tabular-nums text-dim">{j.latencyMs ? `${(j.latencyMs / 1000).toFixed(1)} s` : ''}</td>
                  <td className="pl-2 text-right">
                    {(j.status === 'queued' || j.status === 'running') && <Button className="px-2 py-0.5 text-xs" onClick={() => act.mutate({ id: j.id, op: 'cancel' })}>Cancel</Button>}
                    {(j.status === 'failed' || j.status === 'cancelled') && <Button className="px-2 py-0.5 text-xs" onClick={() => act.mutate({ id: j.id, op: 'retry' })}>Retry</Button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {jobs.data?.length === 0 && <p className="text-sm text-dim">No jobs yet.</p>}
        </div>
      </Panel>
    </div>
  );
}

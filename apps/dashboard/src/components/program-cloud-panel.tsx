import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Cloud, CloudOff } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { CLOUD_JOB_LABEL, type CloudJob, cloudApi } from '../lib/api';
import { RedactedText } from './redacted-text';
import { Button, cn, ErrorNote, Panel } from './ui';

/*
 * This program's AI: the local model for everything (the default), or some
 * jobs sent to a cloud provider you added. Switching on shows first exactly
 * what would be sent for the newest captured request, then asks for your
 * password.
 */

const JOBS: CloudJob[] = ['review', 'ask', 'triage', 'rules'];

export function ProgramCloudPanel({ programId }: { programId: string }) {
  const qc = useQueryClient();
  const prog = useQuery({ queryKey: ['program', programId, 'cloud'], queryFn: () => cloudApi.program(programId) });
  const all = useQuery({ queryKey: ['cloud-models'], queryFn: cloudApi.overview });
  const [providerId, setProviderId] = useState('');
  const [jobs, setJobs] = useState<CloudJob[]>(['review', 'ask']);
  const [preview, setPreview] = useState<{ endpoint: string; system: string; user: string } | null | undefined>(undefined);
  const done = () => { setPreview(undefined); void qc.invalidateQueries({ queryKey: ['program', programId] }); void qc.invalidateQueries({ queryKey: ['cloud-models'] }); void qc.invalidateQueries({ queryKey: ['system'] }); };
  const look = useMutation({ mutationFn: () => cloudApi.program(programId, true), onSuccess: (r) => setPreview(r.preview ?? null) });
  const on = useMutation({ mutationFn: () => cloudApi.setProgram(programId, { providerId, jobs, previewSeen: true }), onSuccess: done });
  const off = useMutation({ mutationFn: () => cloudApi.setProgram(programId, { enabled: false }), onSuccess: done });
  const current = prog.data?.current;
  const usable = (all.data?.providers ?? []).filter((p) => !p.blocked);
  const chosen = usable.find((p) => p.id === providerId);

  return (
    <Panel title="AI for this program" action={current ? <Cloud className="h-4 w-4 text-warn" aria-hidden /> : <CloudOff className="h-4 w-4 text-good" aria-hidden />}>
      {current ? (
        <div className="space-y-2 text-sm">
          <p className="rounded-md border border-warn/40 bg-warn/10 px-2.5 py-1.5 text-ink">
            <b>{current.jobs.map((j) => CLOUD_JOB_LABEL[j]).join(', ')}</b> go to <b>{current.provider}</b> ({current.model}), sending masked data to <b>{current.where}</b>. Everything else stays on the local model.
          </p>
          {current.blocked && <p className="text-xs text-bad">{current.blocked}: nothing is sent.</p>}
          <Button size="sm" onClick={() => off.mutate()} disabled={off.isPending}>Use the local model only</Button>
        </div>
      ) : (
        <div className="space-y-3 text-sm">
          <p className="text-dim">Everything runs on your local model; nothing leaves this computer.</p>
          {all.data && usable.length === 0 ? (
            <p className="text-xs text-faint">{all.data.policy.cloudModels === 'off' ? 'Your organisation’s policy switches cloud models off.' : <>To use a cloud model for some jobs, add a provider first in <Link className="text-accent hover:underline" to={`/p/${programId}/ai`}>Rules & tools → AI models</Link>.</>}</p>
          ) : (
            <>
              <label className="block text-xs text-dim">Provider
                <select className="mt-1 w-full rounded-md border border-line bg-raised px-2.5 py-1.5 text-sm text-ink" value={providerId} onChange={(e) => { setProviderId(e.target.value); setPreview(undefined); }} aria-label="Cloud provider for this program">
                  <option value="">Choose…</option>
                  {usable.map((p) => <option key={p.id} value={p.id}>{p.label} · {p.model} · {p.where}</option>)}
                </select>
              </label>
              <fieldset>
                <legend className="text-xs text-dim">Jobs to send</legend>
                <div className="mt-1 grid gap-1 sm:grid-cols-2">
                  {JOBS.map((j) => (
                    <label key={j} className="flex items-center gap-2 text-xs text-ink">
                      <input type="checkbox" checked={jobs.includes(j)} onChange={() => setJobs(jobs.includes(j) ? jobs.filter((x) => x !== j) : [...jobs, j])} />
                      {CLOUD_JOB_LABEL[j]}
                    </label>
                  ))}
                </div>
              </fieldset>
              {chosen && preview === undefined && <Button size="sm" onClick={() => look.mutate()} disabled={look.isPending}>{look.isPending ? 'Preparing…' : 'See what would be sent'}</Button>}
              {preview !== undefined && (
                <div className="space-y-2">
                  <div className="text-xs text-dim">
                    {preview ? <>For example, asking about <span className="font-mono">{preview.endpoint}</span> sends this to <b className="text-ink">{chosen?.where}</b>, exactly:</> : 'No captured request yet: once there is one, a call like it would send the request and response with secrets masked.'}
                  </div>
                  {preview && (
                    <pre className={cn('max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md border border-line bg-raised p-2 font-mono text-[11px] text-dim')} aria-label="What would be sent">
                      <RedactedText text={preview.user} />
                    </pre>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <Button tone="primary" size="sm" disabled={!jobs.length || on.isPending} onClick={() => on.mutate()}>Switch on (asks for your password)</Button>
                    <span className="text-xs text-faint">Calls are logged in the audit log and stop at the monthly limit.</span>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
      <ErrorNote error={prog.error ?? look.error ?? on.error ?? off.error} />
    </Panel>
  );
}

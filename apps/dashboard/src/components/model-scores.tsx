import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FlaskConical } from 'lucide-react';
import { aiApi, api, scoreApi } from '../lib/api';
import { cn, ErrorNote } from './ui';

/*
 * How useful each local model has been here, from your own verdicts: ideas
 * it kept (quotes found in the traffic) and dropped (nothing found), what you
 * marked useful or not, and what you confirmed or ruled out. Counts, not a
 * ranking: a model with few ideas has little to judge it by.
 *
 * In a lab program (one with an answer key), each installed model can also
 * be tested on the lab: it triages the endpoints with known bugs, and the
 * table says how many of those bugs it named.
 */
export function ModelScores({ programId }: { programId: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['ai-model-scores', programId], queryFn: () => aiApi.modelScores(programId) });
  const programs = useQuery({ queryKey: ['programs'], queryFn: api.programs });
  const lab = Boolean(programs.data?.find((p) => p.id === programId)?.lab);
  const status = useQuery({ queryKey: ['ai-status'], queryFn: aiApi.status, enabled: lab });
  const card = useQuery({ queryKey: ['program', programId, 'scorecard'], queryFn: () => scoreApi.card(programId), enabled: lab, retry: false, refetchInterval: 15_000 });
  const test = useMutation({
    mutationFn: (model: string) => aiApi.labTest(programId, model),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['program', programId] });
      void qc.invalidateQueries({ queryKey: ['ai-model-scores'] });
    },
  });
  const bugs = card.data?.bugs ?? [];
  const found = (m: string) => bugs.filter((b) => b.detectedBy.includes(m)).length;
  const scores = q.data ?? [];
  const models = [...new Set([...scores.map((r) => r.model), ...(lab ? status.data?.installed ?? [] : [])])];
  const rowOf = (m: string) => scores.find((r) => r.model === m) ?? { model: m, ideas: 0, useful: 0, notUseful: 0, confirmed: 0, refuted: 0, dropped: 0 };
  return (
    <section aria-label="How useful each model has been" className="hud px-5 py-4">
      <h2 className="text-base font-semibold text-ink">How useful each model has been</h2>
      <p className="text-xs text-faint">
        From your verdicts on its ideas in this program. Ideas whose quotes were not found in the traffic were dropped before you saw them.
        {lab && ' In this lab, Test on the lab has a model look at the endpoints with known bugs; "Lab bugs found" counts the bugs it named.'}
      </p>
      {models.length === 0 ? (
        <p className="mt-3 text-sm text-dim">No model ideas yet. Run a triage, then mark ideas Useful or Not useful on their cards.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-[11px] uppercase tracking-[0.1em] text-faint">
              <tr>
                <th className="pb-2 font-medium">Model</th><th className="pb-2 text-right font-medium">Ideas shown</th><th className="pb-2 text-right font-medium">Dropped, no evidence</th><th className="pb-2 text-right font-medium">Useful</th><th className="pb-2 text-right font-medium">Not useful</th><th className="pb-2 text-right font-medium">Confirmed</th><th className="pb-2 text-right font-medium">Ruled out</th><th className="pb-2 pl-4 font-medium">Useful share</th>
                {lab && <th className="pb-2 pl-4 font-medium">Lab bugs found</th>}
              </tr>
            </thead>
            <tbody>
              {models.map((m) => {
                const r = rowOf(m);
                const judged = r.useful + r.notUseful;
                const share = judged ? Math.round((r.useful / judged) * 100) : null;
                return (
                  <tr key={r.model} className="border-t border-line">
                    <td className="py-2 font-mono text-xs text-ink">{r.model}</td>
                    <td className="py-2 text-right font-mono">{r.ideas}</td>
                    <td className="py-2 text-right font-mono text-dim">{r.dropped}</td>
                    <td className="py-2 text-right font-mono text-good">{r.useful}</td>
                    <td className="py-2 text-right font-mono text-warn">{r.notUseful}</td>
                    <td className="py-2 text-right font-mono">{r.confirmed}</td>
                    <td className="py-2 text-right font-mono text-dim">{r.refuted}</td>
                    <td className="py-2 pl-4">
                      {share === null ? <span className="text-xs text-faint">no verdicts yet</span> : (
                        <span className="flex items-center gap-2">
                          <span className="h-1.5 w-24 overflow-hidden rounded-full bg-raised"><span className={cn('block h-full rounded-full', share >= 50 ? 'bg-good' : 'bg-warn')} style={{ width: `${share}%` }} /></span>
                          <span className="font-mono text-xs text-dim">{share}% of {judged}</span>
                        </span>
                      )}
                    </td>
                    {lab && (
                      <td className="py-2 pl-4">
                        <span className="flex items-center gap-2">
                          {bugs.length > 0 && <span className="font-mono text-xs text-dim">{found(m)} of {bugs.length}</span>}
                          <button type="button" disabled={test.isPending} onClick={() => test.mutate(m)} className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-0.5 text-xs text-accent hover:border-accent disabled:opacity-50" aria-label={`Test ${m} on the lab`}>
                            <FlaskConical className="h-3 w-3" aria-hidden /> Test on the lab
                          </button>
                        </span>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {test.data && <p className="mt-2 text-xs text-dim">Queued {test.data.queued} endpoint{test.data.queued === 1 ? '' : 's'} for {test.data.model}. The count fills in as the jobs finish.</p>}
      {test.error && <ErrorNote error={test.error} />}
    </section>
  );
}

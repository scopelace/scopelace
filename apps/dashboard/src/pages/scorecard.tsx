import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Eye, EyeOff, Minus } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router';
import { Button, Empty, ErrorNote, PageHeader, Panel, Stat, cn } from '../components/ui';
import { ApiError, scoreApi } from '../lib/api';

const Yes = ({ on, label }: { on: boolean; label: string }) =>
  on ? <Check className="h-4 w-4 text-good" aria-label={`${label}: yes`} /> : <Minus className="h-4 w-4 text-faint" aria-label={`${label}: no`} />;
const pct = (n: number | null) => (n === null ? 'n/a' : `${Math.round(n * 100)}%`);

export function ScorecardPage() {
  const { programId = '' } = useParams();
  const qc = useQueryClient();
  const [reveal, setReveal] = useState(false);
  const card = useQuery({ queryKey: ['program', programId, 'scorecard'], queryFn: () => scoreApi.card(programId), retry: false });
  const upload = useMutation({
    mutationFn: async (f: File) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(await f.text());
      } catch {
        throw new Error('The answer key is not valid JSON');
      }
      return scoreApi.setKey(programId, parsed);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['program', programId, 'scorecard'] }),
  });
  const missingKey = card.error instanceof ApiError && card.error.status === 404;
  const c = card.data;

  return (
    <div>
      <PageHeader
        title="Scorecard"
        subtitle="On a target whose bugs are known (a lab answer key, or your private ground truth), measure what traffic, AI and your own verification found."
        action={
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-line bg-raised px-3 py-1.5 text-sm hover:border-accent/50">
            Load answer key
            <input type="file" accept=".json,application/json" className="sr-only" aria-label="Answer key file" onChange={(e) => e.target.files?.[0] && upload.mutate(e.target.files[0])} />
          </label>
        }
      />
      <ErrorNote error={upload.error} />
      {missingKey && <Empty title="No answer key loaded">Use labs/shoplab/answer-key.json for ShopLab or labs/teamboard/answer-key.json for TeamBoard. Try the lab first: the key contains spoilers.</Empty>}
      {c && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Planted bugs" value={c.summary.bugs} hint={c.lab} />
            <Stat label="Endpoints reached" value={`${c.summary.endpointsSeen}/${c.summary.bugs}`} hint="bug endpoints seen in traffic" />
            <Stat label="Detected (recall)" value={pct(c.summary.recall)} hint={`${c.summary.detected} by a matching hypothesis`} tone={c.summary.detected ? 'good' : 'warn'} />
            <Stat label="Confirmed by you" value={c.summary.confirmed} tone={c.summary.confirmed ? 'good' : undefined} />
          </div>
          <Panel
            title="Planted bugs"
            className="mt-4"
            action={<Button className="px-2 py-0.5 text-xs" onClick={() => setReveal(!reveal)}>{reveal ? <EyeOff className="h-3.5 w-3.5" aria-hidden /> : <Eye className="h-3.5 w-3.5" aria-hidden />} {reveal ? 'Hide answers' : 'Reveal answers'}</Button>}
          >
            <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-dim">
                <tr><th className="pb-2 font-normal">Bug</th><th className="pb-2 font-normal">Endpoint</th><th className="pb-2 font-normal">Seen</th><th className="pb-2 font-normal">Detected</th><th className="pb-2 font-normal">Confirmed</th><th className="pb-2 font-normal">Detected by</th></tr>
              </thead>
              <tbody>
                {c.bugs.map((b) => (
                  <tr key={b.id} className="border-t border-line">
                    <td className="py-2 pr-2">
                      <span className="font-mono text-xs text-dim">{b.id}</span>{' '}
                      <span className={cn(!reveal && 'select-none blur-sm')} aria-hidden={!reveal}>{b.title}</span>
                      <div className="text-xs text-faint">{b.class} · {b.severity}</div>
                    </td>
                    <td className={cn('font-mono text-xs', !reveal && 'select-none blur-sm')} aria-hidden={!reveal}>{b.endpoint}</td>
                    <td><Yes on={b.endpointSeen} label="Seen" /></td>
                    <td><Yes on={b.detected} label="Detected" /></td>
                    <td><Yes on={b.confirmed} label="Confirmed" /></td>
                    <td className="text-xs text-dim">{b.detectedBy.join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </Panel>
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <Panel title="Models">
              <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-dim"><tr><th className="pb-2 font-normal">Source</th><th className="pb-2 font-normal">Hypotheses</th><th className="pb-2 font-normal">On a planted bug</th><th className="pb-2 font-normal">Precision</th></tr></thead>
                <tbody>
                  {c.models.map((m) => (
                    <tr key={m.model} className="border-t border-line">
                      <td className="py-1.5 font-mono text-xs">{m.model}</td><td className="tabular-nums">{m.hypotheses}</td><td className="tabular-nums">{m.matched}</td><td className="tabular-nums">{pct(m.precision)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
              {c.models.length === 0 && <p className="text-sm text-dim">No hypotheses yet: run AI triage.</p>}
              <p className="mt-2 text-xs text-faint">Precision here = share of a source's hypotheses that land on a planted bug with matching wording. A rough teaching measure, not a benchmark.</p>
            </Panel>
            <Panel title="Endpoint coverage">
              <p className="text-sm">Found <b className="tabular-nums">{c.coverage.found}</b> of <b className="tabular-nums">{c.coverage.expected}</b> known endpoints.</p>
              {c.coverage.missing.length > 0 && (
                <>
                  <div className="mt-2 text-xs text-dim">Not seen in traffic yet</div>
                  <ul className={cn('mt-1 space-y-0.5 font-mono text-xs', !reveal && 'select-none blur-sm')} aria-hidden={!reveal}>
                    {c.coverage.missing.map((m) => <li key={m}>{m}</li>)}
                  </ul>
                </>
              )}
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}

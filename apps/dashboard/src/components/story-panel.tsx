import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { aiApi, findingsApi, type ImpactStory, type StepEvidence } from '../lib/api';
import { Button, cn, ErrorNote, Panel } from './ui';

/*
 * Impact stories: you put findings in order to show what they allow
 * together. ScopeLace proposes nothing; it labels each step by the evidence
 * behind it, and the story as a whole by its weakest step.
 */

export const EVIDENCE_LABEL: Record<StepEvidence, string> = { demonstrated: 'Demonstrated', confirmed: 'Confirmed by hand', plausible: 'Plausible' };
export const EVIDENCE_TONE: Record<StepEvidence, string> = { demonstrated: 'border-good/50 text-good', confirmed: 'border-warn/50 text-warn', plausible: 'border-line text-faint' };
const VERDICT_TONE: Record<ImpactStory['verdict']['level'], string> = { demonstrated: 'text-good', confirmed: 'text-warn', partly: 'text-warn', plausible: 'text-faint' };

interface Draft { id: string | null; title: string; summary: string; steps: { hypothesisId: string; note: string }[] }
const EMPTY: Draft = { id: null, title: '', summary: '', steps: [] };

function Editor({ programId, draft, onDone }: { programId: string; draft: Draft; onDone: () => void }) {
  const qc = useQueryClient();
  const [d, setD] = useState(draft);
  const hyps = useQuery({ queryKey: ['program', programId, 'hypotheses'], queryFn: () => aiApi.hypotheses(programId) });
  const usable = (hyps.data ?? []).filter((h) => h.status !== 'refuted');
  const byId = new Map(usable.map((h) => [h.id, h]));
  const level = (id: string): StepEvidence => (byId.get(id)?.status === 'confirmed' ? 'confirmed' : 'plausible');
  const save = useMutation({
    mutationFn: () => findingsApi.saveStory(programId, d.id, { title: d.title, summary: d.summary, steps: d.steps }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['program', programId] });
      onDone();
    },
  });
  const move = (i: number, by: number) => {
    const s = [...d.steps];
    const [x] = s.splice(i, 1);
    s.splice(i + by, 0, x!);
    setD({ ...d, steps: s });
  };
  const free = usable.filter((h) => !d.steps.some((s) => s.hypothesisId === h.id));
  return (
    <form
      aria-label="Impact story"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
      className="space-y-2 rounded-lg border border-line bg-raised/40 p-3"
    >
      <input aria-label="Story title" value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} placeholder="What the findings allow together, e.g. Read any order, then take over the account" className="w-full rounded border border-line bg-raised px-2 py-1 text-sm" />
      <textarea aria-label="Story summary" value={d.summary} onChange={(e) => setD({ ...d, summary: e.target.value })} rows={2} placeholder="Optional: the combined impact, in the program's terms" className="w-full rounded border border-line bg-raised px-2 py-1 text-sm" />
      <ol className="space-y-1.5">
        {d.steps.map((s, i) => {
          const h = byId.get(s.hypothesisId);
          return (
            <li key={s.hypothesisId} className="rounded border border-line bg-panel p-2 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs text-faint">{i + 1}.</span>
                <span className={cn('rounded border px-1.5 text-[11px]', EVIDENCE_TONE[level(s.hypothesisId)])} title="Saved stories show Demonstrated when a captured proof is linked">{h?.status === 'confirmed' ? 'Confirmed' : 'Plausible'}</span>
                <span className="min-w-0 flex-1 truncate">{h?.title ?? 'Removed finding'}</span>
                <button type="button" aria-label={`Move step ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)} className="text-faint hover:text-ink disabled:opacity-30"><ArrowUp className="h-3.5 w-3.5" /></button>
                <button type="button" aria-label={`Move step ${i + 1} down`} disabled={i === d.steps.length - 1} onClick={() => move(i, 1)} className="text-faint hover:text-ink disabled:opacity-30"><ArrowDown className="h-3.5 w-3.5" /></button>
                <button type="button" aria-label={`Remove step ${i + 1}`} onClick={() => setD({ ...d, steps: d.steps.filter((_, j) => j !== i) })} className="inline-grid h-6 w-6 shrink-0 place-items-center rounded-md text-faint transition hover:bg-bad/10 hover:text-bad"><X className="h-3.5 w-3.5" /></button>
              </div>
              <input aria-label={`Note for step ${i + 1}`} value={s.note} onChange={(e) => setD({ ...d, steps: d.steps.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)) })} placeholder="How it leads to the next step (what you observed)" className="mt-1 w-full rounded border border-line bg-raised px-2 py-0.5 text-xs" />
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Add a finding as the next step" value="" onChange={(e) => e.target.value && setD({ ...d, steps: [...d.steps, { hypothesisId: e.target.value, note: '' }] })} className="min-w-0 flex-1 rounded border border-line bg-raised px-2 py-1 text-sm">
          <option value="">Add a finding as the next step…</option>
          {free.map((h) => <option key={h.id} value={h.id}>{h.status === 'confirmed' ? '✓ ' : '? '}{h.title} · {h.endpoint.method} {h.endpoint.pathTemplate}</option>)}
        </select>
        <Button type="submit" tone="primary" disabled={save.isPending || d.title.trim().length < 3 || d.steps.length === 0}>Save story</Button>
        <Button type="button" onClick={onDone}>Cancel</Button>
      </div>
      <ErrorNote error={save.error ?? hyps.error} />
    </form>
  );
}

export function StoryPanel({ programId }: { programId: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['program', programId, 'stories'], queryFn: () => findingsApi.stories(programId) });
  const [editing, setEditing] = useState<Draft | null>(null);
  const remove = useMutation({ mutationFn: (id: string) => findingsApi.removeStory(programId, id), onSuccess: () => qc.invalidateQueries({ queryKey: ['program', programId] }) });
  return (
    <Panel
      title="Impact stories"
      action={!editing && <Button className="px-2 py-1 text-xs" onClick={() => setEditing(EMPTY)}><Plus className="h-3.5 w-3.5" aria-hidden /> New story</Button>}
    >
      <p className="mb-2 text-xs text-faint">Put findings in order to show what they allow together. Each step is labelled by its evidence, and the story is only as strong as its weakest step.</p>
      {editing && <Editor programId={programId} draft={editing} onDone={() => setEditing(null)} />}
      {q.data?.length === 0 && !editing && <p className="text-sm text-dim">No stories yet.</p>}
      <ul className="space-y-3">
        {q.data?.map((s) => (
          <li key={s.id} className="rounded-lg border border-line p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{s.title}</span>
              {s.author && <span className="text-[11px] text-violet">by {s.author}</span>}
              <button type="button" className="ml-auto text-xs text-accent hover:underline" onClick={() => setEditing({ id: s.id, title: s.title, summary: s.summary ?? '', steps: s.steps.map((x) => ({ hypothesisId: x.hypothesisId, note: x.note })) })}>Edit</button>
              <button type="button" aria-label={`Remove story ${s.title}`} onClick={() => remove.mutate(s.id)} className="inline-grid h-6 w-6 shrink-0 place-items-center rounded-md text-faint transition hover:bg-bad/10 hover:text-bad"><Trash2 className="h-3.5 w-3.5" /></button>
            </div>
            <p className={cn('mt-0.5 text-xs', VERDICT_TONE[s.verdict.level])}>{s.verdict.text}</p>
            {s.summary && <p className="mt-1 text-sm text-dim">{s.summary}</p>}
            <ol className="mt-2 space-y-1 text-sm">
              {s.steps.map((x) => (
                <li key={x.hypothesisId} className="flex flex-wrap items-baseline gap-2">
                  <span className="font-mono text-xs text-faint">{x.n}.</span>
                  <span className={cn('rounded border px-1.5 text-[11px]', EVIDENCE_TONE[x.evidence])}>{EVIDENCE_LABEL[x.evidence]}</span>
                  <span>{x.title}</span>
                  <code className="font-mono text-xs text-faint">{x.endpoint}</code>
                  {x.note && <span className="w-full pl-6 text-xs text-dim">{x.note}</span>}
                </li>
              ))}
            </ol>
          </li>
        ))}
      </ul>
      <ErrorNote error={q.error ?? remove.error} />
    </Panel>
  );
}

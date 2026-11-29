import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { type FindingStage, findingsApi, type Hypothesis } from '../lib/api';
import { cn, ErrorNote } from './ui';

/*
 * Findings as a board: Ideas → Checking → Confirmed → Reported. Drag a card,
 * or use its arrows. Moving an idea to Confirmed opens it to write how you
 * reproduced it (confirming needs that note). Refuted findings stay in the
 * list view.
 */

const BOARD_COLUMNS: { id: FindingStage; label: string; hint: string }[] = [
  { id: 'idea', label: 'Ideas', hint: 'From the AI, tools, users compared or you; nothing checked yet' },
  { id: 'checking', label: 'Checking', hint: 'You are reproducing it now' },
  { id: 'confirmed', label: 'Confirmed', hint: 'Reproduced by hand, with a note' },
  { id: 'reported', label: 'Reported', hint: 'Submitted to the program' },
];
/** The same stages, as a QA team names them. */
const QA_COLUMNS: typeof BOARD_COLUMNS = [
  { id: 'idea', label: 'To check', hint: 'From the model, tools, users compared or you; not reproduced yet' },
  { id: 'checking', label: 'Checking', hint: 'You are reproducing it now' },
  { id: 'confirmed', label: 'Confirmed', hint: 'Reproduced, with steps, expected and actual' },
  { id: 'reported', label: 'Filed', hint: 'In your tracker: Jira, GitHub, GitLab or Linear' },
];

export const stageOf = (h: Hypothesis): FindingStage | null =>
  h.status === 'refuted' ? null : h.status === 'confirmed' ? (h.reportedAt ? 'reported' : 'confirmed') : h.checkingAt ? 'checking' : 'idea';

const SEV: Record<string, string> = { critical: 'border-bad/50 bg-bad/15 text-bad', high: 'border-bad/40 bg-bad/10 text-bad', medium: 'border-warn/40 bg-warn/10 text-warn', low: 'border-line-hot text-dim', info: 'border-line text-faint' };
const EDGE: Record<FindingStage, string> = { idea: 'bg-accent', checking: 'bg-violet', confirmed: 'bg-good', reported: 'bg-info' };

export function FindingsBoard({ programId, list, classOf, qa = false }: { programId: string; list: Hypothesis[]; classOf: (id: string) => string | undefined; qa?: boolean }) {
  const COLUMNS = qa ? QA_COLUMNS : BOARD_COLUMNS;
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [over, setOver] = useState<FindingStage | null>(null);
  const move = useMutation({
    mutationFn: ({ h, to }: { h: Hypothesis; to: FindingStage }) => findingsApi.stage(programId, h.id, to),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['program', programId, 'hypotheses'] }),
  });
  const go = (h: Hypothesis, to: FindingStage) => {
    const from = stageOf(h);
    if (from === to) return;
    // Crossing into or out of "confirmed" is a decision: it needs the note and happens on the card.
    const decided = (s: FindingStage | null) => s === 'confirmed' || s === 'reported';
    if (decided(from) !== decided(to)) {
      navigate(`/p/${programId}/findings?view=list&open=${h.id}`);
      return;
    }
    move.mutate({ h, to });
  };

  // Columns take room by what they hold: an empty column stays narrow, a
  // full one widens and lays its cards out side by side, so no space sits empty.
  const counts = COLUMNS.map((c) => list.filter((h) => stageOf(h) === c.id).length);
  const tracks = counts.map((n) => (n === 0 ? 'minmax(11rem,0.6fr)' : `minmax(15rem,${Math.min(3, Math.max(1, Math.ceil(n / 4)))}fr)`)).join(' ');
  return (
    <div>
      <div className="grid gap-3 md:grid-cols-2 xl:[grid-template-columns:var(--tracks)]" style={{ ['--tracks' as string]: tracks }}>
        {COLUMNS.map((c, ci) => {
          const cards = list.filter((h) => stageOf(h) === c.id);
          const wide = cards.length > 4;
          return (
            <section
              key={c.id}
              aria-label={c.label}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(c.id);
              }}
              onDragLeave={() => setOver(null)}
              onDrop={(e) => {
                setOver(null);
                const h = list.find((x) => x.id === e.dataTransfer.getData('text/plain'));
                if (h) go(h, c.id);
              }}
              className={cn('relative min-h-40 self-start overflow-hidden rounded-xl border bg-panel p-2.5', over === c.id ? 'border-accent' : 'border-line')}
            >
              <span className={cn('absolute inset-x-0 top-0 h-0.5', EDGE[c.id])} aria-hidden />
              <header className="mb-2.5 px-1 pt-1">
                <div className="flex items-center justify-between text-sm font-semibold text-ink">{c.label}<span className="rounded-full bg-raised px-2 font-mono text-xs text-dim">{cards.length}</span></div>
                <div className="text-[11px] text-faint">{c.hint}</div>
              </header>
              {cards.length === 0 && <div className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-xs text-faint">Drop a card here</div>}
              <ul className={cn('gap-2', wide ? 'grid [grid-template-columns:repeat(auto-fill,minmax(15rem,1fr))]' : 'space-y-2')}>
                {cards.map((h) => {
                  const ai = h.status === 'unverified' && h.source !== 'manual';
                  return (
                    <li
                      key={h.id}
                      draggable
                      onDragStart={(e) => e.dataTransfer.setData('text/plain', h.id)}
                      className={cn('flex cursor-grab flex-col rounded-lg border bg-raised p-3 text-sm transition-colors hover:border-line-hot active:cursor-grabbing', ai ? 'border-dashed border-violet/50' : 'border-line')}
                    >
                      <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider">
                        {h.severity && <span className={cn('rounded border px-1.5 py-0.5', SEV[h.severity])}>{h.severity}</span>}
                        <span className={cn('rounded px-1.5 py-0.5', ai ? 'bg-violet/15 text-violet' : 'bg-line text-dim')}>{h.source === 'ai' ? 'AI idea' : h.source === 'module' ? 'Module' : h.source === 'tool' ? 'Tool' : 'Yours'}</span>
                        {h.status === 'unverified' && <span className="text-faint">unverified</span>}
                      </div>
                      <button type="button" onClick={() => navigate(`/p/${programId}/findings?view=list&open=${h.id}`)} className="block w-full text-left font-medium leading-snug text-ink hover:text-accent">{h.title}{h.author && <span className="ml-1.5 text-[10px] font-normal text-violet">· {h.author}</span>}</button>
                      {h.endpoint && <div className="mt-1 truncate font-mono text-[11px] text-dim" title={`${h.endpoint.method} ${h.endpoint.pathTemplate}`}>{h.endpoint.method} {h.endpoint.pathTemplate}</div>}
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] text-faint">
                        {classOf(h.id) && <span className="truncate">{classOf(h.id)}</span>}
                        {h.source === 'ai' && h.model && <span className="font-mono text-violet/80">{h.model}</span>}
                      </div>
                      <div className="mt-auto flex justify-end gap-1 pt-1">
                        {ci > 0 && <button type="button" aria-label={`Move "${h.title}" to ${COLUMNS[ci - 1]!.label}`} onClick={() => go(h, COLUMNS[ci - 1]!.id)} className="rounded p-0.5 text-faint hover:text-ink"><ChevronLeft className="h-3.5 w-3.5" /></button>}
                        {ci < COLUMNS.length - 1 && <button type="button" aria-label={`Move "${h.title}" to ${COLUMNS[ci + 1]!.label}`} onClick={() => go(h, COLUMNS[ci + 1]!.id)} className="rounded p-0.5 text-faint hover:text-ink"><ChevronRight className="h-3.5 w-3.5" /></button>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
      <ErrorNote error={move.error} />
    </div>
  );
}

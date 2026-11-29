import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';
import { type CaseSuggestion, type SuggestionKind, testCasesApi } from '../lib/api';
import { RedactedText } from './redacted-text';
import { Button, cn, ErrorNote, Panel } from './ui';

/*
 * Suggested test cases: for every endpoint, the cases worth having (works,
 * another user's record refused, refused when signed out, invalid input
 * refused, unknown ID answers 404), worked out from the captured traffic and
 * the API documentation. You tick the ones to keep; nothing is sent anywhere.
 */

const KINDS: { id: SuggestionKind; label: string }[] = [
  { id: 'works', label: 'Works' },
  { id: 'other-user', label: 'Another user’s record' },
  { id: 'signed-out', label: 'Signed out' },
  { id: 'bad-input', label: 'Invalid input' },
  { id: 'unknown-id', label: 'Unknown ID' },
];

export function SuggestCases({ programId, onDone }: { programId: string; onDone: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['program', programId, 'case-suggestions'], queryFn: () => testCasesApi.suggestions(programId) });
  const [kinds, setKinds] = useState<Set<SuggestionKind>>(() => new Set(KINDS.map((k) => k.id)));
  const [off, setOff] = useState<Set<string>>(new Set());
  const add = useMutation({
    mutationFn: (keys: string[]) => testCasesApi.addSuggestions(programId, keys),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['program', programId] }); },
  });
  const fresh = useMemo(() => (q.data?.suggestions ?? []).filter((c) => !c.exists), [q.data]);
  const shown = fresh.filter((c) => kinds.has(c.kind));
  const picked = shown.filter((c) => !off.has(c.key));
  const groups = useMemo(() => {
    const m = new Map<string, CaseSuggestion[]>();
    for (const c of shown) m.set(c.endpoint, [...(m.get(c.endpoint) ?? []), c]);
    return [...m];
  }, [shown]);
  const already = (q.data?.suggestions.length ?? 0) - fresh.length;
  const toggle = (keys: string[], on: boolean) => setOff((o) => { const n = new Set(o); for (const k of keys) { if (on) n.delete(k); else n.add(k); } return n; });

  return (
    <Panel title="Suggested test cases" action={<button type="button" onClick={onDone} className="text-xs text-faint hover:text-ink">Close</button>}>
      <p className="mb-3 text-sm text-dim">
        Worked out from the captured traffic{q.data ? ` (${q.data.endpoints} endpoints)` : ''} and the API documentation if you imported one. Tick the ones to keep; each becomes a test case with its steps and expected result, ready to run from your proxy or Postman.
        {already > 0 && ` ${already} you already have are left out.`}
      </p>
      {add.data ? (
        <div role="status" className="rounded-lg border border-good/40 bg-good/5 px-3 py-2 text-sm text-ink">
          Added {add.data.added} test case{add.data.added === 1 ? '' : 's'}. <button type="button" onClick={onDone} className="text-accent hover:underline">See them →</button>
        </div>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-1.5 text-xs" role="group" aria-label="Kinds of case">
            {KINDS.map((k) => {
              const n = fresh.filter((c) => c.kind === k.id).length;
              const on = kinds.has(k.id);
              return (
                <button key={k.id} type="button" aria-pressed={on} disabled={!n} onClick={() => setKinds((s) => { const x = new Set(s); if (on) x.delete(k.id); else x.add(k.id); return x; })} className={cn('rounded-full border px-2.5 py-0.5 disabled:opacity-40', on ? 'border-accent bg-accent/10 text-ink' : 'border-line text-dim')}>
                  {k.label} <span className="font-mono">{n}</span>
                </button>
              );
            })}
            <button type="button" onClick={() => toggle(shown.map((c) => c.key), off.size > 0)} className="ml-auto text-faint hover:text-ink">{off.size > 0 ? 'Tick all' : 'Untick all'}</button>
          </div>
          {q.isLoading && <p className="text-sm text-dim">Working out cases…</p>}
          {q.data && fresh.length === 0 && <p className="text-sm text-dim">Nothing new to suggest: every case worth having is already in your list. Capture more traffic or import the API documentation for more.</p>}
          <div className="max-h-[32rem] space-y-3 overflow-y-auto pr-1">
            {groups.map(([endpoint, list]) => {
              const allOn = list.every((c) => !off.has(c.key));
              return (
                <section key={endpoint} aria-label={endpoint} className="rounded-lg border border-line">
                  <label className="flex items-center gap-2 border-b border-line bg-raised/50 px-3 py-1.5">
                    <input type="checkbox" checked={allOn} onChange={() => toggle(list.map((c) => c.key), !allOn)} aria-label={`All cases for ${endpoint}`} />
                    <span className="min-w-0 flex-1 truncate font-mono text-xs text-ink"><RedactedText text={endpoint} /></span>
                    {list[0]!.basis === 'documentation' && <span className="shrink-0 text-[11px] text-warn">documented, not captured yet</span>}
                  </label>
                  <ul className="divide-y divide-line">
                    {list.map((c) => (
                      <li key={c.key}>
                        <label className="flex cursor-pointer items-start gap-2 px-3 py-2 hover:bg-raised/40">
                          <input type="checkbox" className="mt-1" checked={!off.has(c.key)} onChange={() => toggle([c.key], off.has(c.key))} aria-label={c.title} />
                          <span className="min-w-0 flex-1 text-sm">
                            <span className="block text-ink"><RedactedText text={c.title.slice(c.endpoint.length + 2)} /></span>
                            <span className="block text-xs text-dim"><span className="text-good">Expected:</span> <RedactedText text={c.expected} /></span>
                            <span className="block text-[11px] text-faint">{c.steps.length} step{c.steps.length === 1 ? '' : 's'} · {c.tags.replace(',', ', ')}{c.basis !== 'traffic' && ' · statuses from the API documentation'}</span>
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button tone="primary" disabled={!picked.length || add.isPending} onClick={() => add.mutate(picked.map((c) => c.key))}>
              <Sparkles className="h-4 w-4" aria-hidden /> {add.isPending ? 'Adding…' : `Add ${picked.length} test case${picked.length === 1 ? '' : 's'}`}
            </Button>
            <span className="text-xs text-faint">You can edit or delete any of them afterwards.</span>
          </div>
        </>
      )}
      <ErrorNote error={q.error ?? add.error} />
    </Panel>
  );
}

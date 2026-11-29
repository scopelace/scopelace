import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Circle, CircleDashed, MinusCircle } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router';
import { cn, ErrorNote, PageHeader, Panel } from '../components/ui';
import { type CoverageItem, type CoverageStatus, coverageApi } from '../lib/api';

const WSTG_URL = 'https://owasp.org/www-project-web-security-testing-guide/';
const ASVS_URL = 'https://owasp.org/www-project-application-security-verification-standard/';

/** The OWASP references of an item as small links: WSTG for how to test, ASVS for what it gives evidence for. */
function OwaspRefs({ item }: { item: CoverageItem }) {
  const wstg = item.ref?.startsWith('WSTG') ? item.ref : null;
  if (!wstg && !item.asvs?.length) return null;
  const chip = 'rounded border border-line px-1.5 py-px font-mono text-[10px] text-faint hover:border-accent/60 hover:text-ink';
  return (
    <span className="inline-flex flex-wrap gap-1">
      {wstg && <a href={WSTG_URL} target="_blank" rel="noreferrer" className={chip} title="OWASP Web Security Testing Guide: how to test this">{wstg}</a>}
      {item.asvs?.length ? <a href={ASVS_URL} target="_blank" rel="noreferrer" className={chip} title="OWASP ASVS 5.0 chapters this step gives evidence for">ASVS {item.asvs.join(', ')}</a> : null}
    </span>
  );
}

const STATUS: { id: CoverageStatus; label: string; icon: typeof Circle; tone: string }[] = [
  { id: 'todo', label: 'To do', icon: Circle, tone: 'text-faint' },
  { id: 'doing', label: 'Doing', icon: CircleDashed, tone: 'text-warn' },
  { id: 'done', label: 'Done', icon: CheckCircle2, tone: 'text-accent' },
  { id: 'na', label: 'N/A', icon: MinusCircle, tone: 'text-dim' },
];

function Item({ item, programId }: { item: CoverageItem; programId: string }) {
  const qc = useQueryClient();
  const [note, setNote] = useState(item.note ?? '');
  const [open, setOpen] = useState(false);
  const save = useMutation({
    mutationFn: (body: { status?: CoverageStatus; note?: string | null }) => coverageApi.set(programId, item.id, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['program', programId, 'coverage'] }),
  });
  const current = STATUS.find((s) => s.id === item.status) ?? STATUS[0]!;
  const Icon = current.icon;
  return (
    <li className="py-3">
      <div className="flex items-start gap-3">
        <Icon className={cn('mt-0.5 h-4.5 w-4.5 shrink-0', current.tone)} aria-label={current.label} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className={cn('text-left text-sm font-medium hover:text-accent', item.status === 'done' || item.status === 'na' ? 'text-dim' : 'text-ink')}>
              {item.title}
            </button>
            <OwaspRefs item={item} />
            <div className="flex gap-1" role="group" aria-label={`Status of ${item.title}`}>
              {STATUS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={item.status === s.id}
                  disabled={save.isPending}
                  onClick={() => save.mutate({ status: s.id })}
                  className={cn('rounded px-2 py-0.5 text-[11px]', item.status === s.id ? 'bg-raised text-ink ring-1 ring-line-hot' : 'text-faint hover:text-ink')}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
          <div className={cn('mt-0.5 text-xs', item.signal.met ? 'text-accent' : 'text-faint')}>
            {item.signal.met ? '● ' : '○ '}
            {item.signal.text}
            {item.signal.met && item.status !== 'done' && item.status !== 'na' && <span className="text-dim"> — looks covered; mark it done when you are satisfied</span>}
          </div>
          {open && (
            <div className="mt-2 space-y-2 text-sm">
              <p className="text-dim"><span className="text-ink">Why:</span> {item.why}</p>
              <p className="text-dim"><span className="text-ink">How:</span> {item.how}</p>
              <div className="flex flex-wrap gap-1.5">
                {item.tools.map((t) => <span key={t} className="rounded bg-raised px-1.5 py-0.5 font-mono text-[11px] text-dim">{t}</span>)}
                {item.ref && !item.ref.startsWith('WSTG') && <span className="rounded border border-line px-1.5 py-0.5 font-mono text-[11px] text-faint">{item.ref}</span>}
              </div>
              <label className="block">
                <span className="text-xs text-dim">Note (what you tested, or why it does not apply)</span>
                <textarea value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => note !== (item.note ?? '') && save.mutate({ note: note || null })} rows={2} className="mt-1 w-full rounded-lg border border-line bg-raised px-2 py-1.5 text-sm" />
              </label>
              <ErrorNote error={save.error} />
            </div>
          )}
        </div>
      </div>
    </li>
  );
}

export function CoveragePage() {
  const { programId = '' } = useParams();
  const q = useQuery({ queryKey: ['program', programId, 'coverage'], queryFn: () => coverageApi.get(programId) });
  const d = q.data;
  return (
    <div>
      <PageHeader
        eyebrow="Analyse"
        title="Coverage"
        help="coverage"
        subtitle={`${d?.focus === 'qa' ? 'A QA checklist for a test cycle: environment, features, functional checks, contracts, performance' : d?.focus === 'both' ? 'A checklist of a web assessment plus the QA checks (functional, contract, performance)' : 'A checklist of every part of a web assessment'}, phase by phase, so nothing is skipped. Each item shows what ScopeLace already sees in your data; only you mark an item done. It follows who is testing (Settings).`}
      />
      <ErrorNote error={q.error} />
      {d && (
        <>
          <div className="hud mb-5 px-4 py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <div className="eyebrow !text-faint">Current phase</div>
                <div className="text-lg font-semibold text-ink">{d.currentPhase}</div>
              </div>
              <div className="text-right">
                <div className="font-mono text-2xl text-accent">{d.progress.percent}%</div>
                <div className="text-xs text-dim">{d.progress.done} of {d.progress.total} done</div>
              </div>
            </div>
            <div className="mt-3 flex h-1.5 overflow-hidden rounded-full bg-raised" role="progressbar" aria-valuenow={d.progress.percent} aria-valuemin={0} aria-valuemax={100} aria-label="Coverage">
              <div className="bg-accent" style={{ width: `${d.progress.percent}%` }} />
            </div>
            <ol className="mt-3 flex flex-wrap gap-1.5 text-[11px]" aria-label="Phases">
              {d.phases.map((p) => {
                const items = d.items.filter((i) => i.phase === p);
                const finished = items.every((i) => i.status === 'done' || i.status === 'na');
                return (
                  <li key={p} className={cn('rounded-full border px-2 py-0.5', p === d.currentPhase ? 'border-accent text-accent' : finished ? 'border-line text-dim line-through' : 'border-line text-faint')}>
                    <a href={`#phase-${p.replace(/\W+/g, '-').toLowerCase()}`}>{p}</a>
                  </li>
                );
              })}
            </ol>
          </div>
          <div className="space-y-4">
            {d.phases.map((p) => (
              <Panel key={p} title={<span id={`phase-${p.replace(/\W+/g, '-').toLowerCase()}`}>{p}</span>}>
                <ol className="divide-y divide-line">
                  {d.items.filter((i) => i.phase === p).map((i) => <Item key={i.id} item={i} programId={programId} />)}
                </ol>
              </Panel>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

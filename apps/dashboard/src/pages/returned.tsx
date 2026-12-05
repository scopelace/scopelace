import { useQuery } from '@tanstack/react-query';
import { ArrowRight, GitCompareArrows } from 'lucide-react';
import { Fragment, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { RedactedText } from '../components/redacted-text';
import { cn, Empty, ErrorNote, PageHeader, StatusCode } from '../components/ui';
import { decodeApi, type RepeatGroup, type RequestChange } from '../lib/api';
import { fmtTime } from '../lib/format';

/*
 * Back from Proxy: every request you changed and resent in Caido, Burp
 * or ZAP, once it is back in ScopeLace, next to the first time it was seen,
 * with what changed. The place to decide whether a resend is evidence.
 */

const SOURCE_TEXT: Record<string, string> = {
  caido: 'Caido',
  burp: 'Burp Proxy',
  'burp-repeater': 'Burp Repeater',
  'burp-xml': 'Burp (saved items)',
  zap: 'ZAP',
  'zap-manual': 'ZAP Requester',
  har: 'HAR file',
  browser: 'Browser extension',
};
const label = (s: string) => SOURCE_TEXT[s] ?? s;

/** A resend is interesting when the answer moved: another status, or a body of a different size. */
const changed = (g: RepeatGroup) => g.repeats.some((r) => r.status !== g.first.status || r.size !== g.first.size);

/** What kind of edit, in the words a tester filters by. */
const KIND: Record<RequestChange['kind'], { label: string; color: string }> = {
  path: { label: 'ID / path', color: 'var(--color-violet)' },
  query: { label: 'query', color: 'var(--color-info)' },
  body: { label: 'body field', color: 'var(--color-accent)' },
  auth: { label: 'credentials', color: 'var(--color-bad)' },
  header: { label: 'header', color: 'var(--color-steel)' },
  method: { label: 'method', color: 'var(--color-warn)' },
};
const KINDS = Object.keys(KIND) as RequestChange['kind'][];

function Chip({ c }: { c: RequestChange }) {
  const k = KIND[c.kind];
  return (
    <span className="inline-flex max-w-full items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[11px] text-ink" style={{ borderColor: `color-mix(in oklab, ${k.color} 45%, transparent)`, background: `color-mix(in oklab, ${k.color} 8%, transparent)` }}>
      <span className="shrink-0 font-sans text-[10px]" style={{ color: k.color }}>{k.label}</span>
      <span className="truncate"><RedactedText text={c.text} /></span>
    </span>
  );
}

export function ReturnedPage() {
  const { programId = '' } = useParams();
  const [source, setSource] = useState('');
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [kind, setKind] = useState<RequestChange['kind'] | ''>('');
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['program', programId, 'repeats-all'], queryFn: () => decodeApi.allRepeats(programId) });
  const sources = useMemo(() => [...new Set((q.data ?? []).flatMap((g) => g.repeats.map((r) => r.source)))].sort(), [q.data]);
  const rows = useMemo(
    () => (q.data ?? []).filter((g) => (!source || g.repeats.some((r) => r.source === source)) && (!onlyChanged || changed(g)) && (!kind || g.repeats.some((r) => r.changes?.some((c) => c.kind === kind)))),
    [q.data, source, onlyChanged, kind],
  );

  const allRepeats = (q.data ?? []).reduce((n, g) => n + g.repeats.length, 0);
  const moved = (q.data ?? []).reduce((n, g) => n + g.repeats.filter((r) => r.status !== g.first.status || r.size !== g.first.size).length, 0);
  return (
    <div>
      <PageHeader
        eyebrow="Test"
        title="Back from Proxy"
        help="returned"
        subtitle="Requests seen again after the first time (resent from your proxy, or recorded again, for example by another user): what differs, and whether the answer moved. Compare keeps a pair as proof."
      />
      {(() => {
        const how = (
          <div className="grid gap-3 md:grid-cols-3">
            {[
              ['Caido', 'Settings → Caido: Sync now, or keep syncing every 15 s. Replay results come back on their own.'],
              ['Burp', 'Select the requests (Proxy history or Repeater) → right-click → Save items, keep base64 on, drop the XML in the program’s folder or on Import.'],
              ['ZAP', 'Export the messages as HAR (Import/Export add-on), or the JSON report; drop it in the folder or on Import.'],
            ].map(([t, d]) => (
              <div key={t} className="rounded-lg border border-line bg-panel p-3">
                <div className="text-sm font-medium text-ink">{t}</div>
                <p className="mt-0.5 text-xs text-dim">{d}</p>
              </div>
            ))}
          </div>
        );
        // Once results have come back, the how-to folds into one line.
        return (q.data?.length ?? 0) > 0 ? (
          <details className="mb-4 text-sm"><summary className="cursor-pointer text-xs text-dim">How to send resent requests back from Caido, Burp or ZAP</summary><div className="mt-2">{how}</div></details>
        ) : (
          <div className="mb-4">{how}</div>
        );
      })()}
      {q.data && q.data.length > 0 && (
        <div className="mb-4 grid grid-cols-3 gap-3" aria-label="Summary">
          {[
            { label: 'Came back', value: allRepeats, tone: 'text-ink' },
            { label: 'Answer changed', value: moved, tone: moved ? 'text-warn' : 'text-ink' },
            { label: 'Endpoints', value: (q.data ?? []).length, tone: 'text-ink' },
          ].map((x) => (
            <div key={x.label} role="group" aria-label={x.label} className="hud px-4 py-3">
              <div className="text-[11px] font-medium uppercase tracking-[0.12em] text-dim">{x.label}</div>
              <div className={cn('mt-0.5 font-mono text-2xl font-semibold tabular-nums', x.tone)}>{x.value}</div>
            </div>
          ))}
        </div>
      )}
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-line bg-panel px-3 py-2 text-xs" role="toolbar" aria-label="Filters">
        <label className="inline-flex items-center gap-2 text-dim">
          Came back through
          <select aria-label="Came back through" value={source} onChange={(e) => setSource(e.target.value)} className="rounded-md border border-line bg-raised px-2 py-1 text-xs text-ink">
            <option value="">Any tool</option>
            {sources.map((s) => <option key={s} value={s}>{label(s)}</option>)}
          </select>
        </label>
        <span className="h-4 w-px bg-line" aria-hidden />
        <span className="flex flex-wrap items-center gap-1" role="group" aria-label="What differs">
          <span className="mr-1 text-dim">Differs in</span>
          {(['', ...KINDS] as const).map((k) => (
            <button key={k || 'any'} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={cn('rounded-md px-2 py-1 transition', kind === k ? 'bg-accent/15 text-ink ring-1 ring-accent/50' : 'text-dim hover:bg-raised hover:text-ink')}>
              {k ? KIND[k].label : 'Anything'}
            </button>
          ))}
        </span>
        <label className="ml-auto inline-flex items-center gap-2 text-dim">
          <input type="checkbox" checked={onlyChanged} onChange={(e) => setOnlyChanged(e.target.checked)} /> Only where the answer changed
        </label>
      </div>
      <ErrorNote error={q.error} />
      {q.data && rows.length === 0 ? (
        <Empty title="Nothing has come back yet">Resend a request from your proxy, bring it back (sync or drop the file), and it appears here next to the original.</Empty>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line bg-panel">
          <table className="w-full text-sm" aria-label="Requests that came back">
            <thead className="bg-raised text-left text-[11px] uppercase tracking-[0.1em] text-faint">
              <tr>
                <th className="px-3 py-2 font-medium">Answer</th>
                <th className="px-3 py-2 font-medium">What differs</th>
                <th className="px-3 py-2 font-medium">Who · through</th>
                <th className="px-3 py-2 font-medium">When</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            {rows.map((g) => (
              <tbody key={`${g.endpointId}-${g.target}`} className="border-t border-line">
                <tr className="bg-raised/40">
                  <td colSpan={5} className="px-3 py-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      {g.interesting && <span className="rounded bg-warn/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-warn">answer moved</span>}
                      <span className="font-mono text-ink"><RedactedText text={g.target} /></span>
                      <span className="text-faint">{g.host}</span>
                      <span className="text-faint">· first: <StatusCode s={g.first.status} /> {g.first.identity ?? 'unnamed user'}, {g.first.size} bytes</span>
                      {g.endpointId && <Link to={`/p/${programId}/endpoints/${g.endpointId}`} className="ml-auto text-accent hover:underline">Endpoint <ArrowRight className="inline h-3 w-3" aria-hidden /></Link>}
                    </div>
                  </td>
                </tr>
                {g.repeats.map((r) => {
                  const changedAnswer = r.status !== g.first.status || r.size !== g.first.size;
                  const kinds = [...new Set((r.changes ?? []).map((c) => c.kind))];
                  const isOpen = open === r.id;
                  return (
                    <Fragment key={r.id}>
                      <tr className={cn('cursor-pointer border-t border-line/60 align-middle hover:bg-raised', isOpen && 'bg-raised')} onClick={() => setOpen(isOpen ? null : r.id)} aria-expanded={isOpen}>
                        <td className="whitespace-nowrap px-3 py-2">
                          <span className="inline-flex items-center gap-1.5 font-mono text-xs">
                            <StatusCode s={g.first.status} /><span className="text-faint">→</span><StatusCode s={r.status} />
                            <span className={cn('ml-1 font-sans', changedAnswer ? 'text-warn' : 'text-faint')}>{changedAnswer ? 'changed' : 'same'}</span>
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          <span className="flex flex-wrap gap-1">
                            {r.changes && r.changes.length === 0 && <span className="text-xs text-faint">no difference</span>}
                            {kinds.map((k) => (
                              <span key={k} className="rounded px-1.5 py-0.5 text-[11px] font-medium" style={{ color: KIND[k].color, background: `color-mix(in oklab, ${KIND[k].color} 12%, transparent)` }}>{KIND[k].label}</span>
                            ))}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-xs text-dim">{r.identity ?? 'unnamed user'} · {label(r.source)}</td>
                        <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-dim">{fmtTime(r.at)}</td>
                        <td className="px-3 py-2 text-right">
                          <Link onClick={(e) => e.stopPropagation()} to={`/p/${programId}/compare?a=${g.first.id}&b=${r.id}`} className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-xs text-dim hover:border-accent hover:text-ink">
                            <GitCompareArrows className="h-3 w-3" aria-hidden /> Compare
                          </Link>
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-raised">
                          <td colSpan={5} className="px-3 pb-3">
                            {r.target && r.target !== g.target.slice(g.target.indexOf(' ') + 1) && <div className="mb-1.5 font-mono text-xs text-dim"><RedactedText text={r.target} /></div>}
                            <div className="flex flex-wrap gap-1">{(r.changes ?? []).map((c, i) => <Chip key={i} c={c} />)}</div>
                            <div className="mt-1.5 text-xs text-faint">{r.differs.join(' ')} {r.size} bytes back.</div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            ))}
          </table>
        </div>
      )}
    </div>
  );
}

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, GitCompareArrows, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useGraphInsight } from '../components/graph/insight';
import { cn, Empty, ErrorNote, Method, PageHeader } from '../components/ui';
import { changesApi, insightApi, type Attention, type EndpointRef } from '../lib/api';
import { fmtTime } from '../lib/format';
import { resourceOf } from './api-map';

/*
 * What changed: the traffic before an import (A) against that import and
 * everything after it (B). Only what changed is listed, as a fixed tree of
 * host → resource → endpoint, so nothing moves while you read: endpoints new
 * in B, endpoints whose answers changed for a test user, endpoints that were
 * marked tested and changed since (retest), and endpoints seen in A but not
 * in B. Not observed is not removed. Read from stored traffic only.
 */

type Kind = 'new' | 'changed' | 'retest' | 'not-seen';
const KIND: Record<Kind, { label: string; tag: string; dot: string; cls: string }> = {
  new: { label: 'Newly observed', tag: 'NEW', dot: 'bg-accent', cls: 'border-accent/50 text-accent' },
  changed: { label: 'Answer changed', tag: 'CHANGED', dot: 'bg-warn', cls: 'border-warn/50 text-warn' },
  retest: { label: 'Tested, changed since', tag: 'RETEST', dot: 'bg-info', cls: 'border-info/50 text-info' },
  'not-seen': { label: 'Not seen since', tag: 'NOT SEEN', dot: 'bg-faint', cls: 'border-dashed border-line text-faint' },
};
const KINDS = Object.keys(KIND) as Kind[];
const ATTN: Record<Attention, { label: string; cls: string }> = {
  high: { label: 'Look now', cls: 'text-bad' },
  medium: { label: 'Worth a look', cls: 'text-warn' },
  low: { label: 'Note', cls: 'text-dim' },
};
const RANK: Record<Attention, number> = { high: 2, medium: 1, low: 0 };

interface Entry {
  endpoint: EndpointRef;
  kinds: Kind[];
  attention: Attention | null;
  changes: { user: string; attention: Attention; before: string; after: string; lines: { text: string; attention: Attention }[] }[];
  lastSeenAt?: string;
}

export function ChangesPage() {
  const { programId = '' } = useParams();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const since = params.get('since') ?? '';
  const q = useQuery({ queryKey: ['program', programId, 'changes', since], queryFn: () => changesApi.get(programId, since || undefined) });
  const insight = useGraphInsight(programId);
  const d = q.data;
  const [off, setOff] = useState<Set<Kind>>(new Set());
  const [text, setText] = useState('');
  const [pick, setPick] = useState<string | null>(null);
  const reopen = useMutation({
    mutationFn: (endpointId: string) => insightApi.review(programId, endpointId, { status: 'untested' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['program', programId] }),
  });

  const entries = useMemo(() => {
    const m = new Map<string, Entry>();
    const at = (e: EndpointRef) => m.get(e.id) ?? (m.set(e.id, { endpoint: e, kinds: [], attention: null, changes: [] }), m.get(e.id)!);
    for (const e of d?.newEndpoints ?? []) at(e).kinds.push('new');
    for (const c of d?.changes ?? []) {
      const x = at(c.endpoint);
      if (!x.kinds.includes('changed')) x.kinds.push('changed');
      x.changes.push({ user: c.user, attention: c.attention, before: c.before.exchangeId, after: c.after.exchangeId, lines: c.changes });
      if (!x.attention || RANK[c.attention] > RANK[x.attention]) x.attention = c.attention;
    }
    for (const e of d?.notSeen ?? []) Object.assign(at(e), { lastSeenAt: e.lastSeenAt }).kinds.push('not-seen');
    // Marked tested, and its answer changed since: the earlier test no longer covers it.
    for (const x of m.values()) if (x.kinds.includes('changed') && insight.byId.get(x.endpoint.id)?.review === 'tested') x.kinds.push('retest');
    return [...m.values()];
  }, [d, insight.byId]);
  const counts = useMemo(() => Object.fromEntries(KINDS.map((k) => [k, entries.filter((e) => e.kinds.includes(k)).length])) as Record<Kind, number>, [entries]);

  const tree = useMemo(() => {
    const needle = text.trim().toLowerCase();
    const shown = entries.filter((e) => e.kinds.some((k) => !off.has(k)) && (!needle || `${e.endpoint.method} ${e.endpoint.host}${e.endpoint.pathTemplate} ${e.changes.flatMap((c) => c.lines.map((l) => l.text)).join(' ')}`.toLowerCase().includes(needle)));
    const hosts = new Map<string, Map<string, Entry[]>>();
    for (const e of shown) {
      const h = hosts.get(e.endpoint.host) ?? new Map<string, Entry[]>();
      const r = resourceOf(e.endpoint.pathTemplate);
      h.set(r, [...(h.get(r) ?? []), e]);
      hosts.set(e.endpoint.host, h);
    }
    const order = (e: Entry) => (e.kinds.includes('retest') ? 0 : e.attention === 'high' ? 1 : e.kinds.includes('changed') ? 2 : e.kinds.includes('new') ? 3 : 4);
    return [...hosts.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([host, rs]) => ({
      host,
      resources: [...rs.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([name, list]) => ({ name, list: list.sort((a, b) => order(a) - order(b) || a.endpoint.pathTemplate.localeCompare(b.endpoint.pathTemplate)) })),
    }));
  }, [entries, off, text]);
  const picked = pick ? entries.find((e) => e.endpoint.id === pick) : undefined;
  const toggle = (k: Kind) => setOff((o) => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  return (
    <div>
      <PageHeader title="New since last import" help="changes" subtitle="What changed between the traffic before an import (A) and that import onwards (B): new endpoints, answers that changed for a test user, tested endpoints to retest, and endpoints not seen again. Read from stored traffic only." />
      <ErrorNote error={q.error} />
      {d && d.imports.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs" role="toolbar" aria-label="Compare">
          <span className="rounded-md border border-line bg-panel px-2.5 py-1.5 text-dim" title="Each endpoint's last answer before B starts">
            <b className="font-mono text-ink">A</b> · before {d.since ? fmtTime(d.since) : '…'}
          </span>
          <label className="flex items-center gap-2 rounded-md border border-accent/50 bg-accent/10 px-2.5 py-1 text-ink">
            <b className="font-mono">B</b> ·
            <select aria-label="Compare from import" value={since || (d.since ?? '')} onChange={(e) => { setPick(null); setParams(e.target.value ? { since: e.target.value } : {}); }} className="max-w-[16rem] truncate bg-transparent text-ink outline-none">
              {d.imports.filter((r) => r.firstCapture).map((r) => <option key={r.id} value={r.firstCapture!}>{r.fileName} · from {fmtTime(r.firstCapture!)}</option>)}
            </select>
            <span className="text-dim">onwards</span>
          </label>
          <label className="ml-auto flex min-w-[12rem] items-center gap-2 rounded-lg border border-line bg-panel px-2.5 py-1.5 text-dim focus-within:border-accent/60 sm:max-w-xs">
            <Search className="h-3.5 w-3.5" aria-hidden />
            <input aria-label="Filter changes" value={text} onChange={(e) => setText(e.target.value)} placeholder="Filter by path or change…" className="min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-faint" />
          </label>
        </div>
      )}
      {d && (
        <div role="group" aria-label="Kinds of change" className="mb-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {KINDS.map((k) => (
            <button key={k} type="button" aria-pressed={!off.has(k)} onClick={() => toggle(k)} className={cn('flex items-center gap-2.5 rounded-lg border bg-panel px-3 py-2 text-left text-sm transition', off.has(k) ? 'border-line opacity-50' : 'border-line-hot')}>
              <span className={cn('font-mono text-lg font-semibold', counts[k] ? KIND[k].cls.split(' ').find((c) => c.startsWith('text-')) : 'text-faint')}>{counts[k]}</span>
              <span className="text-ink">{KIND[k].label}</span>
            </button>
          ))}
        </div>
      )}
      {d && entries.length === 0 ? (
        <Empty title={d.since ? 'Nothing changed' : 'Nothing to compare yet'}>{d.since ? 'Every endpoint seen again answers as it did before, for each user, and nothing new appeared.' : 'Import traffic twice (for example before and after a deploy) to see what changed.'}</Empty>
      ) : d && (
        <div className={cn('grid items-start gap-4', picked && 'xl:grid-cols-[minmax(0,1fr)_22rem]')}>
          <section aria-label="Change map" className="min-w-0 rounded-xl border border-line bg-panel bg-[radial-gradient(circle,var(--color-line)_1px,transparent_1px)] bg-[length:22px_22px] p-3 sm:p-4">
            <div className="mb-2 font-mono text-[10px] uppercase tracking-[0.14em] text-faint">Change map · only what changed</div>
            {tree.length === 0 && <p className="px-1 py-4 text-sm text-dim">Nothing matches. Switch a kind back on or clear the filter.</p>}
            <div className="space-y-4">
              {tree.map((h) => (
                <div key={h.host} className="grid gap-x-6 gap-y-2 md:grid-cols-[minmax(8rem,12rem)_minmax(0,1fr)]">
                  <div className="self-start rounded-lg border border-line-hot bg-panel px-3 py-2 font-mono text-xs text-ink md:sticky md:top-2">{h.host}</div>
                  <ul className="min-w-0 space-y-3 border-l border-line pl-4">
                    {h.resources.map((r) => (
                      <li key={r.name} className="relative grid gap-x-4 gap-y-1 sm:grid-cols-[minmax(6rem,9rem)_minmax(0,1fr)]">
                        <span aria-hidden className="absolute -left-4 top-3.5 h-px w-4 bg-line" />
                        <span className="self-start rounded-md border border-line bg-panel px-2 py-1 font-mono text-xs text-dim">{r.name}</span>
                        <ul className="min-w-0 space-y-1" aria-label={`Changes in ${r.name}`}>
                          {r.list.map((e) => {
                            const main = e.kinds.includes('retest') ? 'retest' : e.kinds.includes('changed') ? 'changed' : e.kinds[0]!;
                            const on = pick === e.endpoint.id;
                            return (
                              <li key={e.endpoint.id}>
                                <button
                                  type="button"
                                  aria-pressed={on}
                                  onClick={() => setPick(on ? null : e.endpoint.id)}
                                  className={cn('flex w-full min-w-0 items-center gap-2 rounded-md border bg-panel px-2 py-1.5 text-left text-xs', KIND[main].cls.split(' ').filter((c) => c.startsWith('border')).join(' '), on && 'ring-2 ring-accent/60', main === 'not-seen' && 'opacity-80')}
                                >
                                  <Method m={e.endpoint.method} />
                                  <span className={cn('min-w-0 flex-1 truncate font-mono', main === 'not-seen' ? 'text-dim' : 'text-ink')} title={e.endpoint.pathTemplate}>{e.endpoint.pathTemplate}</span>
                                  {e.attention && <span className={cn('hidden shrink-0 text-[10px] sm:inline', ATTN[e.attention].cls)}>{ATTN[e.attention].label}</span>}
                                  {e.kinds.filter((k) => !off.has(k)).map((k) => <span key={k} className={cn('shrink-0 font-mono text-[9px] font-semibold tracking-wide', KIND[k].cls.split(' ').find((c) => c.startsWith('text-')))}>{KIND[k].tag}</span>)}
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 border-t border-line pt-2 text-[11px] text-dim">
              {KINDS.map((k) => <span key={k} className="inline-flex items-center gap-1.5"><span className={cn('h-2 w-2 rounded-full', KIND[k].dot)} aria-hidden />{KIND[k].label}</span>)}
              <span className="text-faint">Not seen since is not removed: it may just not have been browsed this time.</span>
            </div>
          </section>
          {picked && <ChangePanel programId={programId} e={picked} review={insight.byId.get(picked.endpoint.id)?.review} reopening={reopen.isPending} onReopen={() => reopen.mutate(picked.endpoint.id)} onClose={() => setPick(null)} />}
        </div>
      )}
    </div>
  );
}

function ChangePanel({ programId, e, review, reopening, onReopen, onClose }: { programId: string; e: Entry; review: string | undefined; reopening: boolean; onReopen: () => void; onClose: () => void }) {
  return (
    <section aria-label="Selected change" className="hud space-y-3 px-4 py-4 xl:sticky xl:top-4">
      <header className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="eyebrow !text-[10px]">Selected change</div>
          <div className="mt-1 flex flex-wrap gap-1.5">{e.kinds.map((k) => <span key={k} className={cn('rounded border px-1.5 py-0.5 text-[11px]', KIND[k].cls)}>{KIND[k].label}</span>)}</div>
          <div className="mt-2 flex min-w-0 items-center gap-1.5"><Method m={e.endpoint.method} /><span className="break-all font-mono text-sm text-ink">{e.endpoint.pathTemplate}</span></div>
          <div className="text-[11px] text-faint">{e.endpoint.host}</div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="inline-grid h-6 w-6 place-items-center rounded-md text-faint hover:bg-raised hover:text-ink"><X className="h-4 w-4" /></button>
      </header>
      {e.kinds.includes('retest') && (
        <div className="rounded-lg border border-info/40 bg-info/5 px-3 py-2 text-xs text-dim">
          Marked tested, and its answer changed since: the earlier test may no longer hold.
          <button type="button" disabled={reopening || review !== 'tested'} onClick={onReopen} className="mt-1.5 block rounded-md border border-info/50 px-2 py-0.5 text-info hover:bg-info/10 disabled:opacity-50">Back to untested</button>
        </div>
      )}
      {e.changes.map((c) => (
        <div key={c.user} className="rounded-lg border border-line px-3 py-2">
          <div className="flex items-center gap-2 text-xs">
            <span className="text-ink">As {c.user}</span>
            <span className={cn('text-[11px]', ATTN[c.attention].cls)}>{ATTN[c.attention].label}</span>
            <Link to={`/p/${programId}/compare?a=${c.before}&b=${c.after}`} className="ml-auto inline-flex items-center gap-1 text-[11px] text-accent hover:underline"><GitCompareArrows className="h-3.5 w-3.5" aria-hidden /> A and B side by side</Link>
          </div>
          <ul className="mt-1 space-y-0.5 text-xs">{c.lines.map((l, i) => <li key={i} className={l.attention === 'high' ? 'text-ink' : 'text-dim'}>{l.text}</li>)}</ul>
        </div>
      ))}
      {e.kinds.includes('new') && <p className="text-xs text-dim">First seen in B. {review === 'tested' || review === 'skip' ? 'Already marked ' + review + '.' : 'Not tested yet.'}</p>}
      {e.kinds.includes('not-seen') && <p className="text-xs text-dim">Answered in A{e.lastSeenAt ? ` (last ${fmtTime(e.lastSeenAt)})` : ''}, not in B. Not observed is not removed: check it was browsed before calling it gone.</p>}
      <Link to={`/p/${programId}/endpoints/${e.endpoint.id}`} className="inline-flex items-center gap-1 rounded-md border border-line px-2.5 py-1 text-xs text-dim hover:text-ink">Open endpoint <ArrowUpRight className="h-3.5 w-3.5" aria-hidden /></Link>
    </section>
  );
}

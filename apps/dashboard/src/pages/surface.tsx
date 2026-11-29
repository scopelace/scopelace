import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, ChevronRight, Globe, Lock, Search, SkipForward } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import { useParams } from 'react-router';
import { useGraphInsight } from '../components/graph/insight';
import { EndpointRow, isDone, TestedBar } from '../components/map-parts';
import { cn, Empty } from '../components/ui';
import { FocusPanel, MapHeader } from '../components/map-header';
import { useMapFocus } from '../lib/map-focus';
import { hostInScope } from '../lib/scope';
import { GetStarted } from '../components/get-started';
import { api, type EndpointInsight, insightApi, type ReviewStatus, type SurfaceEndpoint, surfaceDiffApi } from '../lib/api';
import { isStaticPath } from '../lib/static-path';

/*
 * Every host and path as a folding list, like a file explorer: host → path
 * folders → endpoints. Each folder says how much of it is tested; endpoints
 * documented but never seen are listed dimmed, and refused hosts only on
 * request. A list reads the same at any window size.
 */

interface Leaf {
  id: string;
  endpointId: string | null;
  method: string;
  pathTemplate: string;
  hits?: number;
  documentedOnly: boolean;
}
interface Trie {
  label: string;
  children: Map<string, Trie>;
  leaves: Leaf[];
}

const newTrie = (label: string): Trie => ({ label, children: new Map(), leaves: [] });
const allLeaves = (t: Trie): Leaf[] => [...t.leaves, ...[...t.children.values()].flatMap(allLeaves)];

/** Merge single-child chains: /api -> /orders -> /{id} becomes /api/orders/{id}. */
export function compress(t: Trie): Trie {
  const children = new Map([...t.children].map(([k, c]) => [k, compress(c)]));
  if (children.size === 1 && t.leaves.length === 0 && t.label !== '') {
    const [only] = children.values();
    return { ...only!, label: `${t.label}${only!.label}` };
  }
  return { ...t, children };
}

type Documented = { id: string; method: string; host: string; pathTemplate: string; source: string };

/** One trie per host, endpoints at the end of their path, folders merged where they have a single child. */
export function buildTree(endpoints: SurfaceEndpoint[], documented: Documented[]): [string, Trie][] {
  const hosts = new Map<string, Trie>();
  const put = (host: string, leaf: Leaf) => {
    const root = hosts.get(host) ?? newTrie('');
    hosts.set(host, root);
    let node = root;
    for (const seg of leaf.pathTemplate.split('/').filter(Boolean)) {
      if (!node.children.has(seg)) node.children.set(seg, newTrie(`/${seg}`));
      node = node.children.get(seg)!;
    }
    node.leaves.push(leaf);
  };
  for (const e of endpoints) put(e.host, { id: `ep:${e.id}`, endpointId: e.id, method: e.method, pathTemplate: e.pathTemplate, hits: e.hitCount, documentedOnly: false });
  for (const d of documented) put(d.host || '(documented, any host)', { id: `doc:${d.id}`, endpointId: null, method: d.method, pathTemplate: d.pathTemplate, documentedOnly: true });
  return [...hosts.entries()].sort((a, b) => allLeaves(b[1]).length - allLeaves(a[1]).length).map(([h, t]) => [h, compress(t)]);
}

export function Surface() {
  const { programId = '' } = useParams();
  const [focus, setFocus] = useMapFocus();
  const q = useQuery({ queryKey: ['program', programId, 'surface'], queryFn: () => api.surface(programId) });
  const diff = useQuery({ queryKey: ['program', programId, 'surface-diff'], queryFn: () => surfaceDiffApi.get(programId) });
  const insight = useGraphInsight(programId);
  // Folders the user opened or closed; without a choice, big lists start with folders of more than 6 closed.
  const [toggled, setToggled] = useState<Map<string, boolean>>(new Map());
  const [allState, setAllState] = useState<'auto' | 'open' | 'closed'>('auto');
  const [showDocumented, setShowDocumented] = useState(true);
  const [showOutside, setShowOutside] = useState(false);
  const [needle, setNeedle] = useState('');
  const programs = useQuery({ queryKey: ['programs'], queryFn: api.programs });
  const scope = programs.data?.find((p) => p.id === programId)?.scope;
  // Documented endpoints on hosts this program does not cover are hidden with the refused hosts.
  const documentedAll = diff.data?.documentedNotSeen ?? [];
  const documentedHere = documentedAll.filter((d) => !d.host || hostInScope(scope, d.host));
  const outsideCount = (q.data?.refusedHosts.length ?? 0) + (documentedAll.length - documentedHere.length);
  const notSeen = documentedHere.length;
  const qc = useQueryClient();
  // Mark a whole folder in one go; the last change can be undone (each endpoint goes back to what it was).
  const [last, setLast] = useState<{ text: string; before: Map<ReviewStatus, string[]> } | null>(null);
  const mark = useMutation({
    mutationFn: async ({ ids, status, onlyUntested, text }: { ids: string[]; status: ReviewStatus; onlyUntested?: boolean; text: string }) => {
      const before = new Map<ReviewStatus, string[]>();
      for (const id of ids) {
        const was = insight.byId.get(id)?.review ?? 'untested';
        if (onlyUntested && was !== 'untested') continue;
        if (was !== status) before.set(was, [...(before.get(was) ?? []), id]);
      }
      const r = await insightApi.reviewMany(programId, { endpointIds: ids, status, ...(onlyUntested && { onlyUntested }) });
      return { text: `${text}: ${r.changed} endpoint${r.changed === 1 ? '' : 's'} changed.`, before };
    },
    onSuccess: (r) => { setLast(r); void qc.invalidateQueries({ queryKey: ['program', programId] }); },
  });
  const undo = useMutation({
    mutationFn: async (before: Map<ReviewStatus, string[]>) => {
      for (const [status, ids] of before) await insightApi.reviewMany(programId, { endpointIds: ids, status });
    },
    onSuccess: () => { setLast(null); void qc.invalidateQueries({ queryKey: ['program', programId] }); },
  });

  const tree = useMemo(() => {
    if (!q.data) return null;
    const n = needle.trim().toLowerCase();
    const match = (method: string, path: string) => !n || `${method} ${path}`.toLowerCase().includes(n);
    return buildTree(
      q.data.endpoints.filter((e) => match(e.method, e.pathTemplate)),
      (showDocumented ? (showOutside ? documentedAll : documentedHere) : []).filter((d) => match(d.method, d.pathTemplate)),
    );
  }, [q.data, needle, showDocumented, showOutside, documentedAll, documentedHere]);
  const total = useMemo(() => (tree ?? []).reduce((a, [, t]) => a + allLeaves(t).length, 0), [tree]);
  const searching = needle.trim() !== '';
  const isOpen = (id: string, size: number) => {
    if (searching) return true;
    const t = toggled.get(id);
    if (t !== undefined) return t;
    if (allState !== 'auto') return allState === 'open';
    return !(total > 40 && size > 6);
  };
  const flip = (id: string, size: number) => setToggled((m) => new Map(m).set(id, !isOpen(id, size)));
  const doneOf = (leaves: Leaf[]) => leaves.filter((l) => l.endpointId && isDone(insight.byId.get(l.endpointId))).length;

  const leafRow = (l: Leaf, prefix: string, depth: number) => {
    const below = prefix && l.pathTemplate.startsWith(prefix) && l.pathTemplate.length > prefix.length ? `…${l.pathTemplate.slice(prefix.length)}` : l.pathTemplate;
    const ins: EndpointInsight | undefined = l.endpointId ? insight.byId.get(l.endpointId) : undefined;
    return (
      <li key={l.id} style={{ paddingLeft: `${Math.min(depth, 6) * 0.9}rem` }}>
        <EndpointRow
          method={l.method}
          path={below}
          full={l.pathTemplate}
          hits={l.hits}
          insight={ins}
          identities={insight.identities}
          faded={l.documentedOnly}
          note={l.documentedOnly ? 'documented, never seen' : undefined}
          selected={Boolean(l.endpointId && focus === l.endpointId)}
          onSelect={l.endpointId ? () => setFocus(focus === l.endpointId ? null : l.endpointId) : undefined}
        />
      </li>
    );
  };

  const folder = (t: Trie, host: string, prefix: string, depth: number): ReactNode[] => {
    const out: ReactNode[] = t.leaves.map((l) => leafRow(l, prefix, depth));
    for (const c of [...t.children.values()].sort((a, b) => a.label.localeCompare(b.label))) {
      const leaves = allLeaves(c);
      const path = `${prefix}${c.label}`;
      // A folder with one endpoint and nothing deeper is just that endpoint.
      if (c.children.size === 0 && c.leaves.length === 1) {
        out.push(leafRow(c.leaves[0]!, prefix, depth));
        continue;
      }
      const id = `${host}${path}`;
      const open = isOpen(id, leaves.length);
      const docs = leaves.filter((l) => l.documentedOnly).length;
      const seen = leaves.filter((l) => !l.documentedOnly);
      out.push(
        <li key={`f:${id}`} style={{ paddingLeft: `${Math.min(depth, 6) * 0.9}rem` }} className="group/folder flex min-w-0 items-center gap-1">
          <button type="button" aria-expanded={open} onClick={() => flip(id, leaves.length)} className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-raised">
            {open ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-dim" aria-hidden /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-dim" aria-hidden />}
            <span className="min-w-0 truncate font-mono text-xs font-semibold text-ink">{c.label}</span>
            <span className="shrink-0 font-mono text-[11px] text-faint">{leaves.length}</span>
            {docs > 0 && <span className="hidden shrink-0 text-[10px] text-faint sm:inline">{docs} never seen</span>}
            {seen.length > 0 && <TestedBar className="ml-auto" done={doneOf(seen)} total={seen.length} />}
          </button>
          {seen.length > 0 && (
            <span className="flex shrink-0 gap-0.5 sm:opacity-0 sm:transition sm:group-hover/folder:opacity-100 sm:group-focus-within/folder:opacity-100">
              <button type="button" disabled={mark.isPending} onClick={() => mark.mutate({ ids: seen.map((l) => l.endpointId!), status: 'tested', text: `${path} marked tested` })} aria-label={`Mark everything in ${path} tested`} title={`Mark the ${seen.length} endpoints in ${path} tested`} className="inline-grid h-6 w-6 place-items-center rounded-md text-faint hover:bg-good/10 hover:text-good disabled:opacity-40"><Check className="h-3.5 w-3.5" /></button>
              <button type="button" disabled={mark.isPending} onClick={() => mark.mutate({ ids: seen.map((l) => l.endpointId!), status: 'skip', onlyUntested: true, text: `Untested in ${path} skipped` })} aria-label={`Skip the untested in ${path}`} title={`Skip what is not tested yet in ${path}; tested ones stay tested`} className="inline-grid h-6 w-6 place-items-center rounded-md text-faint hover:bg-raised hover:text-ink disabled:opacity-40"><SkipForward className="h-3.5 w-3.5" /></button>
            </span>
          )}
        </li>,
      );
      if (open) out.push(...folder(c, host, path, depth + 1));
    }
    return out;
  };

  if (q.data && q.data.endpoints.length === 0 && notSeen === 0) {
    return (
      <div>
        <MapHeader lens="surface" />
        <Empty title="Nothing to map yet" action={<GetStarted />}>Import traffic or an OpenAPI document first.</Empty>
      </div>
    );
  }

  // Untested static files (images, scripts, styles, fonts): one click to skip them all.
  const staticIds = (q.data?.endpoints ?? []).filter((e) => isStaticPath(e) && (insight.byId.get(e.id)?.review ?? 'untested') === 'untested').map((e) => e.id);
  const chip = (on: boolean, warn = false) => cn('rounded-lg border px-3 py-1.5 text-xs disabled:opacity-40', on ? (warn ? 'border-warn/60 bg-warn/10 text-ink' : 'border-accent/60 bg-accent/10 text-ink') : 'border-line bg-panel text-dim hover:text-ink');
  const anyClosed = (tree ?? []).some(([h, t]) => [...t.children.values()].some((c) => !isOpen(`${h}${c.label}`, allLeaves(c).length)));

  return (
    <div>
      <MapHeader lens="surface" />
      <div className="mb-3 flex flex-wrap items-center gap-2" role="toolbar" aria-label="List options">
        <label className="flex min-w-[14rem] flex-1 items-center gap-2 rounded-lg border border-line bg-panel px-2.5 py-1.5 text-xs text-dim focus-within:border-accent/60 sm:max-w-xs">
          <Search className="h-3.5 w-3.5" aria-hidden />
          <input aria-label="Find an endpoint" value={needle} onChange={(e) => setNeedle(e.target.value)} placeholder="Find an endpoint…" className="min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-faint" />
        </label>
        <button type="button" onClick={() => { setToggled(new Map()); setAllState(anyClosed ? 'open' : 'closed'); }} className={chip(false)}>
          {anyClosed ? 'Open all' : 'Close all'}
        </button>
        <button type="button" aria-pressed={showDocumented} onClick={() => setShowDocumented(!showDocumented)} disabled={notSeen === 0} title={notSeen ? 'Documented endpoints never seen in traffic' : 'Import an OpenAPI or Postman document to see what is documented but untested'} className={chip(showDocumented && notSeen > 0)}>
          Documented, never seen ({notSeen})
        </button>
        {staticIds.length > 0 && (
          <button type="button" disabled={mark.isPending} onClick={() => mark.mutate({ ids: staticIds, status: 'skip', onlyUntested: true, text: 'Static files skipped' })} title="Images, scripts, styles and fonts are rarely worth testing: mark the untested ones skipped" className={chip(false)}>
            Skip static files ({staticIds.length})
          </button>
        )}
        <button type="button" aria-pressed={showOutside} onClick={() => setShowOutside(!showOutside)} disabled={outsideCount === 0} title="Hosts outside this program's scope: refused traffic (never stored) and documented hosts the program does not cover" className={chip(showOutside, true)}>
          Out of scope ({outsideCount})
        </button>
      </div>
      {last && (
        <p role="status" className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-raised px-3 py-2 text-xs text-dim">
          {last.text}
          {last.before.size > 0 && <button type="button" disabled={undo.isPending} onClick={() => undo.mutate(last.before)} className="text-accent hover:underline">Undo</button>}
          <button type="button" onClick={() => setLast(null)} className="ml-auto text-faint hover:text-ink" aria-label="Dismiss">✕</button>
        </p>
      )}
      <div className={cn('grid items-start gap-4', focus && 'xl:grid-cols-[minmax(0,1fr)_20rem]')}>
        <div className="min-w-0 space-y-3">
          {tree?.map(([host, t]) => {
            const leaves = allLeaves(t);
            const seen = leaves.filter((l) => !l.documentedOnly);
            return (
              <section key={host} aria-label={`Host ${host}`} className="rounded-xl border border-line bg-panel px-3 py-2.5">
                <header className="mb-1 flex flex-wrap items-center gap-2 border-b border-line pb-2">
                  <Globe className="h-4 w-4 text-steel" aria-hidden />
                  <h3 className="font-mono text-sm font-semibold text-ink">{host}</h3>
                  <span className="text-xs text-dim">{seen.length} seen{leaves.length > seen.length ? ` · ${leaves.length - seen.length} only documented` : ''}</span>
                  {seen.length > 0 && <TestedBar className="ml-auto" done={doneOf(seen)} total={seen.length} />}
                </header>
                <ul aria-label={`Paths on ${host}`} className="space-y-0.5">{folder(t, host, '', 0)}</ul>
              </section>
            );
          })}
          {tree && tree.length === 0 && <p className="rounded-xl border border-dashed border-line px-4 py-6 text-sm text-dim">Nothing matches the search.</p>}
          {showOutside && (q.data?.refusedHosts.length ?? 0) > 0 && (
            <section aria-label="Out of scope hosts" className="rounded-xl border border-dashed border-line px-3 py-2.5">
              <h3 className="mb-1 text-xs font-semibold text-dim">Out of scope: refused, never stored</h3>
              <ul className="space-y-0.5">
                {q.data!.refusedHosts.map((r) => (
                  <li key={r.host} className="flex items-center gap-2 px-2 py-1 text-xs text-faint">
                    <Lock className="h-3.5 w-3.5" aria-hidden />
                    <span className="min-w-0 flex-1 truncate font-mono">{r.host}</span>
                    <span className="font-mono">{r.count} refused</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        {focus && <div className="hud xl:sticky xl:top-4"><FocusPanel programId={programId} /></div>}
      </div>
    </div>
  );
}

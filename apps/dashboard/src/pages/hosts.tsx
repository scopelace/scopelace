import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronLeft, ChevronRight, Globe, Search, X } from 'lucide-react';
import type React from 'react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { GetStarted } from '../components/get-started';
import { useGraphInsight } from '../components/graph/insight';
import { isDone, TestedBar } from '../components/map-parts';
import { Button, cn, Empty, ErrorNote, Method, PageHeader, Panel, StatusCode } from '../components/ui';
import { api, type Endpoint, graphApi, type HostRow, type Liveness } from '../lib/api';
import { buildHostTree, type HostNode } from '../lib/host-tree';

/** How alive a host is, from the strongest evidence any tool or the traffic gave. */
export const ALIVE: Record<Liveness, { label: string; badge: string; color: string; hint: string }> = {
  http: { label: 'answers HTTP', badge: 'live', color: 'var(--color-good)', hint: 'Seen in traffic or answered httpx.' },
  open: { label: 'ports open', badge: 'ports', color: 'var(--color-info)', hint: 'naabu, masscan or nmap found an open port; no HTTP seen yet.' },
  resolves: { label: 'resolves only', badge: 'dns', color: 'var(--color-warn)', hint: 'dnsx resolved it; nothing has answered yet. Probe it with httpx.' },
  dangling: { label: 'dangling CNAME', badge: 'cname!', color: 'var(--color-bad)', hint: 'Points at a name that does not resolve: a takeover candidate to check, never to claim without permission.' },
  dead: { label: 'does not resolve', badge: 'dead', color: 'var(--color-faint)', hint: 'dnsx got no address for it.' },
  unchecked: { label: 'not checked', badge: '?', color: 'var(--color-line-hot)', hint: 'A name from subfinder or Amass only. Run dnsx or httpx on it to know more.' },
};
const ALIVE_ORDER: Liveness[] = ['http', 'open', 'resolves', 'dangling', 'unchecked', 'dead'];

/*
 * Recon and traffic in one list: each root domain as a card, its hosts
 * nested under their parent subdomain (seen in traffic or found by tools),
 * in scope or not, each with how alive it is, its endpoints and how much of
 * it is tested. Plain layout, no canvas: nothing moves when the window does.
 */

type Show = { outOfScope: boolean; aliveOnly: boolean };

/** What a host card says under its name: alive, endpoints, ports, stack and TLS in one line, so nothing needs a card of its own. */
export function hostLine(h: HostRow) {
  if (!h.inScope) return 'out of scope: not tested, nothing stored';
  return [
    ALIVE[h.alive].label,
    h.endpoints ? `${h.endpoints} endpoint${h.endpoints === 1 ? '' : 's'}` : null,
    h.ports.length ? `ports ${h.ports.slice(0, 3).join(', ')}${h.ports.length > 3 ? '…' : ''}` : null,
    h.stack.length ? h.stack.slice(0, 2).join(', ') + (h.stack.length > 2 ? ` +${h.stack.length - 2}` : '') : null,
    h.tls.length ? `${h.tls.length} TLS issue${h.tls.length === 1 ? '' : 's'}` : null,
  ].filter(Boolean).join(' · ');
}

const keepRow = (show: Show) => (r: HostRow) => (show.outOfScope || r.inScope) && (!show.aliveOnly || !r.inScope || r.alive === 'http' || r.alive === 'open' || r.alive === 'dangling');
/** Domains with more hosts than this start with their subdomain groups folded. */
const FOLD_AT = 25;

export function HostsPage() {
  const { programId = '' } = useParams();
  const q = useQuery({ queryKey: ['program', programId, 'hosts'], queryFn: () => graphApi.hosts(programId) });
  // Out-of-scope names stay hidden until asked for: the picture is what you may test.
  const [show, setShow] = useState<Show>({ outOfScope: false, aliveOnly: false });
  const [find, setFind] = useState('');
  // One domain, or '' for all of them.
  const [domain, setDomain] = useState('');
  const domains = useMemo(() => {
    const m = new Map<string, { hosts: number; inScope: number }>();
    for (const h of q.data ?? []) {
      if (!show.outOfScope && !h.inScope) continue;
      const d = m.get(h.domain) ?? { hosts: 0, inScope: 0 };
      d.hosts += 1;
      if (h.inScope) d.inScope += 1;
      m.set(h.domain, d);
    }
    return [...m.entries()].sort((a, b) => b[1].inScope - a[1].inScope || b[1].hosts - a[1].hosts || a[0].localeCompare(b[0]));
  }, [q.data, show.outOfScope]);
  const current = domain && domains.some(([d]) => d === domain) ? domain : '';
  const step = (dir: 1 | -1) => {
    if (domains.length < 2) return;
    const i = domains.findIndex(([d]) => d === current);
    const next = i === -1 ? (dir === 1 ? 0 : domains.length - 1) : i + dir;
    setDomain(next < 0 || next >= domains.length ? '' : domains[next]![0]);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
      if (e.key === ']') step(1);
      if (e.key === '[') step(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const needle = find.trim().toLowerCase();
  const shown = useMemo(
    () => (q.data ?? []).filter((h) => (!current || h.domain === current) && (!needle || h.host.toLowerCase().includes(needle))),
    [q.data, current, needle],
  );
  const hiddenOut = (q.data ?? []).filter((h) => !h.inScope).length;
  const [copied, setCopied] = useState(false);
  const eps = useQuery({ queryKey: ['program', programId, 'endpoints'], queryFn: () => api.endpoints(programId) });
  const insight = useGraphInsight(programId);
  // Endpoints per bare host (no port), for the tested bars and the panel.
  const byHost = useMemo(() => {
    const m = new Map<string, Endpoint[]>();
    for (const e of eps.data ?? []) {
      const h = e.host.toLowerCase().replace(/:\d+$/, '');
      m.set(h, [...(m.get(h) ?? []), e]);
    }
    return m;
  }, [eps.data]);
  const tested = (hosts: HostRow[]) => {
    let done = 0;
    let total = 0;
    for (const h of hosts) for (const e of byHost.get(h.host) ?? []) { total += 1; if (isDone(insight.byId.get(e.id))) done += 1; }
    return { done, total };
  };
  const [picked, setPicked] = useState<string | null>(null);
  const pickedRow = (q.data ?? []).find((h) => h.host === picked) ?? null;
  const [params, setParams] = useSearchParams();
  const asTable = params.get('view') === 'table';
  const groups = useMemo(() => buildHostTree(shown.filter(keepRow(show))), [shown, show]);
  const order = new Map(domains.map(([d], i) => [d, i]));
  groups.sort((a, b) => (order.get(a.domain) ?? 0) - (order.get(b.domain) ?? 0));
  // Folded or open per group; a big domain starts folded, a small one open.
  const [flipped, setFlipped] = useState<Set<string>>(new Set());
  const counts = useMemo(() => {
    const c = Object.fromEntries(ALIVE_ORDER.map((k) => [k, 0])) as Record<Liveness, number>;
    for (const h of shown) if (h.inScope) c[h.alive] += 1;
    return c;
  }, [shown]);
  // In-scope names nobody has probed yet, one per line: ready to paste into httpx or dnsx on your tools machine.
  const toProbe = useMemo(() => shown.filter((h) => h.inScope && (h.alive === 'unchecked' || h.alive === 'resolves')).map((h) => h.host), [shown]);

  const toggle = (k: keyof Show, label: string) => (
    <button key={k} type="button" aria-pressed={show[k]} onClick={() => setShow({ ...show, [k]: !show[k] })} className={cn('rounded-md border px-2.5 py-1 text-xs', show[k] ? 'border-accent/60 bg-accent/10 text-ink' : 'border-line text-faint line-through hover:text-ink')}>
      <span className={cn('mr-1.5 inline-block h-2 w-2 rounded-[2px] align-middle', show[k] ? 'bg-accent' : 'border border-line-hot')} aria-hidden />{label}
    </button>
  );

  const renderNode = (n: HostNode, depth: number, big: boolean): React.ReactNode => {
    const hasKids = n.children.length > 0;
    const startOpen = !big || depth === 0 || n.count <= 3 || Boolean(needle);
    const open = hasKids && (flipped.has(n.name) ? !startOpen : startOpen);
    const flip = () => setFlipped((s) => { const x = new Set(s); if (x.has(n.name)) x.delete(n.name); else x.add(n.name); return x; });
    const parentName = depth === 0 ? '' : n.name.slice(n.label.length);
    return (
      <li key={n.name}>
        <div className="flex min-w-0 items-center gap-1" style={{ paddingLeft: `${Math.min(depth, 4) * 14}px` }}>
          {hasKids ? (
            <button type="button" onClick={flip} aria-expanded={open} aria-label={`${open ? 'Fold' : 'Open'} ${n.name}`} className="grid h-5 w-5 shrink-0 place-items-center rounded text-dim hover:bg-raised hover:text-ink">
              {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            </button>
          ) : <span className="w-5 shrink-0" aria-hidden />}
          {n.host ? (
            <HostLine
              h={n.host}
              label={depth === 0 ? n.name : n.label}
              rest={parentName}
              extra={hasKids && !open ? `+${n.count - 1}` : undefined}
              tested={tested([n.host])}
              selected={picked === n.host.host}
              onSelect={() => setPicked(picked === n.host!.host ? null : n.host!.host)}
            />
          ) : (
            <button type="button" onClick={flip} className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-raised">
              <span className="min-w-0 truncate font-mono text-xs text-dim">*.{depth === 0 ? n.name : <><span className="text-ink">{n.label}</span>{parentName}</>}</span>
              <span className="shrink-0 rounded-md border border-line px-1.5 font-mono text-[10px] text-faint">{n.count} host{n.count === 1 ? '' : 's'}</span>
            </button>
          )}
        </div>
        {open && <ul>{n.children.map((c) => renderNode(c, depth + 1, big))}</ul>}
      </li>
    );
  };

  return (
    <div>
      <PageHeader
        title="Hosts & subdomains"
        help="hosts"
        action={
          <div className="inline-flex rounded-lg border border-line bg-panel p-0.5" role="group" aria-label="Hosts view">
            {(['grouped', 'table'] as const).map((v) => (
              <button key={v} type="button" aria-pressed={asTable === (v === 'table')} onClick={() => setParams(v === 'table' ? { view: v } : {}, { replace: true })} className={cn('rounded-md px-3 py-1 text-xs capitalize', asTable === (v === 'table') ? 'bg-raised font-medium text-ink shadow-sm' : 'text-dim hover:text-ink')}>{v}</button>
            ))}
          </div>
        }
        subtitle="Every host from traffic and from tools (subfinder, Amass, dnsx, httpx, naabu, nmap, WhatWeb…), under its domain and parent subdomain, with how alive it is and how much of it is tested. Out-of-scope hosts are shown by name only; add one to the scope only when the program confirms it." />
      {domains.length > 1 && (
        <nav className="mb-3 flex flex-wrap items-center gap-1.5 text-xs" aria-label="Domains">
          <button type="button" onClick={() => step(-1)} aria-label="Previous domain" title="Previous domain ( [ )" className="grid h-7 w-7 place-items-center rounded-md border border-line text-dim hover:text-ink"><ChevronLeft className="h-4 w-4" /></button>
          <button type="button" onClick={() => step(1)} aria-label="Next domain" title="Next domain ( ] )" className="grid h-7 w-7 place-items-center rounded-md border border-line text-dim hover:text-ink"><ChevronRight className="h-4 w-4" /></button>
          <button type="button" aria-pressed={current === ''} onClick={() => setDomain('')} className={cn('rounded-full border px-3 py-1 text-xs transition', current === '' ? 'border-accent/60 bg-accent/10 text-ink' : 'border-line text-dim hover:border-line-hot hover:text-ink')}>All domains</button>
          {domains.map(([d, n]) => (
            <button key={d} type="button" aria-pressed={current === d} onClick={() => setDomain(d)} className={cn('rounded-full border px-3 py-1 text-xs transition font-mono', current === d ? 'border-accent/60 bg-accent/10 text-ink' : 'border-line text-dim hover:border-line-hot hover:text-ink')}>
              {d} <span className="text-faint">{n.inScope}/{n.hosts}</span>
            </button>
          ))}
        </nav>
      )}
      {q.data && q.data.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2" role="toolbar" aria-label="Host options">
          <label className="flex min-w-[12rem] flex-1 items-center gap-2 rounded-lg border border-line bg-panel px-2.5 py-1.5 text-xs text-dim focus-within:border-accent/60 sm:max-w-xs">
            <Search className="h-3.5 w-3.5" aria-hidden />
            <input aria-label="Find a host" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a host…" className="min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-faint" />
          </label>
          <span className="text-xs text-dim">Show</span>{toggle('outOfScope', 'Out of scope')}{toggle('aliveOnly', 'Alive only')}
        </div>
      )}
      {q.data && q.data.some((h) => h.inScope) && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs" aria-label="How alive the in-scope hosts are">
          {ALIVE_ORDER.filter((k) => counts[k] > 0).map((k) => (
            <span key={k} title={ALIVE[k].hint} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-panel px-2.5 py-1">
              <span className="h-2 w-2 rounded-full" style={{ background: ALIVE[k].color }} aria-hidden />
              {ALIVE[k].label} <span className="font-mono text-ink">{counts[k]}</span>
            </span>
          ))}
          {!show.outOfScope && hiddenOut > 0 && (
            <button type="button" onClick={() => setShow({ ...show, outOfScope: true })} className="text-faint hover:text-ink" title="Names seen in traffic or tools that are outside the scope: shown by name only">
              {hiddenOut} out-of-scope host{hiddenOut === 1 ? '' : 's'} hidden · show
            </button>
          )}
          {toProbe.length > 0 && (
            <button
              type="button"
              onClick={() => void navigator.clipboard.writeText(`${toProbe.join('\n')}\n`).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}
              title="In-scope hosts that nothing has answered for yet, one per line, to feed httpx -l or dnsx -l on your tools machine"
              className="rounded-md border border-line px-2.5 py-1 text-dim hover:border-accent hover:text-ink"
            >
              {copied ? 'Copied' : `Copy ${toProbe.length} host${toProbe.length === 1 ? '' : 's'} to probe`}
            </button>
          )}
        </div>
      )}
      {q.data?.length === 0 ? (
        <Empty title="No hosts yet" action={<GetStarted />}>Import traffic, or drop recon results (subfinder, httpx, naabu…) in the program&apos;s folder.</Empty>
      ) : q.data && !asTable ? (
        <div className={cn('grid items-start gap-4', pickedRow && 'xl:grid-cols-[minmax(0,1fr)_20rem]')}>
          <ul aria-label="Hosts by domain" className={cn('grid min-w-0 items-start gap-3', pickedRow ? '2xl:grid-cols-2' : 'lg:grid-cols-2')}>
            {groups.map((g) => {
              const t = tested(g.hosts.filter((h) => h.inScope));
              const live = g.hosts.filter((h) => h.inScope && (h.alive === 'http' || h.alive === 'open')).length;
              const inScope = g.hosts.filter((h) => h.inScope).length;
              const big = g.hosts.length > FOLD_AT;
              const top = g.root.host ? [g.root] : g.root.children;
              return (
                <li key={g.domain} aria-label={`Domain ${g.domain}`} className="min-w-0 rounded-xl border border-line bg-panel px-3 py-2.5">
                  <header className="mb-1.5 flex flex-wrap items-center gap-2">
                    <Globe className="h-4 w-4 shrink-0 text-accent" aria-hidden />
                    <h3 className="min-w-0 truncate font-mono text-sm font-semibold text-ink">{g.domain}</h3>
                    <span className="text-[11px] text-dim">{g.hosts.length} host{g.hosts.length === 1 ? '' : 's'} · {inScope} in scope · {live} live</span>
                    {t.total > 0 && <TestedBar className="ml-auto" done={t.done} total={t.total} />}
                  </header>
                  <ul className="space-y-0.5">
                    {g.root.host
                      ? renderNode(g.root, 0, big)
                      : top.map((c) => renderNode(c, 0, big))}
                  </ul>
                </li>
              );
            })}
            {groups.length === 0 && <li className="rounded-xl border border-dashed border-line px-4 py-6 text-sm text-dim lg:col-span-2">No host matches. Clear the search or the switches above.</li>}
          </ul>
          {pickedRow && (
            <div className="xl:sticky xl:top-4">
              <HostPanel programId={programId} host={pickedRow} list={byHost.get(pickedRow.host) ?? []} onClose={() => setPicked(null)} />
            </div>
          )}
        </div>
      ) : null}
      {q.data && q.data.length > 0 && asTable && (
        <Panel title={current ? `Hosts under ${current}` : 'All hosts'}>
          <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-dim"><tr><th className="pb-2 font-normal">Host</th><th className="pb-2 font-normal">Scope</th><th className="pb-2 font-normal">Alive</th><th className="pb-2 font-normal">Endpoints</th><th className="pb-2 font-normal">Ports</th><th className="pb-2 font-normal">Stack</th><th className="pb-2 font-normal">Found by</th><th className="pb-2 font-normal" /></tr></thead>
            <tbody>
              {shown.filter(keepRow(show)).map((h) => (
                <tr key={h.host} className="border-t border-line align-top">
                  <td className="py-1.5 font-mono text-xs">{h.host}<div className="text-[10px] text-faint">{h.domain}</div></td>
                  <td className={cn('text-xs', h.inScope ? 'text-good' : 'text-faint')}>{h.inScope ? 'in scope' : 'out'}</td>
                  <td className="text-xs" title={ALIVE[h.alive].hint}>{h.inScope ? <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: ALIVE[h.alive].color }} aria-hidden />{ALIVE[h.alive].label}</span> : <span className="text-faint">·</span>}</td>
                  <td className="text-xs">{h.endpoints ? <Link className="hover:text-accent" to={`/p/${programId}/endpoints?q=${encodeURIComponent(h.host)}`}>{h.endpoints}</Link> : '·'}</td>
                  <td className="font-mono text-xs">{h.ports.join(', ') || '·'}</td>
                  <td className="text-xs text-dim">{h.stack.join(', ') || '·'}</td>
                  <td className="text-xs text-faint">{h.sources.join(', ')}</td>
                  <td className="py-1 text-right"><ScopeButton programId={programId} host={h.host} inScope={h.inScope} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </Panel>
      )}
    </div>
  );
}

/** One host on its domain card: alive dot, name, endpoints and tested bar. */
function HostLine({ h, label, rest, extra, tested, selected, onSelect }: {
  h: HostRow;
  label: string;
  rest: string;
  extra?: string | undefined;
  tested: { done: number; total: number };
  selected: boolean;
  onSelect: () => void;
}) {
  const a = ALIVE[h.alive];
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      title={`${h.host}: ${hostLine(h)}`}
      className={cn('flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1 text-left', selected ? 'bg-accent/10 ring-1 ring-accent/50' : 'hover:bg-raised')}
    >
      <span className={cn('h-2 w-2 shrink-0 rounded-full', h.alive === 'unchecked' && 'border border-dashed border-line-hot')} style={h.inScope && h.alive !== 'unchecked' ? { background: a.color } : undefined} aria-hidden />
      <span className={cn('min-w-0 flex-1 truncate font-mono text-xs', h.inScope ? 'text-ink' : 'text-faint')}>
        {label}<span className="text-faint">{rest}</span>
      </span>
      {extra && <span className="shrink-0 font-mono text-[10px] text-faint">{extra}</span>}
      {!h.inScope ? (
        <span className="shrink-0 rounded border border-line px-1 text-[10px] text-faint">out of scope</span>
      ) : (
        <>
          <span className="hidden shrink-0 rounded border border-line px-1 font-mono text-[10px] text-dim sm:inline" title={a.hint}>{a.badge}</span>
          {h.ports.length > 0 && <span className="hidden shrink-0 font-mono text-[10px] text-faint md:inline">:{h.ports.slice(0, 2).join(',')}{h.ports.length > 2 ? '…' : ''}</span>}
          {h.tls.length > 0 && <span className="shrink-0 font-mono text-[10px] text-warn" title={h.tls.join('; ')}>TLS</span>}
          {tested.total > 0
            ? <TestedBar compact done={tested.done} total={tested.total} />
            : <span className="hidden shrink-0 text-[10px] text-faint sm:inline">no endpoints</span>}
        </>
      )}
    </button>
  );
}

/** One host beside the cards: how alive, who found it, its endpoints, services, stack and TLS, and the way to its endpoints. */
function HostPanel({ programId, host: h, list, onClose }: { programId: string; host: HostRow; list: Endpoint[]; onClose: () => void }) {
  const sorted = [...list].sort((a, b) => a.pathTemplate.localeCompare(b.pathTemplate) || a.method.localeCompare(b.method));
  const all = `/p/${programId}/endpoints?q=${encodeURIComponent(h.host)}`;
  const row = (label: string, value: string) => (
    <div className="flex gap-2 py-0.5"><dt className="w-20 shrink-0 text-faint">{label}</dt><dd className="min-w-0 break-words text-ink">{value}</dd></div>
  );
  return (
    <section className="hud overflow-hidden !bg-panel" aria-label={`Host ${h.host}`}>
      <header className="flex items-center justify-between border-b border-line px-3 py-2">
        <span className="min-w-0 truncate font-mono text-xs text-ink">{h.host}</span>
        <button type="button" onClick={onClose} className="text-dim hover:text-ink" aria-label="Close"><X className="h-4 w-4" /></button>
      </header>
      <dl className="border-b border-line px-3 py-2 text-xs">
        {row('Scope', h.inScope ? 'in scope' : 'out of scope: not tested, nothing stored')}
        {h.inScope && row('Alive', ALIVE[h.alive].label)}
        {row('Found by', h.sources.filter((x) => x !== 'refused').join(', ') || 'traffic')}
        {h.ports.length > 0 && row('Ports', h.ports.join(', '))}
        {h.stack.length > 0 && row('Stack', h.stack.join(', '))}
        {h.tls.length > 0 && row('TLS', h.tls.join('; '))}
      </dl>
      <div className="flex justify-end border-b border-line px-3 py-2"><ScopeButton programId={programId} host={h.host} inScope={h.inScope} /></div>
      {list.length > 0 && (
        <div className="border-b border-line px-3 py-2">
          <Link to={all} className="inline-flex items-center gap-1.5 rounded-md border border-accent bg-accent px-3 py-1.5 text-xs font-medium text-on-accent hover:bg-accent-strong">Open all {list.length} in Endpoints →</Link>
        </div>
      )}
      <ul className="divide-y divide-line" aria-label={`Endpoints of ${h.host}`}>
        {sorted.slice(0, 12).map((e) => (
          <li key={e.id}>
            <Link to={`${all}&ep=${e.id}`} className="flex items-center gap-2 px-3 py-1.5 text-xs hover:bg-raised">
              <Method m={e.method} />
              <span className="min-w-0 flex-1 truncate font-mono text-ink">{e.pathTemplate}</span>
              <span className="shrink-0 text-dim">{e.hitCount}</span>
              {e.statuses[0] !== undefined && <StatusCode s={e.statuses[0]} />}
            </Link>
          </li>
        ))}
        {sorted.length > 12 && <li className="px-3 py-2 text-xs text-faint">+{sorted.length - 12} more in Endpoints</li>}
        {sorted.length === 0 && <li className="px-3 py-2 text-xs text-dim">No endpoints recorded for this host yet.</li>}
      </ul>
    </section>
  );
}

/**
 * Add a host to the scope, or take it out, right where it is seen. Adding
 * is for hosts the program confirms; removing takes out an include rule for
 * exactly this host, or adds an exclusion when a wildcard covers it. Both
 * ask for the password; history already stored for the host stays.
 */
function ScopeButton({ programId, host, inScope }: { programId: string; host: string; inScope: boolean }) {
  const qc = useQueryClient();
  const programs = useQuery({ queryKey: ['programs'], queryFn: api.programs });
  const [asking, setAsking] = useState(false);
  const program = programs.data?.find((p) => p.id === programId);
  const change = useMutation({
    mutationFn: () => {
      const scope = program!.scope;
      const today = new Date().toISOString().slice(0, 10);
      const exact = scope.rules.findIndex((r) => r.kind === 'include' && r.host.toLowerCase() === host && !r.paths && !r.ports);
      const rules = inScope
        ? exact !== -1
          ? scope.rules.filter((_, i) => i !== exact)
          : [...scope.rules, { kind: 'exclude' as const, host, note: `Taken out on Hosts & subdomains on ${today}` }]
        : [...scope.rules.filter((r) => !(r.kind === 'exclude' && r.host.toLowerCase() === host && !r.paths && !r.ports)), { kind: 'include' as const, host, schemes: ['https', 'http'], note: `Added on Hosts & subdomains on ${today}` }];
      return api.updateScope(programId, { ...scope, rules });
    },
    onSuccess: () => {
      setAsking(false);
      void qc.invalidateQueries({ queryKey: ['programs'] });
      void qc.invalidateQueries({ queryKey: ['program', programId] });
    },
  });
  if (!program) return null;
  if (!asking) {
    return (
      <button type="button" onClick={() => setAsking(true)} className={cn('rounded border px-2 py-0.5 text-[11px]', inScope ? 'border-line text-dim hover:border-bad hover:text-bad' : 'border-accent/50 text-accent hover:bg-accent/10')}>
        {inScope ? 'Remove from scope' : 'Add to scope…'}
      </button>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-1.5 text-[11px]" role="group" aria-label={`Confirm scope change for ${host}`}>
      <span className="text-dim">{inScope ? 'Stop storing new traffic for it?' : 'Program confirmed it?'}</span>
      <Button tone={inScope ? 'danger' : 'primary'} className="px-2 py-0.5 text-[11px]" disabled={change.isPending} onClick={() => change.mutate()}>{inScope ? 'Remove' : 'Add'}</Button>
      <Button className="px-2 py-0.5 text-[11px]" onClick={() => setAsking(false)}>Cancel</Button>
      <ErrorNote error={change.error} />
    </span>
  );
}

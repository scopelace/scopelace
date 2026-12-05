import { LayoutGrid, Rows3, Search } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CaseFile, EndpointRef } from '../../lib/api';
import { isStaticPath } from '../../lib/static-path';
import { cn, Method } from '../ui';
import { readablePath } from '../../lib/readable-path';

/*
 * The endpoint's neighbourhood as cards: the endpoint in the middle, one card
 * per kind of link around it, joined by curved lines. Each card lists the
 * linked endpoints with the value that links them, so nothing overlaps and
 * every label is readable however many endpoints there are. Static files
 * (images, scripts, styles) are folded into one dim card, and "same token"
 * only lists endpoints not already linked in a more specific way.
 */

export type Related = CaseFile['related'][number];
type GroupId = 'issued-by' | 'shares-id' | 'issues-to' | 'same-credential' | 'static';
interface Row { ep: EndpointRef; rels: Related[] }
interface Group { id: GroupId; title: string; hint: string; color: string; rows: Row[] }

const META: Record<GroupId, { title: string; hint: string; color: string; side: 'left' | 'right' }> = {
  'issued-by': { title: 'Token from', hint: 'Endpoints that returned the token or cookie this one is called with.', color: 'var(--color-accent)', side: 'left' },
  'shares-id': { title: 'Shares object IDs', hint: 'An ID from one path appears in the other. Worth an access check.', color: 'var(--color-violet)', side: 'left' },
  'issues-to': { title: 'Token to', hint: 'Endpoints later called with a token or cookie this one returned.', color: 'var(--color-accent)', side: 'right' },
  'same-credential': { title: 'Same token, nothing more', hint: 'Called with the same login only. A weak link.', color: 'var(--color-warn)', side: 'right' },
  static: { title: 'Static files', hint: 'Images, scripts and styles fetched with the same login.', color: 'var(--color-faint)', side: 'right' },
};
const ROWS = 5;
const SHORT: Record<GroupId, string> = { 'issued-by': 'Token from', 'shares-id': 'Object IDs', 'issues-to': 'Token to', 'same-credential': 'Same token', static: 'Static' };

function groupsOf(related: Related[]): Group[] {
  const buckets = new Map<GroupId, Map<string, Row>>();
  const put = (g: GroupId, r: Related) => {
    const m = buckets.get(g) ?? new Map<string, Row>();
    const row = m.get(r.endpoint.id) ?? { ep: r.endpoint, rels: [] };
    row.rels.push(r);
    m.set(r.endpoint.id, row);
    buckets.set(g, m);
  };
  const strong = new Set<string>();
  for (const r of related) {
    if (isStaticPath(r.endpoint) && r.kind !== 'shares-id') put('static', r);
    else if (r.kind === 'shares-id') { put('shares-id', r); strong.add(r.endpoint.id); }
    else if (r.kind === 'issues') { put(r.direction === 'issued-by' ? 'issued-by' : 'issues-to', r); strong.add(r.endpoint.id); }
  }
  for (const r of related) if (r.kind === 'same-credential' && !isStaticPath(r.endpoint) && !strong.has(r.endpoint.id)) put('same-credential', r);
  return (Object.keys(META) as GroupId[])
    .filter((id) => buckets.get(id)?.size)
    .map((id) => ({ id, ...META[id], rows: [...buckets.get(id)!.values()].sort((a, b) => b.rels.length - a.rels.length || a.ep.pathTemplate.localeCompare(b.ep.pathTemplate)) }));
}

function GroupCard({ g, selected, onSelect, cardRef }: { g: Group; selected: string | null; onSelect: (id: string) => void; cardRef: (el: HTMLElement | null) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? g.rows : g.rows.slice(0, ROWS);
  const muted = g.id === 'static' || g.id === 'same-credential';
  return (
    <section ref={cardRef} aria-label={g.title} className={cn('rounded-xl border bg-panel/95 px-3 py-2.5 shadow-sm backdrop-blur', muted ? 'border-line' : 'border-line-hot')}>
      <header className="flex items-center gap-2">
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: g.color }} aria-hidden />
        <h3 className={cn('text-sm font-semibold', muted ? 'text-dim' : 'text-ink')}>{g.title}</h3>
        <span className="ml-auto rounded-md border border-line px-1.5 font-mono text-[11px] text-dim">{g.rows.length}</span>
      </header>
      <p className="mt-0.5 text-[11px] leading-snug text-faint">{g.hint}</p>
      <ul className="mt-2 space-y-0.5">
        {shown.map((r) => {
          const ev = [...new Set(r.rels.flatMap((x) => x.evidence))];
          return (
            <li key={r.ep.id}>
              <button
                type="button"
                onClick={() => onSelect(r.ep.id)}
                aria-pressed={selected === r.ep.id}
                title={`${r.ep.method} ${r.ep.pathTemplate}`}
                className={cn('flex w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-xs transition', selected === r.ep.id ? 'bg-accent/10 ring-1 ring-accent/50' : 'hover:bg-raised')}
              >
                <Method m={r.ep.method} />
                <span className={cn('min-w-0 flex-1 truncate font-mono', muted ? 'text-dim' : 'text-ink')} dir="rtl"><bdi>{readablePath(r.ep.pathTemplate)}</bdi></span>
                {ev[0] && g.id !== 'static' && <code className="max-w-[7rem] shrink-0 truncate rounded border border-line px-1 font-mono text-[10px] text-dim">{ev[0]}{ev.length > 1 ? ` +${ev.length - 1}` : ''}</code>}
              </button>
            </li>
          );
        })}
      </ul>
      {g.rows.length > ROWS && (
        <button type="button" onClick={() => setAll(!all)} className="mt-1 px-1.5 text-[11px] text-accent hover:underline">
          {all ? 'Show fewer' : `Show ${g.rows.length - ROWS} more`}
        </button>
      )}
    </section>
  );
}

export function ConnectionBoard({ center, related, selected, onSelect, params = [], label = 'Connections' }: { center: EndpointRef; related: Related[]; selected: string | null; onSelect: (id: string) => void; params?: string[]; label?: string }) {
  const [q, setQ] = useState('');
  const [off, setOff] = useState<Set<GroupId>>(() => new Set());
  const [view, setView] = useState<'cards' | 'table'>(() => (new Set(related.map((r) => r.endpoint.id)).size > 40 ? 'table' : 'cards'));
  const allGroups = useMemo(() => groupsOf(related), [related]);
  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return allGroups
      .filter((g) => !off.has(g.id))
      .map((g) => (needle ? { ...g, rows: g.rows.filter((r) => `${r.ep.method} ${r.ep.host}${r.ep.pathTemplate} ${r.rels.flatMap((x) => x.evidence).join(' ')}`.toLowerCase().includes(needle)) } : g))
      .filter((g) => g.rows.length);
  }, [allGroups, off, q]);
  const sides = useMemo(() => {
    const left = groups.filter((g) => META[g.id].side === 'left');
    const right = groups.filter((g) => META[g.id].side === 'right');
    // Keep both sides in use so the lines fan out evenly.
    if (!left.length && right.length > 1) left.push(right.shift()!);
    if (!right.length && left.length > 1) right.unshift(left.pop()!);
    return { left, right };
  }, [groups]);
  const linked = new Set(related.map((r) => r.endpoint.id)).size;

  const box = useRef<HTMLDivElement>(null);
  const mid = useRef<HTMLDivElement>(null);
  const cards = useRef(new Map<GroupId, HTMLElement>());
  const [lines, setLines] = useState<{ id: GroupId; d: string; color: string; a: [number, number]; b: [number, number] }[]>([]);

  useLayoutEffect(() => {
    const root = box.current;
    if (!root) return;
    const draw = () => {
      const c = mid.current;
      if (view !== 'cards') return setLines([]);
      if (!c || getComputedStyle(root).getPropertyValue('--board-lines').trim() !== '1') return setLines([]);
      const o = root.getBoundingClientRect();
      const m = c.getBoundingClientRect();
      const out: typeof lines = [];
      const fan = (list: Group[], side: 'left' | 'right') =>
        list.forEach((g, i) => {
          const el = cards.current.get(g.id);
          if (!el) return;
          const r = el.getBoundingClientRect();
          // Spread the ports down the centre card's edge, one per group.
          const y1 = m.top - o.top + (m.height * (i + 1)) / (list.length + 1);
          const x1 = side === 'left' ? m.left - o.left : m.right - o.left;
          const x2 = side === 'left' ? r.right - o.left : r.left - o.left;
          const y2 = r.top - o.top + Math.min(28, r.height / 2);
          const dx = (x1 - x2) / 2;
          out.push({ id: g.id, color: g.color, a: [x1, y1], b: [x2, y2], d: `M${x1},${y1} C${x1 - dx},${y1} ${x2 + dx},${y2} ${x2},${y2}` });
        });
      fan(sides.left, 'left');
      fan(sides.right, 'right');
      setLines(out);
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(root);
    cards.current.forEach((el) => ro.observe(el));
    return () => ro.disconnect();
  }, [sides, view]);

  const col = (list: Group[]) => (
    <div className="flex min-w-0 flex-col justify-center gap-4">
      {list.map((g) => <GroupCard key={g.id} g={g} selected={selected} onSelect={onSelect} cardRef={(el) => (el ? cards.current.set(g.id, el) : cards.current.delete(g.id))} />)}
    </div>
  );

  const chip = (on: boolean) => cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] transition', on ? 'border-line-hot bg-raised text-ink' : 'border-line text-faint line-through');
  const toolbar = (
    <div className="mb-2 flex flex-wrap items-center gap-2" role="toolbar" aria-label={`${label} filters`}>
      <label className="flex min-w-[12rem] flex-1 items-center gap-2 rounded-lg border border-line bg-raised px-2.5 py-1 text-xs text-dim focus-within:border-accent/60 sm:max-w-xs">
        <Search className="h-3.5 w-3.5" aria-hidden />
        <input aria-label="Filter linked endpoints" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by path, host or linking value…" className="min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-faint" />
      </label>
      <div className="flex flex-wrap gap-1" role="group" aria-label="Kinds of link">
        {allGroups.map((g) => (
          <button key={g.id} type="button" aria-pressed={!off.has(g.id)} onClick={() => setOff((o) => { const n = new Set(o); if (n.has(g.id)) n.delete(g.id); else n.add(g.id); return n; })} className={chip(!off.has(g.id))}>
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: g.color }} aria-hidden />{SHORT[g.id]} <span className="font-mono text-faint">{g.rows.length}</span>
          </button>
        ))}
      </div>
      <div className="ml-auto inline-flex rounded-lg border border-line bg-panel p-0.5" role="group" aria-label={`${label} view`}>
        {(['cards', 'table'] as const).map((v) => (
          <button key={v} type="button" aria-label={v === 'cards' ? 'Show links as cards' : 'Show links as a table'} aria-pressed={view === v} onClick={() => setView(v)} className={cn('inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs capitalize', view === v ? 'bg-raised font-medium text-ink' : 'text-dim hover:text-ink')}>
            {v === 'cards' ? <LayoutGrid className="h-3.5 w-3.5" aria-hidden /> : <Rows3 className="h-3.5 w-3.5" aria-hidden />}{v}
          </button>
        ))}
      </div>
    </div>
  );
  const empty = !groups.length && <p className="rounded-xl border border-dashed border-line px-4 py-5 text-sm text-dim">Nothing matches the filter.</p>;

  if (view === 'table') {
    const rows = groups.flatMap((g) => g.rows.map((r) => ({ g, r })));
    return (
      <div className="min-w-0">
        {toolbar}
        {empty || (
          <div className="max-h-[32rem] overflow-auto rounded-xl border border-line">
            {/* Fixed columns: a long path or value is cut inside its own column, never drawn over the next. */}
            <table className="w-full min-w-[36rem] table-fixed text-xs" aria-label={`${label} table`}>
              <colgroup><col /><col className="w-40" /><col className="w-48" /><col className="w-14" /></colgroup>
              <thead className="sticky top-0 bg-panel text-left text-[10px] uppercase tracking-[0.1em] text-faint">
                <tr><th className="px-3 py-2 font-medium">Endpoint</th><th className="px-3 py-2 font-medium">Link</th><th className="px-3 py-2 font-medium">Linking values</th><th className="px-3 py-2 text-right font-medium">Seen</th></tr>
              </thead>
              <tbody>
                {rows.map(({ g, r }) => {
                  const ev = [...new Set(r.rels.flatMap((x) => x.evidence))];
                  return (
                    <tr key={`${g.id}:${r.ep.id}`} aria-selected={selected === r.ep.id} onClick={() => onSelect(r.ep.id)} className={cn('cursor-pointer border-t border-line', selected === r.ep.id ? 'bg-accent/10' : 'hover:bg-raised')}>
                      <td className="overflow-hidden px-3 py-1.5">
                        <button type="button" title={`${r.ep.method} ${r.ep.pathTemplate}`} onClick={(e) => { e.stopPropagation(); onSelect(r.ep.id); }} className="flex w-full min-w-0 items-center gap-1.5 text-left">
                          <Method m={r.ep.method} /><span className="min-w-0 truncate font-mono text-ink"><bdi>{readablePath(r.ep.pathTemplate)}</bdi></span>
                        </button>
                        {r.ep.host !== center.host && <div className="truncate pl-1 text-[10px] text-faint">{r.ep.host}</div>}
                      </td>
                      <td className="overflow-hidden px-3 py-1.5"><span className="flex min-w-0 items-center gap-1.5" title={g.title}><span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: g.color }} aria-hidden /><span className="truncate">{g.title}</span></span></td>
                      <td className="overflow-hidden px-3 py-1.5"><div className="flex min-w-0 flex-wrap gap-1">{ev.slice(0, 4).map((v) => <code key={v} title={v} className="max-w-full truncate rounded border border-line px-1 font-mono text-[10px] text-dim">{v}</code>)}{ev.length > 4 && <span className="text-faint">+{ev.length - 4}</span>}</div></td>
                      <td className="px-3 py-1.5 text-right font-mono text-dim">{r.rels.reduce((n, x) => n + Math.max(1, x.evidence.length), 0)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="@container min-w-0">
    {toolbar}
    {empty || <div ref={box} className="relative grid grid-cols-1 gap-4 rounded-2xl border border-line bg-[radial-gradient(circle,var(--color-line)_1px,transparent_1px)] bg-[length:22px_22px] p-4 [--board-lines:0] @4xl:grid-cols-[minmax(0,1fr)_minmax(13rem,16rem)_minmax(0,1fr)] @4xl:gap-x-14 @4xl:p-6 @4xl:[--board-lines:1]">
      <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
        {lines.map((l) => (
          <g key={l.id} stroke={l.color} fill={l.color}>
            <path d={l.d} fill="none" strokeWidth={1.4} strokeOpacity={l.id === 'static' || l.id === 'same-credential' ? 0.35 : 0.8} strokeDasharray={l.id === 'same-credential' ? '4 4' : undefined} />
            <circle cx={l.a[0]} cy={l.a[1]} r={2.5} />
            <circle cx={l.b[0]} cy={l.b[1]} r={2.5} />
          </g>
        ))}
      </svg>
      <div className="order-2 @4xl:order-1">{col(sides.left)}</div>
      <div className="order-1 flex items-center @4xl:order-2">
        <div ref={mid} className="relative w-full rounded-2xl border border-accent/50 bg-panel px-4 py-4 text-center shadow-[0_0_40px_-12px_var(--color-accent)]">
          <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-accent">This endpoint</div>
          <div className="mt-2 flex justify-center"><Method m={center.method} /></div>
          <div className="mt-1.5 break-all font-mono text-sm text-ink">{center.pathTemplate}</div>
          <div className="mt-0.5 truncate text-[11px] text-faint">{center.host}</div>
          <dl className="mt-3 grid grid-cols-2 divide-x divide-line rounded-lg border border-line text-center">
            <div className="py-1.5"><dt className="text-[10px] text-faint">Linked</dt><dd className="font-mono text-sm text-ink">{linked}</dd></div>
            <div className="py-1.5"><dt className="text-[10px] text-faint">Kinds of link</dt><dd className="font-mono text-sm text-ink">{allGroups.filter((g) => g.id !== 'static').length}</dd></div>
          </dl>
          {params.length > 0 && <div className="mt-2.5 flex flex-wrap justify-center gap-1">{params.slice(0, 6).map((p) => <code key={p} title={p} className="max-w-full truncate rounded bg-raised px-1.5 py-0.5 font-mono text-[10px] text-dim">{p}</code>)}</div>}
        </div>
      </div>
      <div className="order-3">{col(sides.right)}</div>
    </div>}
    </div>
  );
}

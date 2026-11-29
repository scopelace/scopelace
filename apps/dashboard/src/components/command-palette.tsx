import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { insightApi } from '../lib/api';
import { HELP_INDEX } from '../pages/help';
import { NAV } from './nav';
import { TOUR_EVENT } from './tour';
import { cn, Method } from './ui';

/*
 * Cmd-K / Ctrl-K: one box to jump anywhere. Pages and help topics match
 * locally; endpoints, requests, findings, leads and documented routes come
 * from the program's search as you type.
 */

type Item = { id: string; group: string; title: string; detail?: string; method?: string; to: string };

function useDebounced<T>(v: T, ms: number): T {
  const [d, setD] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setD(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return d;
}

export function CommandPalette({ programId }: { programId: string | undefined }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const dq = useDebounced(q.trim(), 180);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((o) => !o);
      } else if (e.key === 'Escape') setOpen(false);
    };
    const onOpen = () => setOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scopelace:palette', onOpen);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scopelace:palette', onOpen);
    };
  }, []);
  useEffect(() => {
    if (open) {
      setQ('');
      setActive(0);
      setTimeout(() => input.current?.focus(), 0);
    }
  }, [open]);

  const remote = useQuery({
    queryKey: ['program', programId, 'search', dq],
    queryFn: () => insightApi.search(programId!, dq),
    enabled: open && Boolean(programId) && dq.length >= 2,
  });

  const items = useMemo<Item[]>(() => {
    if (!programId) return [];
    const p = `/p/${programId}`;
    const ql = q.trim().toLowerCase();
    const has = (...t: string[]) => !ql || t.join(' ').toLowerCase().includes(ql);
    const pages = NAV.flatMap((g) => g.items.map((i) => ({ id: `page:${i.to}`, group: 'Pages', title: i.label, detail: g.group, to: `${p}/${i.to}` }))).filter((i) => has(i.title, i.detail));
    const help = HELP_INDEX.filter((h) => ql && has(h.title, h.text)).slice(0, 5).map((h) => ({ id: `help:${h.id}`, group: 'Help', title: h.title, detail: h.group, to: `${p}/help#${h.id}` }));
    const r = remote.data;
    const found: Item[] = r
      ? [
          ...r.endpoints.map((e) => ({ id: `ep:${e.id}`, group: 'Endpoints', title: e.pathTemplate, method: e.method, detail: `${e.host} · ${e.hitCount} hits`, to: `${p}/endpoints/${e.id}` })),
          ...r.findings.map((f) => ({ id: `f:${f.id}`, group: 'Findings', title: f.title, detail: f.status === 'confirmed' ? `confirmed · ${f.severity}` : f.status, to: `${p}/findings?open=${f.id}` })),
          ...r.leads.map((l) => ({ id: `l:${l.id}`, group: 'Leads', title: l.title, detail: `${l.kind} · ${l.tool} · ${l.location}`, to: `${p}/leads` })),
          ...r.exchanges.map((x) => ({ id: `x:${x.id}`, group: 'Requests', title: x.path, method: x.method, detail: `${x.host} · ${x.status}`, to: `${p}/traffic?open=${x.id}` })),
          ...r.declared.map((d) => ({ id: `d:${d.id}`, group: 'Documented', title: d.pathTemplate, method: d.method, detail: `${d.host} · from ${d.source}`, to: `${p}/surface` })),
        ]
      : [];
    const tour = has('take the tour', 'guide introduction') ? [{ id: 'tour', group: 'Help', title: 'Take the tour', detail: 'Two minutes: where everything is', to: '#tour' }] : [];
    return [...(ql ? found : []), ...pages.slice(0, ql ? 6 : 30), ...help, ...tour];
  }, [programId, q, remote.data]);

  if (!open) return null;
  const go = (i: Item | undefined) => {
    if (!i) return;
    setOpen(false);
    if (i.to === '#tour') window.dispatchEvent(new Event(TOUR_EVENT));
    else navigate(i.to);
  };
  let lastGroup = '';
  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center bg-black/40 px-4 pt-[12vh] backdrop-blur-sm" onMouseDown={() => setOpen(false)}>
      <div role="dialog" aria-modal="true" aria-label="Search everything" className="hud w-full max-w-2xl overflow-hidden !bg-panel shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
        <label className="flex items-center gap-3 border-b border-line px-4 py-3">
          <Search className="h-4 w-4 text-dim" aria-hidden />
          <input
            ref={input}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActive((a) => Math.min(a + 1, items.length - 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive((a) => Math.max(a - 1, 0));
              } else if (e.key === 'Enter') go(items[active]);
            }}
            placeholder="Search endpoints, requests, findings, leads, pages, help…"
            aria-label="Search everything"
            className="flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-faint"
          />
          <kbd className="rounded border border-line px-1.5 font-mono text-[10px] text-faint">esc</kbd>
        </label>
        <ul className="max-h-[60vh] overflow-y-auto py-1" role="listbox" aria-label="Results">
          {items.length === 0 && <li className="px-4 py-6 text-center text-sm text-dim">{remote.isFetching ? 'Searching…' : 'Nothing found'}</li>}
          {items.map((i, n) => {
            const header = i.group !== lastGroup ? i.group : null;
            lastGroup = i.group;
            return (
              <li key={i.id} role="option" aria-selected={n === active}>
                {header && <div className="eyebrow px-4 pt-2 pb-1 !text-[10px] !text-faint">{header}</div>}
                <button
                  type="button"
                  onMouseEnter={() => setActive(n)}
                  onClick={() => go(i)}
                  className={cn('flex w-full items-center gap-2 px-4 py-1.5 text-left text-sm', n === active ? 'bg-accent/10 text-ink' : 'text-dim')}
                >
                  {i.method && <Method m={i.method} />}
                  <span className={cn('min-w-0 truncate', i.method && 'font-mono text-xs')}>{i.title}</span>
                  {i.detail && <span className="ml-auto max-w-[45%] shrink-0 truncate text-xs text-faint">{i.detail}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

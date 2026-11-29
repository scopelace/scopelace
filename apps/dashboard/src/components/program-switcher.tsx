import { Check, ChevronsUpDown, Plus, Search, Settings2 } from 'lucide-react';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import type { Program } from '../lib/api';
import { cn } from './ui';

/*
 * The program picker: a button with the current program's whole name and
 * its tags, opening a menu of programs (with a search box once there are
 * many), then the two actions under a line. Choosing with the keyboard only
 * moves until Enter, so arrowing through never jumps to "New program".
 */

const tags = (p: Program) => [p.lab && 'lab', p.scope.focus === 'qa' && 'QA', p.scope.focus === 'both' && 'security + QA'].filter((t): t is string => Boolean(t));

export function ProgramSwitcher({ programs, programId }: { programs: Program[]; programId: string | undefined }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const current = programs.find((p) => p.id === programId);
  const many = programs.length > 7;
  const shown = programs.filter((p) => !q.trim() || `${p.name} ${p.id}`.toLowerCase().includes(q.trim().toLowerCase()));

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', away);
    // Focus the search box, or the current program, when the menu opens.
    requestAnimationFrame(() => {
      const first = box.current?.querySelector<HTMLElement>('input, [aria-current="true"], [role="menuitem"]');
      first?.focus();
    });
    return () => document.removeEventListener('mousedown', away);
  }, [open]);

  const go = (to: string) => {
    setOpen(false);
    setQ('');
    navigate(to);
  };
  const items = () => [...(box.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      setOpen(false);
      button.current?.focus();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'ArrowDown' ? (at + 1) % list.length : at <= 0 ? list.length - 1 : at - 1;
    list[next]?.focus();
  };

  return (
    <div ref={box} className="relative mx-4 mb-3" data-tour="program" onKeyDown={onKey}>
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Program: ${current?.name ?? 'none'}. Change program`}
        onClick={() => setOpen(!open)}
        className={cn('flex w-full items-start gap-2 rounded-xl border bg-panel px-3 py-2.5 text-left', open ? 'border-accent/60' : 'border-line hover:border-line-hot')}
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[10px] font-medium uppercase tracking-[0.16em] text-faint">Program</span>
          <span className="mt-0.5 line-clamp-2 break-words text-sm font-semibold leading-snug text-ink">{current?.name ?? 'Choose a program'}</span>
          {current && tags(current).length > 0 && (
            <span className="mt-1 flex flex-wrap gap-1">{tags(current).map((t) => <span key={t} className="rounded border border-line px-1 text-[10px] text-dim">{t}</span>)}</span>
          )}
        </span>
        <ChevronsUpDown className="mt-3 h-4 w-4 shrink-0 text-faint" aria-hidden />
      </button>
      {open && (
        <div role="menu" aria-label="Programs" className="absolute inset-x-0 top-full z-40 mt-1 overflow-hidden rounded-xl border border-line bg-panel shadow-xl">
          {many && (
            <label className="flex items-center gap-2 border-b border-line px-3 py-2">
              <Search className="h-3.5 w-3.5 text-faint" aria-hidden />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a program" aria-label="Find a program" className="min-w-0 flex-1 bg-transparent text-sm text-ink placeholder:text-faint focus:outline-none" onKeyDown={(e) => { if (e.key === 'Enter' && shown[0]) go(`/p/${shown[0].id}/overview`); }} />
            </label>
          )}
          <div className="max-h-72 overflow-y-auto py-1">
            {shown.map((p) => (
              <button
                key={p.id}
                type="button"
                role="menuitem"
                aria-current={p.id === programId ? 'true' : undefined}
                onClick={() => go(`/p/${p.id}/overview`)}
                className="flex w-full items-start gap-2 px-3 py-1.5 text-left text-sm hover:bg-raised focus:bg-raised focus:outline-none"
              >
                <Check className={cn('mt-0.5 h-3.5 w-3.5 shrink-0', p.id === programId ? 'text-accent' : 'invisible')} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-ink">{p.name}</span>
                  {tags(p).length > 0 && <span className="text-[10px] text-faint">{tags(p).join(' · ')}</span>}
                </span>
              </button>
            ))}
            {shown.length === 0 && <p className="px-3 py-2 text-xs text-faint">No program matches.</p>}
          </div>
          <div className="border-t border-line py-1">
            <button type="button" role="menuitem" onClick={() => go('/new')} className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-dim hover:bg-raised hover:text-ink focus:bg-raised focus:outline-none">
              <Plus className="h-3.5 w-3.5" aria-hidden /> New program or lab
            </button>
            <button type="button" role="menuitem" onClick={() => go('/programs')} className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-dim hover:bg-raised hover:text-ink focus:bg-raised focus:outline-none">
              <Settings2 className="h-3.5 w-3.5" aria-hidden /> Manage programs
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

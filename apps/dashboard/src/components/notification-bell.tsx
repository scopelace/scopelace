import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { notificationsApi } from '../lib/api';
import { fmtTime } from '../lib/format';
import { cn } from './ui';

const LEVEL: Record<string, string> = { error: 'bg-bad', warning: 'bg-warn', info: 'bg-accent', success: 'bg-good' };

/** Notifications as a bell: the unread count, the latest ones, and the full list a click away. */
export function NotificationBell({ programId }: { programId: string }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const unread = useQuery({ queryKey: ['notifications', programId, 'unread'], queryFn: () => notificationsApi.unread(programId) });
  const list = useQuery({ queryKey: ['notifications', programId, 'latest'], queryFn: () => notificationsApi.list(programId), enabled: open });
  const readAll = useMutation({ mutationFn: () => notificationsApi.readAll(programId), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications', programId] }) });
  const n = unread.data?.count ?? 0;
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', close);
    };
  }, [open]);
  return (
    <div className="relative" ref={box}>
      <button type="button" aria-expanded={open} aria-label={n ? `Notifications, ${n} unread` : 'Notifications'} onClick={() => setOpen(!open)} className="relative inline-flex items-center rounded-md border border-line px-2 py-1 text-dim hover:border-line-hot hover:text-ink">
        <Bell className="h-3.5 w-3.5" aria-hidden />
        {n > 0 && <span className="absolute -top-1.5 -right-1.5 rounded-full bg-accent px-1 font-mono text-[9px] font-semibold text-on-accent">{n > 99 ? '99+' : n}</span>}
      </button>
      {open && (
        <div role="dialog" aria-label="Notifications" className="absolute bottom-9 left-0 z-50 w-80 overflow-hidden rounded-lg border border-line bg-panel shadow-2xl">
          <div className="flex items-center justify-between border-b border-line px-3 py-2 text-xs">
            <span className="font-medium text-ink">Notifications</span>
            <button type="button" disabled={!n || readAll.isPending} onClick={() => readAll.mutate()} className="text-accent hover:underline disabled:text-faint disabled:no-underline">Mark all read</button>
          </div>
          <ul className="max-h-80 divide-y divide-line overflow-auto">
            {list.data?.length === 0 && <li className="px-3 py-3 text-xs text-faint">Nothing yet. Imports, rule matches and AI results show up here.</li>}
            {list.data?.slice(0, 8).map((x) => (
              <li key={x.id}>
                <button type="button" onClick={() => { setOpen(false); if (x.link) navigate(x.link); }} className={cn('flex w-full gap-2 px-3 py-2 text-left hover:bg-raised', x.link ? '' : 'cursor-default')}>
                  <span className={cn('mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full', LEVEL[x.level] ?? 'bg-faint')} aria-hidden />
                  <span className="min-w-0">
                    <span className="block truncate text-xs text-ink">{x.title}</span>
                    <span className="block text-[10px] text-faint">{fmtTime(x.createdAt)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <Link to={`/p/${programId}/notifications`} onClick={() => setOpen(false)} className="block border-t border-line px-3 py-2 text-center text-xs text-accent hover:bg-raised">All notifications</Link>
        </div>
      )}
    </div>
  );
}

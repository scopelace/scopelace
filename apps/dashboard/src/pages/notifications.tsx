import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Info, Settings, XCircle } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Button, cn, Empty, PageHeader } from '../components/ui';
import { type NotificationLevel, notificationsApi } from '../lib/api';
import { fmtTime } from '../lib/format';

const LEVEL: Record<NotificationLevel, { icon: typeof Info; color: string; label: string }> = {
  info: { icon: Info, color: 'var(--color-info)', label: 'Info' },
  success: { icon: CheckCircle2, color: 'var(--color-accent)', label: 'Done' },
  warning: { icon: AlertTriangle, color: 'var(--color-warn)', label: 'Warning' },
  error: { icon: XCircle, color: 'var(--color-bad)', label: 'Error' },
};

export function NotificationsPage() {
  const { programId = '' } = useParams();
  const qc = useQueryClient();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const list = useQuery({ queryKey: ['notifications', programId, 'list', unreadOnly], queryFn: () => notificationsApi.list(programId, unreadOnly) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['notifications'] });
  const readAll = useMutation({ mutationFn: () => notificationsApi.readAll(programId), onSuccess: refresh });
  const readOne = useMutation({ mutationFn: notificationsApi.read, onSuccess: refresh });
  const unread = list.data?.filter((n) => !n.readAt).length ?? 0;

  return (
    <div>
      <PageHeader
        eyebrow="System"
        title="Notifications"
        subtitle="Imports, AI results, Caido syncs, kill-switch changes and authorization reminders for this program. Everything here stays on this computer."
        action={
          <div className="flex items-center gap-2">
            <Link to={`/p/${programId}/settings`} className="inline-flex items-center gap-1.5 text-sm text-dim hover:text-ink">
              <Settings className="h-4 w-4" aria-hidden /> Delivery settings
            </Link>
            <Button onClick={() => readAll.mutate()} disabled={unread === 0 || readAll.isPending}>
              Mark all read
            </Button>
          </div>
        }
      />
      <div className="mb-3 flex gap-2" role="group" aria-label="Filter">
        {[false, true].map((u) => (
          <button
            key={String(u)}
            type="button"
            aria-pressed={unreadOnly === u}
            onClick={() => setUnreadOnly(u)}
            className={cn('rounded-full border px-3 py-1 text-xs', unreadOnly === u ? 'border-accent/60 bg-accent/10 text-ink' : 'border-line text-dim hover:border-line-hot hover:text-ink')}
          >
            {u ? 'Unread' : 'All'}
          </button>
        ))}
      </div>
      {list.data && list.data.length === 0 ? (
        <Empty title={unreadOnly ? 'Nothing unread' : 'No notifications yet'}>They appear when an import finishes, an AI job ends, or an authorization is about to run out.</Empty>
      ) : (
        <ol className="hud divide-y divide-line" aria-label="Notifications">
          {list.data?.map((n) => {
            const lv = LEVEL[n.level] ?? LEVEL.info;
            const Icon = lv.icon;
            return (
              <li key={n.id} className={cn('flex items-start gap-3 px-4 py-3', !n.readAt && 'bg-accent/[0.04]')}>
                <Icon className="mt-0.5 h-4.5 w-4.5 shrink-0" style={{ color: lv.color }} aria-label={lv.label} />
                <div className="min-w-0 flex-1">
                  <div className={cn('text-sm', n.readAt ? 'text-dim' : 'font-medium text-ink')}>
                    {n.link ? (
                      <Link to={n.link} onClick={() => !n.readAt && readOne.mutate(n.id)} className="hover:text-accent">
                        {n.title}
                      </Link>
                    ) : (
                      n.title
                    )}
                  </div>
                  {n.body && <div className="mt-0.5 truncate font-mono text-xs text-dim">{n.body}</div>}
                </div>
                <time className="shrink-0 font-mono text-[11px] text-faint" dateTime={n.createdAt}>{fmtTime(n.createdAt)}</time>
                {!n.readAt && (
                  <button type="button" onClick={() => readOne.mutate(n.id)} className="shrink-0 text-xs text-dim hover:text-accent" aria-label={`Mark read: ${n.title}`}>
                    Mark read
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

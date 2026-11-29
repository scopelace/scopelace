import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { cn } from './ui';

/*
 * What this traffic shows, in plain sentences, above the charts: where the
 * requests go, what started failing, what is slow or new, where test users
 * got different answers. Each says where to look.
 */

const TONE = {
  warn: { icon: AlertTriangle, className: 'text-warn' },
  info: { icon: Info, className: 'text-info' },
  good: { icon: CheckCircle2, className: 'text-good' },
} as const;

export function TrafficNotes({ programId }: { programId: string }) {
  const q = useQuery({ queryKey: ['program', programId, 'traffic-notes'], queryFn: () => api.trafficNotes(programId), refetchInterval: 30_000 });
  const notes = q.data ?? [];
  if (!notes.length) return null;
  return (
    <section aria-label="What this traffic shows" className="hud mb-3 px-4 py-3">
      <h2 className="mb-2 text-sm font-medium text-ink">What this traffic shows</h2>
      <ul className="grid gap-x-6 gap-y-2 lg:grid-cols-2">
        {notes.map((n) => {
          const t = TONE[n.tone];
          return (
            <li key={n.id} className="flex items-start gap-2 text-sm">
              <t.icon className={cn('mt-0.5 h-4 w-4 shrink-0', t.className)} aria-label={n.tone === 'warn' ? 'Worth a look' : n.tone === 'good' ? 'Good' : 'Note'} />
              <span className="min-w-0 text-dim">
                {n.text}
                {n.to && <> <Link to={`/p/${programId}/${n.to}`} className="whitespace-nowrap text-accent hover:underline">Look →</Link></>}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

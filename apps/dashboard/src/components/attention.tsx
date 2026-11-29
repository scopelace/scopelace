import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Bot, CircleDot, ShieldAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { aiApi, rulesApi } from '../lib/api';
import { cn } from './ui';

/**
 * The first thing on the Overview: what needs you now, each with where to act.
 * New high matches, ideas to check and what the local AI is doing. Testing
 * progress and confirmed findings are shown once, further down (Test next,
 * Where the work stands), not repeated here.
 */
export function Attention({ programId, stacked }: { programId: string; stacked?: boolean }) {
  const matches = useQuery({ queryKey: ['program', programId, 'rule-matches', 'new'], queryFn: () => rulesApi.matches(programId, { status: 'new' }) });
  const hyps = useQuery({ queryKey: ['program', programId, 'hypotheses'], queryFn: () => aiApi.hypotheses(programId) });
  const ai = useQuery({ queryKey: ['ai-status'], queryFn: aiApi.status, refetchInterval: 10_000 });
  const high = (matches.data ?? []).filter((m) => m.rule.severity === 'high' || m.rule.severity === 'critical').length;
  const ideas = (hyps.data ?? []).filter((h) => h.status === 'unverified').length;
  const queued = (ai.data?.queue['queued'] ?? 0) + (ai.data?.queue['running'] ?? 0);

  const tiles: { label: string; value: ReactNode; hint: string; to: string; tone: 'bad' | 'warn' | 'accent' | 'good' | 'dim'; icon: typeof Bot }[] = [
    { label: 'High-severity matches', value: high, hint: high ? 'New watch-rule hits to look at first' : 'Nothing high waiting', to: 'review?kind=match', tone: high ? 'bad' : 'dim', icon: ShieldAlert },
    { label: 'Ideas to check', value: ideas, hint: 'From the AI, tools and users compared', to: 'findings', tone: ideas ? 'warn' : 'dim', icon: CircleDot },
    { label: 'Local AI', value: ai.data ? (ai.data.ollama.reachable ? (queued ? `${queued} queued` : 'idle') : 'offline') : '…', hint: ai.data?.ollama.reachable ? 'New endpoints are analysed by themselves' : 'Start Ollama for automatic analysis', to: 'ai', tone: ai.data?.ollama.reachable ? (queued ? 'accent' : 'dim') : 'warn', icon: Bot },
  ];
  const TONE = { bad: 'text-bad border-bad/40', warn: 'text-warn border-warn/40', accent: 'text-accent border-accent/40', good: 'text-good border-good/40', dim: 'text-dim border-line' } as const;

  return (
    <section aria-label="Needs attention" className={stacked ? 'mb-4 grid grid-cols-1 gap-3' : 'mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3'}>
      {tiles.map((t) => (
        <Link key={t.label} to={`/p/${programId}/${t.to}`} className={cn('hud group flex flex-col gap-1 border px-4 py-3.5 transition hover:-translate-y-0.5 hover:shadow-md', TONE[t.tone])}>
          <div className="flex items-center gap-2 text-xs font-medium text-dim"><t.icon className={cn('h-4 w-4', TONE[t.tone].split(' ')[0])} aria-hidden />{t.label}</div>
          <div className={cn('text-3xl font-semibold tracking-tight tabular-nums', TONE[t.tone].split(' ')[0])}>{t.value}</div>
          <div className="flex items-center gap-1 text-[11px] text-faint">{t.hint}<ArrowRight className="ml-auto h-3.5 w-3.5 opacity-0 transition group-hover:opacity-100" aria-hidden /></div>
        </Link>
      ))}
    </section>
  );
}

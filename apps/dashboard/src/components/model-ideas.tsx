import { useQuery } from '@tanstack/react-query';
import { Bot } from 'lucide-react';
import { Link } from 'react-router';
import { aiApi } from '../lib/api';
import { cn, Method } from './ui';

/*
 * One clear place for what your local model suggested: the newest ideas it
 * has not had checked yet, which model wrote each, how sure it was, and
 * where to verify it. The model's server and state sit in the header.
 */
export function ModelIdeas({ programId }: { programId: string }) {
  const hyps = useQuery({ queryKey: ['program', programId, 'hypotheses'], queryFn: () => aiApi.hypotheses(programId) });
  const status = useQuery({ queryKey: ['ai-status'], queryFn: aiApi.status, refetchInterval: 15_000 });
  const ideas = (hyps.data ?? []).filter((h) => h.source === 'ai' && h.status === 'unverified').sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const s = status.data;
  const server = s ? `${s.ollama.api === 'openai' ? 'OpenAI-compatible server' : 'Ollama'} · ${s.ollama.reachable ? 'online' : 'offline'}` : '';
  const queued = (s?.queue['queued'] ?? 0) + (s?.queue['running'] ?? 0);
  if (!ideas.length && !queued) return null;
  return (
    <section aria-label="From your local model" className="hud mt-4 px-4 py-3">
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <Bot className="h-4 w-4 text-accent" aria-hidden />
        <h2 className="text-sm font-medium text-ink">From your local model</h2>
        <span className={cn('text-xs', s?.ollama.reachable ? 'text-dim' : 'text-warn')}>{server}{queued ? ` · ${queued} endpoint${queued === 1 ? '' : 's'} in the queue` : ''}</span>
        <Link to={`/p/${programId}/ai`} className="ml-auto text-xs text-accent hover:underline">Models and queue →</Link>
      </div>
      {ideas.length === 0 ? (
        <p className="text-xs text-dim">Your model is reading the new endpoints; its ideas appear here.</p>
      ) : (
        <ul className="divide-y divide-line">
          {ideas.slice(0, 5).map((h) => (
            <li key={h.id}>
              <Link to={`/p/${programId}/findings?view=list&open=${h.id}`} className="flex items-center gap-3 py-1.5 text-sm hover:bg-raised">
                <Method m={h.endpoint.method} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-ink">{h.title}</span>
                  <span className="block truncate font-mono text-[11px] text-faint">{h.endpoint.pathTemplate} · {h.model ?? 'local model'}</span>
                </span>
                <span className={cn('hidden shrink-0 rounded border px-1.5 py-0.5 text-[11px] sm:inline', h.strength === 'strong' ? 'border-good/50 text-good' : h.strength === 'some' ? 'border-warn/50 text-warn' : 'border-line text-faint')} title="How much of what the idea quotes was found in your captured traffic">
                  {h.strength === 'strong' ? 'Strong evidence' : h.strength === 'some' ? 'Some evidence' : h.strength === 'limited' ? 'Limited evidence' : 'Not checked'}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {ideas.length > 5 && <Link to={`/p/${programId}/findings`} className="mt-1 inline-block text-xs text-accent hover:underline">All {ideas.length} ideas to check →</Link>}
      <p className="mt-2 text-[11px] text-faint">Ideas, not findings: each becomes one only when you confirm it with the requests as proof.</p>
    </section>
  );
}

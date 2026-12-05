import { useQuery } from '@tanstack/react-query';
import { ScrollText } from 'lucide-react';
import { api } from '../lib/api';

/*
 * The program's rules where you test: which scope rule covers this endpoint,
 * exclusions on the same host, required headers, the rate limit, and whether
 * this authorization allows active testing at all.
 */

const hostMatches = (pattern: string, host: string) => (pattern.startsWith('*.') ? host.endsWith(pattern.slice(1)) : pattern === host);
const pathUnder = (prefix: string, path: string) => path === prefix || path.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`);

export function ProgramRules({ programId, host, path }: { programId: string; host: string; path: string }) {
  const programs = useQuery({ queryKey: ['programs'], queryFn: api.programs });
  const scope = programs.data?.find((p) => p.id === programId)?.scope;
  if (!scope) return null;
  const covering = scope.rules.find((r) => r.kind === 'include' && hostMatches(r.host, host) && (!r.paths || r.paths.some((p) => pathUnder(p, path))));
  const exclusions = scope.rules.filter((r) => r.kind === 'exclude' && hostMatches(r.host, host));
  const t = scope.testing;
  const expires = scope.authorization.expiresAt;
  const items: { text: string; tone?: 'warn' | 'bad' }[] = [];
  if (!scope.authorization.allowsActiveTesting) items.push({ text: 'Passive analysis only: this authorization does not allow active testing (scanners, fuzzing).', tone: 'warn' });
  if (expires) items.push({ text: `Authorized until ${expires}.`, ...(new Date().toISOString().slice(0, 10) > expires && { tone: 'bad' as const }) });
  if (covering?.note) items.push({ text: `In scope: ${covering.note}` });
  for (const x of exclusions) items.push({ text: `Out of scope on this host: ${x.paths?.join(', ') ?? 'the whole host'}${x.note ? ` (${x.note})` : ''}`, tone: 'warn' });
  for (const h of t?.requiredHeaders ?? []) items.push({ text: `Send ${h.name}: ${h.value} with every request.` });
  if (t?.userAgent) items.push({ text: `Use the User-Agent "${t.userAgent}".` });
  if (t?.maxRequestsPerSecond) items.push({ text: `At most ${t.maxRequestsPerSecond} request${t.maxRequestsPerSecond === 1 ? '' : 's'} per second.` });
  if (t?.notes) items.push({ text: t.notes });
  if (!items.length) return null;
  return (
    <section aria-label="Program rules" className="mt-4 rounded-lg border border-line bg-panel px-4 py-2.5">
      <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-dim"><ScrollText className="h-3.5 w-3.5" aria-hidden /> Program rules here</div>
      {/* Readable text; the colour sits in a marker, not in whole sentences. */}
      <ul className="space-y-1 text-sm text-ink">
        {items.map((x, i) => (
          <li key={i} className="flex gap-2">
            <span aria-hidden className={`mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full ${x.tone === 'bad' ? 'bg-bad' : x.tone === 'warn' ? 'bg-warn' : 'bg-faint'}`} />
            <span className="min-w-0 [overflow-wrap:anywhere]">{x.tone === 'bad' && <span className="sr-only">Problem: </span>}{x.tone === 'warn' && <span className="sr-only">Note: </span>}{x.text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

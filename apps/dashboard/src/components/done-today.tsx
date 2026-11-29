import { useQuery } from '@tanstack/react-query';
import { Check, ClipboardCopy } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { todayApi, type Today } from '../lib/api';
import { RedactedText } from './redacted-text';
import { Button, cn } from './ui';

/*
 * Done for today: what you and your team tested since your local midnight,
 * the defects logged and verified, and what is still open or waiting for a
 * retest. "Copy as a stand-up note" gives the same in plain text for Slack,
 * Teams or an email. Read-only, from your own records.
 */

const SEV_ORDER = ['critical', 'high', 'medium', 'low', 'info'];
const SEV_TONE: Record<string, string> = { critical: 'text-bad', high: 'text-bad', medium: 'text-warn', low: 'text-dim', info: 'text-faint' };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function startOfDay(): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

/** The stand-up note, in plain text. */
export function standUpNote(t: Today, program: string): string {
  const ran = t.cases.passed + t.cases.failed + t.cases.blocked + t.cases.skipped;
  const lines = [`Today on ${program}:`];
  const did: string[] = [];
  if (ran) did.push(`${plural(ran, 'test case')} run (${t.cases.passed} passed, ${t.cases.failed} failed${t.cases.blocked ? `, ${t.cases.blocked} blocked` : ''})`);
  if (t.endpointsTested) did.push(`${plural(t.endpointsTested, 'endpoint')} marked tested`);
  if (t.defectsLogged.length) did.push(`${plural(t.defectsLogged.length, 'defect')} logged`);
  if (t.verified) did.push(`${t.verified} verified fixed`);
  if (t.reopenedToday) did.push(`${t.reopenedToday} reopened`);
  lines.push(did.length ? `- ${did.join(', ')}.` : '- Nothing tested yet today.');
  for (const d of t.defectsLogged.slice(0, 5)) lines.push(`  - New: ${d.title} (${d.severity})`);
  if (t.open.total) {
    const sev = SEV_ORDER.filter((s) => t.open.bySeverity[s]).map((s) => `${t.open.bySeverity[s]} ${s}`).join(', ');
    lines.push(`- Open defects: ${t.open.total} (${sev}).`);
  } else lines.push('- No open defects.');
  if (t.waitingRetest.length) {
    lines.push(`- Waiting for retest: ${t.waitingRetest.length}.`);
    for (const w of t.waitingRetest.slice(0, 5)) lines.push(`  - ${w.title}${w.fixedIn ? ` (fixed in ${w.fixedIn})` : ''}`);
  }
  return lines.join('\n');
}

export function DoneToday({ programId, program }: { programId: string; program: string }) {
  // Recomputed each render: the same all day, the next day after midnight.
  const since = startOfDay();
  const q = useQuery({ queryKey: ['program', programId, 'today', since], queryFn: () => todayApi.get(programId, since), refetchInterval: 60_000 });
  const [copied, setCopied] = useState(false);
  const t = q.data;
  if (!t) return null;
  const ran = t.cases.passed + t.cases.failed + t.cases.blocked + t.cases.skipped;
  const happened = ran + t.endpointsTested + t.defectsLogged.length + t.verified + t.reopenedToday;
  if (!happened && !t.open.total && !t.waitingRetest.length) return null;
  const copy = () => {
    void navigator.clipboard?.writeText(standUpNote(t, program)).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
  };
  const tile = (label: string, value: number, to: string, tone?: string) => (
    <Link to={`/p/${programId}/${to}`} className="rounded-md border border-line px-3 py-2 hover:border-accent">
      <div className={cn('font-mono text-lg tabular-nums', tone ?? 'text-ink')}>{value}</div>
      <div className="text-xs text-dim">{label}</div>
    </Link>
  );
  return (
    <section aria-label="Done for today" className="hud mb-4 px-4 py-3">
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="text-sm font-medium text-ink">Done for today</h2>
        <span className="text-xs text-dim">since midnight · you and your team</span>
        <Button size="sm" tone="ghost" className="ml-auto" onClick={copy}>
          {copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <ClipboardCopy className="h-3.5 w-3.5" aria-hidden />} {copied ? 'Copied' : 'Copy as a stand-up note'}
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {tile(`cases run · ${t.cases.failed} failed`, ran, 'test-cases', t.cases.failed ? 'text-bad' : undefined)}
        {tile('endpoints tested', t.endpointsTested, 'test-next')}
        {tile('defects logged', t.defectsLogged.length, 'findings')}
        {tile('verified fixed', t.verified, 'retest', t.verified ? 'text-good' : undefined)}
        {tile('waiting for retest', t.waitingRetest.length, 'retest', t.waitingRetest.length ? 'text-warn' : undefined)}
        {tile('open defects', t.open.total, 'findings')}
      </div>
      {t.open.top.length > 0 && (
        <div className="mt-3">
          <div className="text-xs font-medium text-ink">Open, most severe first</div>
          <ul className="mt-1 space-y-0.5 text-xs">
            {t.open.top.map((d) => (
              <li key={d.id} className="flex gap-2">
                <span className={cn('w-14 shrink-0', SEV_TONE[d.severity])}>{d.severity}</span>
                <Link to={`/p/${programId}/findings?open=${d.id}`} className="min-w-0 truncate text-dim hover:text-accent"><RedactedText text={d.title} /></Link>
                {d.state === 'reopened' && <span className="shrink-0 text-bad">reopened</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

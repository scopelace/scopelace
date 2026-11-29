import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, MessageSquare, Search, Send, UserRound, Wrench } from 'lucide-react';
import { Link } from 'react-router';
import { api, type FeedItem } from '../lib/api';
import { SplitBar } from './charts';
import { REVIEW_COLOR } from './graph/insight';
import { cn, Panel } from './ui';

/*
 * Two cards for whoever leads the work. "Where the work stands": the
 * surface by test status and findings from idea to fixed, as a funnel.
 * "Team": who holds what right now, and a stream of what everyone did.
 */

const rel = (iso: string) => {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86_400) return `${Math.floor(s / 86_400)} d ago`;
  return new Date(iso).toLocaleDateString();
};

export function WorkProgress({ programId }: { programId: string }) {
  const q = useQuery({ queryKey: ['program', programId, 'progress'], queryFn: () => api.progress(programId), refetchInterval: 30_000 });
  const p = q.data;
  const f = p?.findings;
  const steps = f
    ? [
        { key: 'ideas', label: 'Ideas to verify', value: f.ideas + f.confirmed, hint: `${f.ideas} still open${f.checking ? `, ${f.checking} being checked` : ''}${f.refuted ? `; ${f.refuted} ruled out` : ''}`, to: 'findings' },
        { key: 'confirmed', label: 'Confirmed', value: f.confirmed, hint: Object.entries(f.severity).sort().map(([k, v]) => `${v} ${k}`).join(', '), to: 'findings?view=list' },
        { key: 'reported', label: 'Reported', value: f.reported, hint: f.confirmed - f.reported > 0 ? `${f.confirmed - f.reported} confirmed, not reported yet` : '', to: 'report' },
        { key: 'accepted', label: 'Accepted', value: f.accepted, hint: '', to: 'tracking' },
        { key: 'fixed', label: 'Fixed', value: f.fixed, hint: '', to: 'tracking' },
      ]
    : [];
  const top = Math.max(1, ...steps.map((s) => s.value));
  const done = p ? p.review.tested + p.review.skip : 0;
  return (
    <Panel title="Where the work stands" action={<Link className="text-xs text-accent hover:underline" to={`/p/${programId}/test-next`}>Test next →</Link>}>
      {p ? (
        <div className="space-y-5">
          <div>
            <div className="mb-1.5 flex items-baseline justify-between text-xs">
              <span className="text-dim">Endpoints</span>
              <span className="font-mono text-ink">{done} / {p.endpoints} done{p.endpoints ? ` (${Math.round((done / p.endpoints) * 100)}%)` : ''}</span>
            </div>
            <SplitBar
              label="Endpoints by test status"
              parts={[
                { key: 'tested', label: 'Tested', value: p.review.tested, color: REVIEW_COLOR.tested },
                { key: 'testing', label: 'In progress', value: p.review.testing, color: REVIEW_COLOR.testing },
                { key: 'skip', label: 'Skipped', value: p.review.skip, color: REVIEW_COLOR.skip },
                { key: 'untested', label: 'Not tested', value: p.review.untested, color: REVIEW_COLOR.untested },
              ]}
            />
          </div>
          <div>
            <div className="mb-1.5 text-xs text-dim">Findings, from idea to fixed</div>
            <ol className="space-y-1.5" aria-label="Findings pipeline">
              {steps.map((s) => (
                <li key={s.key}>
                  <Link to={`/p/${programId}/${s.to}`} className="group grid grid-cols-[7rem_1fr_2.5rem] items-center gap-2 text-xs">
                    <span className="truncate text-dim group-hover:text-ink">{s.label}</span>
                    <span className="h-3 overflow-hidden rounded-[4px] bg-raised" title={s.hint || undefined}>
                      <span className="block h-full rounded-[4px] bg-accent transition-[width]" style={{ width: s.value ? `${Math.max(3, (s.value / top) * 100)}%` : 0, opacity: 0.55 + 0.45 * (s.value / top) }} />
                    </span>
                    <span className="text-right font-mono tabular-nums text-ink">{s.value}</span>
                  </Link>
                  {s.hint && <div className="ml-[7.5rem] text-[11px] text-faint">{s.hint}</div>}
                </li>
              ))}
            </ol>
          </div>
        </div>
      ) : (
        <div className="h-40 animate-pulse rounded bg-raised/50 motion-reduce:animate-none" />
      )}
    </Panel>
  );
}

const KIND: Record<string, { icon: typeof Search; tone: string }> = {
  comment: { icon: MessageSquare, tone: 'text-info' },
  idea: { icon: Search, tone: 'text-violet' },
  confirmed: { icon: CheckCircle2, tone: 'text-good' },
  refuted: { icon: CheckCircle2, tone: 'text-faint' },
  reported: { icon: Send, tone: 'text-accent' },
  tracking: { icon: Send, tone: 'text-accent' },
  claim: { icon: UserRound, tone: 'text-warn' },
  tested: { icon: Wrench, tone: 'text-good' },
  skip: { icon: Wrench, tone: 'text-faint' },
  import: { icon: Wrench, tone: 'text-dim' },
};

function FeedRow({ programId, item }: { programId: string; item: FeedItem }) {
  const k = KIND[item.kind] ?? KIND.import!;
  const Icon = k.icon;
  const body = (
    <>
      <Icon className={cn('mt-0.5 h-3.5 w-3.5 shrink-0', k.tone)} aria-hidden />
      <span className="min-w-0 flex-1"><b className="font-medium text-ink">{item.who}</b> <span className="text-dim">{item.text}</span></span>
      <time dateTime={item.at} title={new Date(item.at).toLocaleString()} className="shrink-0 text-[11px] text-faint">{rel(item.at)}</time>
    </>
  );
  return (
    <li>
      {item.link ? <Link to={`/p/${programId}/${item.link}`} className="flex gap-2 rounded px-1 py-1 text-xs hover:bg-raised">{body}</Link> : <div className="flex gap-2 px-1 py-1 text-xs">{body}</div>}
    </li>
  );
}

export function TeamActivity({ programId }: { programId: string }) {
  const q = useQuery({ queryKey: ['program', programId, 'feed'], queryFn: () => api.feed(programId), refetchInterval: 30_000 });
  const d = q.data;
  return (
    <Panel title="Team" action={<Link className="text-xs text-accent hover:underline" to={`/p/${programId}/settings`}>Share with the team →</Link>}>
      {d && d.people.length > 0 && (
        <table className="mb-3 w-full text-xs" aria-label="Who is on what">
          <thead className="text-left text-faint">
            <tr><th className="pb-1 font-normal">Who</th><th className="pb-1 text-right font-normal">Testing now</th><th className="pb-1 text-right font-normal">Tested</th><th className="pb-1 text-right font-normal">Confirmed</th></tr>
          </thead>
          <tbody>
            {d.people.map((p) => (
              <tr key={p.name} className="border-t border-line">
                <td className="py-1 text-ink">{p.name}{p.name === d.me && <span className="ml-1 text-faint">(you)</span>}</td>
                <td className={cn('py-1 text-right font-mono tabular-nums', p.testing ? 'text-warn' : 'text-faint')}>{p.testing}</td>
                <td className="py-1 text-right font-mono tabular-nums text-ink">{p.tested}</td>
                <td className="py-1 text-right font-mono tabular-nums text-ink">{p.confirmed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <ol aria-label="Team activity" className="max-h-72 space-y-0.5 overflow-y-auto">
        {d?.items.slice(0, 25).map((it, i) => <FeedRow key={`${it.at}-${i}`} programId={programId} item={it} />)}
        {d && d.items.length === 0 && <li className="text-sm text-dim">Nothing yet. Claims, comments, confirmed findings and reports show here, yours and, once their file is merged, your teammates&apos;.</li>}
      </ol>
    </Panel>
  );
}

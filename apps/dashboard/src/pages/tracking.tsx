import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Columns, Figure, SplitBar } from '../components/charts';
import { STATE_TONE } from '../components/submission-tracker';
import { cn, Empty, PageHeader, Panel, Severity } from '../components/ui';
import { bountyApi, money, moneyList, SUBMISSION_PLATFORM_LABEL, SUBMISSION_STATE_LABEL, type SubmissionState } from '../lib/api';
import { fmtTime } from '../lib/format';

/*
 * Tracking: every confirmed finding you reported, where (a bug bounty
 * platform, Jira, GitHub, the client) and what became of it, for this program
 * or all of them. Money shows only once a payout was entered, so QA and
 * pentest teams see reports and fixes, and bounty hunters see payouts too.
 * States are changed on each finding's card (Findings).
 */

const STATE_COLOR: Record<SubmissionState, string> = {
  submitted: 'var(--color-info)',
  'needs-info': 'var(--color-warn)',
  triaged: 'var(--color-accent)',
  resolved: 'var(--color-good)',
  paid: 'var(--color-good)',
  duplicate: 'var(--color-line-hot)',
  informative: 'var(--color-line-hot)',
  'not-applicable': 'var(--color-line-hot)',
};

export function TrackingPage() {
  const { programId = '' } = useParams();
  const [all, setAll] = useState(false);
  const [state, setState] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['bounties', all ? '' : programId], queryFn: () => bountyApi.list(all ? undefined : programId) });
  const s = q.data?.summary;
  // The currency most of the money is in leads the monthly chart; others are listed in the totals.
  const main = useMemo(() => Object.entries(s?.paid ?? {}).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'USD', [s]);
  const money_ = Object.keys(s?.paid ?? {}).length + Object.keys(s?.pending ?? {}).length > 0 || (q.data?.rows ?? []).some((r) => r.payout);
  const months = useMemo(() => {
    const out: { key: string; label: string; value: number }[] = [];
    const now = new Date();
    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      // With payouts: what was paid that month; without: how many findings were reported.
      const value = money_
        ? (s?.byMonth ?? []).filter((m) => m.month === key && m.currency === main).reduce((n, m) => n + m.amount, 0)
        : (q.data?.rows ?? []).filter((r) => r.submittedAt.slice(0, 7) === key).length;
      out.push({ key, label: d.toLocaleString(undefined, { month: 'short' }), value });
    }
    return out;
  }, [s, main, money_, q.data]);
  const fixed = (s?.byState.resolved ?? 0) + (s?.byState.paid ?? 0);
  const rows = (q.data?.rows ?? []).filter((r) => !state || r.state === state);

  return (
    <div>
      <PageHeader
        title="Tracking"
        help="tracking"
        subtitle="Every finding you reported: where (a bug bounty platform, Jira, GitHub, the client), what became of it and, for bounties, what it paid. Change a state on the finding's card."
        action={
          <div className="inline-flex rounded-lg border border-line bg-panel p-0.5" role="group" aria-label="Which programs">
            {[{ v: false, l: 'This program' }, { v: true, l: 'All programs' }].map((o) => (
              <button key={o.l} type="button" aria-pressed={all === o.v} onClick={() => setAll(o.v)} className={cn('rounded-md px-3 py-1 text-xs', all === o.v ? 'bg-raised font-medium text-ink shadow-sm' : 'text-dim hover:text-ink')}>{o.l}</button>
            ))}
          </div>
        }
      />
      {q.data && q.data.rows.length === 0 ? (
        <Empty title="Nothing reported yet" action={<Link to={`/p/${programId}/findings?view=list`} className="text-sm text-accent hover:underline">Open confirmed findings →</Link>}>
          On a confirmed finding, <b>Track where it was reported</b> records the platform or tracker and the ticket. Its state (and a payout, for bounties) then shows here.
        </Empty>
      ) : (
        <>
          <section aria-label="Totals" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="hud px-4 py-3"><Figure label="Reported" value={String(s?.count ?? 0)} hint={`${fixed} fixed`} /></div>
            <div className="hud px-4 py-3"><Figure label="Accepted" value={s?.acceptance === null || !s ? '—' : `${Math.round(s.acceptance * 100)}%`} hint="of the reports decided so far" /></div>
            <div className="hud px-4 py-3"><Figure label="Median time to accept" value={s?.daysToTriage !== null && s?.daysToTriage !== undefined ? `${s.daysToTriage} d` : '—'} /></div>
            {money_ ? (
              <div className="hud px-4 py-3"><Figure label="Paid" value={moneyList(s?.paid ?? {})} tone={Object.keys(s?.paid ?? {}).length ? 'good' : undefined} hint={Object.keys(s?.pending ?? {}).length ? `${moneyList(s?.pending ?? {})} expected` : s?.daysToPay !== null && s?.daysToPay !== undefined ? `median ${s.daysToPay} d to payment` : undefined} /></div>
            ) : (
              <div className="hud px-4 py-3"><Figure label="Waiting" value={String(((s?.byState.submitted ?? 0) + (s?.byState['needs-info'] ?? 0) + (s?.byState.triaged ?? 0)))} hint="reported or accepted, not fixed yet" /></div>
            )}
          </section>
          <div className="mt-4 grid gap-4 lg:grid-cols-[2fr_1fr]">
            <Panel title={money_ ? `Paid per month (${main}), last 12 months` : 'Reported per month, last 12 months'}>
              <Columns data={months} label={money_ ? `Paid per month in ${main}` : 'Findings reported per month'} format={(n) => (money_ ? money(n, main) : String(n))} color={money_ ? 'var(--color-good)' : 'var(--color-accent)'} height={120} />
            </Panel>
            <Panel title="Where they stand">
              <SplitBar
                label="Reported findings by state"
                active={state}
                onPick={(p) => setState(state === p.key ? null : p.key)}
                parts={(Object.keys(SUBMISSION_STATE_LABEL) as SubmissionState[]).map((k) => ({ key: k, label: SUBMISSION_STATE_LABEL[k], value: s?.byState[k] ?? 0, color: STATE_COLOR[k] }))}
              />
              <p className="mt-3 text-[11px] text-faint">Click a state to list only those.</p>
            </Panel>
          </div>
          <Panel title={state ? `${SUBMISSION_STATE_LABEL[state as SubmissionState]} (${rows.length})` : `Reported findings (${rows.length})`} className="mt-4">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-dim">
                  <tr><th className="pb-2 font-normal">Finding</th>{all && <th className="pb-2 font-normal">Program</th>}<th className="pb-2 pr-3 font-normal">Reported to</th><th className="pb-2 pr-3 font-normal">State</th>{money_ && <th className="pb-2 pr-3 text-right font-normal">Payout</th>}<th className="pb-2 font-normal">Reported</th></tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className="border-t border-line align-top">
                      <td className="py-2 pr-3">
                        <Link to={`/p/${r.programId}/findings?view=list#finding-${r.hypothesisId}`} className="font-medium text-ink hover:text-accent">{r.title}</Link>
                        <div className="mt-0.5 flex items-center gap-2 text-[11px] text-faint">{r.severity && <Severity s={r.severity} />}<span className="truncate font-mono">{r.endpoint}</span></div>
                      </td>
                      {all && <td className="py-2 pr-3 text-xs text-dim">{r.programName}</td>}
                      <td className="py-2 pr-3 text-xs">{SUBMISSION_PLATFORM_LABEL[r.platform] ?? r.platform}<div className="font-mono text-faint">{r.reference}</div></td>
                      <td className="py-2 pr-3"><span className={cn('rounded-full border px-2 py-0.5 text-xs', STATE_TONE[r.state])}>{SUBMISSION_STATE_LABEL[r.state]}</span></td>
                      {money_ && <td className="py-2 pr-3 text-right font-mono text-xs">{r.payout ? <span className={r.state === 'paid' ? 'text-good' : 'text-dim'}>{money(r.payout, r.currency)}</span> : <span className="text-faint">—</span>}</td>}
                      <td className="py-2 text-xs text-dim">{fmtTime(r.submittedAt).split(',')[0]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </>
      )}
    </div>
  );
}

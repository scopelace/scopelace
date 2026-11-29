import { classifyFinding } from './classify.ts';

/*
 * The bounty tracker: what happened to each finding after you submitted it,
 * and what it paid. Pure functions over plain rows, so the totals and the
 * duplicate hint are tested on their own.
 */

export const SUBMISSION_STATES = ['submitted', 'needs-info', 'triaged', 'resolved', 'paid', 'duplicate', 'informative', 'not-applicable'] as const;
export type SubmissionState = (typeof SUBMISSION_STATES)[number];

/** Worded for bug bounty platforms and issue trackers alike. */
export const SUBMISSION_LABEL: Record<SubmissionState, string> = {
  submitted: 'Reported',
  'needs-info': 'Needs more info',
  triaged: 'Accepted',
  resolved: 'Fixed',
  paid: 'Paid',
  duplicate: 'Duplicate',
  informative: "Won't fix",
  'not-applicable': 'Not applicable',
};

/** Bug bounty platforms, issue trackers (QA and internal teams) and plain email. */
export const SUBMISSION_PLATFORMS = ['hackerone', 'bugcrowd', 'intigriti', 'yeswehack', 'jira', 'github', 'gitlab', 'linear', 'email', 'other'] as const;
export type SubmissionPlatform = (typeof SUBMISSION_PLATFORMS)[number];

/** Still moving on the platform. */
export const OPEN_STATES: readonly SubmissionState[] = ['submitted', 'needs-info', 'triaged', 'resolved'];
/** Accepted by the program (valid), whether paid yet or not. */
export const ACCEPTED_STATES: readonly SubmissionState[] = ['triaged', 'resolved', 'paid'];
/** Closed without being accepted. */
export const REJECTED_STATES: readonly SubmissionState[] = ['duplicate', 'informative', 'not-applicable'];

export interface SubmissionRow {
  programId: string;
  state: string;
  payout: number | null;
  currency: string;
  submittedAt: Date | string;
  paidAt: Date | string | null;
  history: { state: string; at: string }[];
}

const day = 86_400_000;
const t = (d: Date | string) => new Date(d).getTime();

export interface BountySummary {
  count: number;
  byState: Record<string, number>;
  /** Paid amounts per currency. */
  paid: Record<string, number>;
  /** Payouts set on accepted but not yet paid submissions, per currency. */
  pending: Record<string, number>;
  /** Paid per month (YYYY-MM) and currency. */
  byMonth: { month: string; currency: string; amount: number }[];
  /** Paid per program and currency, with how many were submitted there. */
  byProgram: { programId: string; submitted: number; accepted: number; paid: Record<string, number> }[];
  /** Accepted ÷ (accepted + rejected); null until something was decided. */
  acceptance: number | null;
  /** Median days from submission to triage and to payment; null when none yet. */
  daysToTriage: number | null;
  daysToPay: number | null;
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return Math.round((s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2) * 10) / 10;
};

export function summarizeBounties(rows: SubmissionRow[]): BountySummary {
  const byState: Record<string, number> = {};
  const paid: Record<string, number> = {};
  const pending: Record<string, number> = {};
  const month = new Map<string, number>();
  const prog = new Map<string, { programId: string; submitted: number; accepted: number; paid: Record<string, number> }>();
  let accepted = 0;
  let rejected = 0;
  const triage: number[] = [];
  const pay: number[] = [];
  for (const r of rows) {
    byState[r.state] = (byState[r.state] ?? 0) + 1;
    const p = prog.get(r.programId) ?? { programId: r.programId, submitted: 0, accepted: 0, paid: {} };
    p.submitted++;
    const ok = (ACCEPTED_STATES as readonly string[]).includes(r.state) || r.history.some((h) => (ACCEPTED_STATES as readonly string[]).includes(h.state));
    if (ok) {
      accepted++;
      p.accepted++;
    } else if ((REJECTED_STATES as readonly string[]).includes(r.state)) rejected++;
    if (r.state === 'paid' && r.payout) {
      paid[r.currency] = (paid[r.currency] ?? 0) + r.payout;
      p.paid[r.currency] = (p.paid[r.currency] ?? 0) + r.payout;
      const key = `${new Date(r.paidAt ?? r.submittedAt).toISOString().slice(0, 7)}|${r.currency}`;
      month.set(key, (month.get(key) ?? 0) + r.payout);
    } else if (r.payout && (r.state === 'triaged' || r.state === 'resolved')) pending[r.currency] = (pending[r.currency] ?? 0) + r.payout;
    const firstTriage = r.history.find((h) => (ACCEPTED_STATES as readonly string[]).includes(h.state));
    if (firstTriage) triage.push((t(firstTriage.at) - t(r.submittedAt)) / day);
    if (r.state === 'paid' && r.paidAt) pay.push((t(r.paidAt) - t(r.submittedAt)) / day);
    prog.set(r.programId, p);
  }
  return {
    count: rows.length,
    byState,
    paid,
    pending,
    byMonth: [...month.entries()].map(([k, amount]) => ({ month: k.split('|')[0]!, currency: k.split('|')[1]!, amount })).sort((a, b) => a.month.localeCompare(b.month)),
    byProgram: [...prog.values()].sort((a, b) => b.submitted - a.submitted),
    acceptance: accepted + rejected ? Math.round((accepted / (accepted + rejected)) * 100) / 100 : null,
    daysToTriage: median(triage.map((d) => Math.max(0, d))),
    daysToPay: median(pay.map((d) => Math.max(0, d))),
  };
}

/** One state change: the history grows only when the state moves. */
export function nextHistory(history: { state: string; at: string }[], state: string, at: Date): { state: string; at: string }[] {
  return history.at(-1)?.state === state ? history : [...history, { state, at: at.toISOString() }];
}

export interface FindingShape {
  id: string;
  programId: string;
  title: string;
  cwe?: string | null;
  rationale?: string | null;
  method: string;
  pathTemplate: string;
}

/** The last two path segments with IDs and placeholders folded: /api/v2/users/{id}/orders → users/*\/orders. */
export function pathShape(path: string): string {
  const segs = path.split('?')[0]!.split('/').filter(Boolean).map((s) => (/^\{.*\}$|^\d+$|^[0-9a-f-]{16,}$/i.test(s) ? '*' : s.toLowerCase()));
  return segs.slice(-2).join('/');
}

const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !['the', 'and', 'for', 'via', 'with', 'can', 'from'].includes(w)));

/**
 * Earlier findings this one may duplicate: the same class of weakness on an
 * endpoint of the same shape, or a very similar title. A hint to check your
 * own past reports before submitting, never a verdict.
 */
export function similarFindings(f: FindingShape, others: FindingShape[], limit = 5): { id: string; programId: string; title: string; why: string; score: number }[] {
  const cls = classifyFinding(f);
  const shape = pathShape(f.pathTemplate);
  const mine = words(f.title);
  const out: { id: string; programId: string; title: string; why: string; score: number }[] = [];
  for (const o of others) {
    if (o.id === f.id) continue;
    const sameClass = cls !== 'other' && classifyFinding(o) === cls;
    const sameShape = shape !== '' && pathShape(o.pathTemplate) === shape && o.method === f.method;
    const theirs = words(o.title);
    const common = [...mine].filter((w) => theirs.has(w)).length;
    const titleSim = mine.size && theirs.size ? common / Math.max(mine.size, theirs.size) : 0;
    let score = 0;
    const why: string[] = [];
    if (sameClass && sameShape) {
      score += 0.7;
      why.push(`same kind of weakness on ${f.method} …/${shape}`);
    } else if (sameShape) {
      score += 0.3;
      why.push(`same endpoint shape ${f.method} …/${shape}`);
    }
    if (titleSim >= 0.6) {
      score += 0.4;
      why.push('nearly the same title');
    }
    if (score >= 0.6) out.push({ id: o.id, programId: o.programId, title: o.title, why: why.join(', '), score: Math.min(1, score) });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}

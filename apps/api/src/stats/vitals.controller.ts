import { Controller, Get, Inject, Param, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { SUBMISSION_LABEL, type SubmissionState } from '@scopelace/core';
import { APP_CONFIG, type AppConfig } from '../config';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';
import { teamName } from '../team/whoami';

/*
 * The lead's view of a program, for Overview.
 *
 * Vitals: like a task manager's performance tab, a handful of signals over
 * the last day, week or month, each with the same window before it so the
 * page can say "up" or "down": requests stored, error answers, sign-in
 * failures (401/403, which usually means a test session expired), median
 * response time, new endpoints, new ideas, confirmed findings, endpoints
 * marked tested, and out-of-scope requests refused.
 *
 * Feed: who did what on this program, newest first, from the records that
 * carry a name (claims, comments, findings, reports, imports). Teammates'
 * work appears once their file is merged; nothing is sent anywhere.
 */

const WINDOWS = {
  '24h': { span: 86_400_000, n: 48 },
  '7d': { span: 7 * 86_400_000, n: 42 },
  '30d': { span: 30 * 86_400_000, n: 30 },
} as const;
type Win = keyof typeof WINDOWS;

export const VITAL_KEYS = ['requests', 'errors', 'authFail', 'latencyMs', 'endpoints', 'ideas', 'confirmed', 'tested', 'refused'] as const;
type Key = (typeof VITAL_KEYS)[number];
type Bucket = { at: string } & Record<Key, number | null>;

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return Math.round(s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2);
};

@Controller('programs/:programId/stats')
export class VitalsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get('vitals')
  async vitals(@Param('programId') programId: string, @Query('window') window?: string) {
    await this.programs.get(programId);
    const win: Win = window === '24h' || window === '30d' ? window : '7d';
    const { span, n } = WINDOWS[win];
    const bucketMs = span / n;
    const end = Math.ceil(Date.now() / bucketMs) * bucketMs;
    const from = end - span;
    const prevFrom = from - span;
    const since = new Date(prevFrom);
    const [ex, eps, hyps, reviews, runs] = await Promise.all([
      this.prisma.exchange.findMany({ where: { programId, createdAt: { gte: since } }, select: { createdAt: true, status: true, durationMs: true }, take: 300_000 }),
      this.prisma.endpoint.findMany({ where: { programId, firstSeenAt: { gte: since } }, select: { firstSeenAt: true } }),
      this.prisma.hypothesis.findMany({ where: { programId, OR: [{ createdAt: { gte: since } }, { decidedAt: { gte: since } }] }, select: { createdAt: true, decidedAt: true, status: true } }),
      this.prisma.endpointReview.findMany({ where: { programId, status: 'tested', updatedAt: { gte: since } }, select: { updatedAt: true } }),
      this.prisma.importRun.findMany({ where: { programId, startedAt: { gte: since } }, select: { startedAt: true, finishedAt: true, refusedEntries: true } }),
    ]);
    const buckets: Bucket[] = Array.from({ length: n }, (_, i) => ({ at: new Date(from + i * bucketMs).toISOString(), requests: 0, errors: 0, authFail: 0, latencyMs: null, endpoints: 0, ideas: 0, confirmed: 0, tested: 0, refused: 0 }));
    const prev: Record<Key, number> = { requests: 0, errors: 0, authFail: 0, latencyMs: 0, endpoints: 0, ideas: 0, confirmed: 0, tested: 0, refused: 0 };
    const durations: number[][] = Array.from({ length: n }, () => []);
    const prevDurations: number[] = [];
    // Where a time falls: a bucket of this window, the window before (-1), or neither.
    const slot = (d: Date) => {
      const t = d.getTime();
      if (t >= from) return Math.min(n - 1, Math.floor((t - from) / bucketMs));
      return t >= prevFrom ? -1 : -2;
    };
    const add = (d: Date | null, k: Key, by = 1) => {
      if (!d) return;
      const i = slot(d);
      if (i >= 0) buckets[i]![k] = (buckets[i]![k] ?? 0) + by;
      else if (i === -1) prev[k] += by;
    };
    for (const r of ex) {
      add(r.createdAt, 'requests');
      if (r.status >= 400) add(r.createdAt, 'errors');
      if (r.status === 401 || r.status === 403) add(r.createdAt, 'authFail');
      const i = slot(r.createdAt);
      if (i >= 0) durations[i]!.push(r.durationMs);
      else if (i === -1) prevDurations.push(r.durationMs);
    }
    durations.forEach((d, i) => { buckets[i]!.latencyMs = median(d); });
    for (const e of eps) add(e.firstSeenAt, 'endpoints');
    for (const h of hyps) {
      add(h.createdAt, 'ideas');
      if (h.status === 'confirmed') add(h.decidedAt, 'confirmed');
    }
    for (const r of reviews) add(r.updatedAt, 'tested');
    for (const r of runs) add(r.finishedAt ?? r.startedAt, 'refused', r.refusedEntries);
    const totals = Object.fromEntries(VITAL_KEYS.map((k) => [k, k === 'latencyMs' ? median(durations.flat()) : buckets.reduce((s, b) => s + (b[k] ?? 0), 0)])) as Record<Key, number | null>;
    const previous = { ...prev, latencyMs: median(prevDurations) };
    return { window: win, bucketMs, buckets, totals, previous };
  }

  /** Where the work stands: endpoints by test status, and findings from idea to fixed. */
  @Get('progress')
  async progress(@Param('programId') programId: string) {
    await this.programs.get(programId);
    const where = { programId };
    const [endpoints, reviews, hyps, checking, reported, subs] = await Promise.all([
      this.prisma.endpoint.count({ where }),
      this.prisma.endpointReview.groupBy({ by: ['status'], where, _count: { _all: true } }),
      this.prisma.hypothesis.groupBy({ by: ['status', 'severity'], where, _count: { _all: true } }),
      this.prisma.hypothesis.count({ where: { ...where, status: 'unverified', checkingAt: { not: null } } }),
      this.prisma.hypothesis.count({ where: { ...where, status: 'confirmed', reportedAt: { not: null } } }),
      this.prisma.submission.groupBy({ by: ['state'], where, _count: { _all: true } }),
    ]);
    const review: Record<string, number> = { testing: 0, tested: 0, skip: 0 };
    for (const r of reviews) if (r.status !== 'untested') review[r.status] = (review[r.status] ?? 0) + r._count._all;
    review.untested = Math.max(0, endpoints - review.testing! - review.tested! - review.skip!);
    const sum = (pick: (r: (typeof hyps)[number]) => boolean) => hyps.filter(pick).reduce((n, r) => n + r._count._all, 0);
    const severity: Record<string, number> = {};
    for (const r of hyps) if (r.status === 'confirmed') severity[r.severity ?? 'medium'] = (severity[r.severity ?? 'medium'] ?? 0) + r._count._all;
    const state = Object.fromEntries(subs.map((s) => [s.state, s._count._all]));
    return {
      endpoints,
      review,
      findings: {
        ideas: sum((r) => r.status === 'unverified'),
        checking,
        confirmed: sum((r) => r.status === 'confirmed'),
        refuted: sum((r) => r.status === 'refuted'),
        reported,
        accepted: (state.triaged ?? 0) + (state.resolved ?? 0) + (state.paid ?? 0),
        fixed: (state.resolved ?? 0) + (state.paid ?? 0),
        severity,
      },
    };
  }

  @Get('feed')
  async feed(@Param('programId') programId: string, @Req() req: Request, @Query('take') takeRaw?: string) {
    await this.programs.get(programId);
    const take = Math.min(100, Math.max(5, Number(takeRaw) || 40));
    const me = teamName(this.config.dataDir, programId, (req as Request & { tlUser?: { username: string } }).tlUser?.username) ?? 'You';
    const who = (name: string | null | undefined) => name || me;
    const where = { programId };
    const finding = { select: { id: true, title: true } };
    const [comments, ideas, decided, reported, claims, tested, subs, imports, people, confirmedBy] = await Promise.all([
      this.prisma.findingComment.findMany({ where, orderBy: { createdAt: 'desc' }, take, select: { author: true, text: true, createdAt: true, hypothesis: finding } }),
      this.prisma.hypothesis.findMany({ where: { ...where, source: { not: 'ai' } }, orderBy: { createdAt: 'desc' }, take, select: { id: true, title: true, author: true, createdAt: true } }),
      this.prisma.hypothesis.findMany({ where: { ...where, decidedAt: { not: null } }, orderBy: { decidedAt: 'desc' }, take, select: { id: true, title: true, author: true, status: true, severity: true, decidedAt: true } }),
      this.prisma.hypothesis.findMany({ where: { ...where, reportedAt: { not: null } }, orderBy: { reportedAt: 'desc' }, take, select: { id: true, title: true, author: true, reportedAt: true } }),
      this.prisma.endpointReview.findMany({ where: { ...where, claimedBy: { not: null }, claimedAt: { not: null } }, orderBy: { claimedAt: 'desc' }, take, select: { claimedBy: true, claimedAt: true, status: true, endpoint: { select: { id: true, method: true, host: true, pathTemplate: true } } } }),
      this.prisma.endpointReview.findMany({ where: { ...where, status: { in: ['tested', 'skip'] } }, orderBy: { updatedAt: 'desc' }, take, select: { claimedBy: true, updatedAt: true, status: true, endpoint: { select: { id: true, method: true, host: true, pathTemplate: true } } } }),
      this.prisma.submission.findMany({ where, orderBy: { updatedAt: 'desc' }, take, select: { state: true, platform: true, updatedAt: true, hypothesis: { select: { id: true, title: true, author: true } } } }),
      this.prisma.importRun.findMany({ where: { ...where, status: 'completed' }, orderBy: { startedAt: 'desc' }, take: 10, select: { fileName: true, keptEntries: true, refusedEntries: true, finishedAt: true, startedAt: true } }),
      this.prisma.endpointReview.groupBy({ by: ['claimedBy', 'status'], where: { ...where, claimedBy: { not: null } }, _count: { _all: true } }),
      this.prisma.hypothesis.groupBy({ by: ['author'], where: { ...where, status: 'confirmed' }, _count: { _all: true } }),
    ]);
    const PLATFORM: Record<string, string> = { hackerone: 'HackerOne', bugcrowd: 'Bugcrowd', intigriti: 'Intigriti', yeswehack: 'YesWeHack', jira: 'Jira', github: 'GitHub', gitlab: 'GitLab', linear: 'Linear', email: 'the client' };
    const ep = (e: { method: string; host: string; pathTemplate: string }) => `${e.method} ${e.host}${e.pathTemplate}`;
    type Item = { at: string; who: string; kind: string; text: string; link?: string };
    const items: Item[] = [
      ...comments.map((c) => ({ at: c.createdAt.toISOString(), who: who(c.author), kind: 'comment', text: `commented on “${c.hypothesis.title}”: ${c.text.slice(0, 140)}`, link: `findings?view=list#finding-${c.hypothesis.id}` })),
      ...ideas.map((h) => ({ at: h.createdAt.toISOString(), who: who(h.author), kind: 'idea', text: `added the idea “${h.title}”`, link: `findings?view=list#finding-${h.id}` })),
      ...decided.map((h) => ({ at: h.decidedAt!.toISOString(), who: who(h.author), kind: h.status, text: `${h.status === 'confirmed' ? `confirmed${h.severity ? ` (${h.severity})` : ''}` : h.status === 'refuted' ? 'ruled out' : `marked ${h.status}`} “${h.title}”`, link: `findings?view=list#finding-${h.id}` })),
      ...reported.map((h) => ({ at: h.reportedAt!.toISOString(), who: who(h.author), kind: 'reported', text: `reported “${h.title}”`, link: `findings?view=list#finding-${h.id}` })),
      ...subs.filter((s) => s.state !== 'submitted').map((s) => ({ at: s.updatedAt.toISOString(), who: who(s.hypothesis.author), kind: 'tracking', text: `marked “${s.hypothesis.title}” ${(SUBMISSION_LABEL[s.state as SubmissionState] ?? s.state).toLowerCase()} on ${PLATFORM[s.platform] ?? s.platform}`, link: `findings?view=list#finding-${s.hypothesis.id}` })),
      ...claims.map((r) => ({ at: r.claimedAt!.toISOString(), who: who(r.claimedBy), kind: 'claim', text: `is testing ${ep(r.endpoint)}`, link: `endpoints/${r.endpoint.id}` })),
      ...tested.map((r) => ({ at: r.updatedAt.toISOString(), who: who(r.claimedBy), kind: r.status, text: `${r.status === 'skip' ? 'skipped' : 'finished testing'} ${ep(r.endpoint)}`, link: `endpoints/${r.endpoint.id}` })),
      ...imports.filter((r) => r.keptEntries + r.refusedEntries > 0).map((r) => ({ at: (r.finishedAt ?? r.startedAt).toISOString(), who: me, kind: 'import', text: `imported ${r.fileName}: ${r.keptEntries} kept, ${r.refusedEntries} refused`, link: 'import' })),
    ];
    items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    // One row per person: what they hold now, what they finished, what they found.
    const byName = new Map<string, { name: string; testing: number; tested: number; confirmed: number }>();
    const row = (name: string) => byName.get(name) ?? byName.set(name, { name, testing: 0, tested: 0, confirmed: 0 }).get(name)!;
    for (const p of people) {
      const r = row(who(p.claimedBy));
      if (p.status === 'testing') r.testing += p._count._all;
      if (p.status === 'tested') r.tested += p._count._all;
    }
    for (const c of confirmedBy) row(who(c.author)).confirmed += c._count._all;
    return { me, items: items.slice(0, take), people: [...byName.values()].sort((a, b) => b.testing + b.tested + b.confirmed - (a.testing + a.tested + a.confirmed)) };
  }
}

import { BadRequestException, Body, Controller, Delete, Get, Injectable, NotFoundException, Param, Put, Query } from '@nestjs/common';
import { nextHistory, OPEN_STATES, SUBMISSION_PLATFORMS, SUBMISSION_STATES, type SubmissionRow, similarFindings, summarizeBounties } from '@scopelace/core';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';

/*
 * The bounty tracker and the programs dashboard. After you submit a
 * confirmed finding, record where, its state on the platform and the payout;
 * totals come per program, per month and overall. The dashboard puts every
 * program on one page: authorization, what is left to test, what is waiting
 * on the platform. Nothing here leaves this computer; payouts are not in
 * team or shared files.
 */

const CURRENCY = /^[A-Z]{3}$/;

@Injectable()
export class BountyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async save(programId: string, hypothesisId: string, body: Record<string, unknown>) {
    const h = await this.prisma.hypothesis.findFirst({ where: { id: hypothesisId, programId }, include: { submission: true } });
    if (!h) throw new NotFoundException('No such finding in this program');
    if (h.status !== 'confirmed') throw new BadRequestException('Only confirmed findings are submitted');
    const prev = h.submission;
    const platform = body.platform ?? prev?.platform;
    if (typeof platform !== 'string' || !(SUBMISSION_PLATFORMS as readonly string[]).includes(platform)) throw new BadRequestException(`platform: one of ${SUBMISSION_PLATFORMS.join(', ')}`);
    const state = body.state ?? prev?.state ?? 'submitted';
    if (typeof state !== 'string' || !(SUBMISSION_STATES as readonly string[]).includes(state)) throw new BadRequestException(`state: one of ${SUBMISSION_STATES.join(', ')}`);
    const reference = body.reference === undefined ? (prev?.reference ?? null) : typeof body.reference === 'string' && body.reference.trim() ? body.reference.trim().slice(0, 300) : null;
    const note = body.note === undefined ? (prev?.note ?? null) : typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 2000) : null;
    let payout = prev?.payout ?? null;
    if (body.payout !== undefined) {
      if (body.payout === null || body.payout === '') payout = null;
      else if (typeof body.payout === 'number' && Number.isFinite(body.payout) && body.payout >= 0 && body.payout < 10_000_000) payout = body.payout;
      else throw new BadRequestException('payout: an amount, 0 or more');
    }
    const currency = body.currency === undefined ? (prev?.currency ?? 'USD') : String(body.currency).toUpperCase();
    if (!CURRENCY.test(currency)) throw new BadRequestException('currency: a three-letter code such as USD or EUR');
    const day = (v: unknown, fallback: Date) => {
      if (v === undefined || v === null || v === '') return fallback;
      const d = new Date(String(v));
      if (Number.isNaN(d.getTime())) throw new BadRequestException('Dates as YYYY-MM-DD');
      return d;
    };
    const now = new Date();
    const submittedAt = day(body.submittedAt, prev?.submittedAt ?? now);
    const paidAt = state === 'paid' ? day(body.paidAt, prev?.paidAt ?? now) : null;
    const history = nextHistory((prev?.history as { state: string; at: string }[] | undefined) ?? [], state, state === 'submitted' && !prev ? submittedAt : now);
    const data = { platform, reference, state, payout, currency, submittedAt, paidAt, note, history };
    const row = await this.prisma.submission.upsert({ where: { hypothesisId }, create: { programId, hypothesisId, ...data }, update: data });
    // The board's "Reported" column follows the submission.
    if (!h.reportedAt) await this.prisma.hypothesis.update({ where: { id: hypothesisId }, data: { reportedAt: submittedAt } });
    await this.audit.record({ action: prev ? 'submission.updated' : 'submission.added', targetType: 'hypothesis', targetId: hypothesisId, detail: { programId, platform, state, ...(prev && prev.state !== state && { from: prev.state }) } });
    return row;
  }

  async remove(programId: string, hypothesisId: string) {
    const row = await this.prisma.submission.findFirst({ where: { hypothesisId, programId } });
    if (!row) throw new NotFoundException('This finding has no submission');
    await this.prisma.submission.delete({ where: { id: row.id } });
    await this.audit.record({ action: 'submission.removed', targetType: 'hypothesis', targetId: hypothesisId, detail: { programId } });
    return { removed: true };
  }

  /** Every submission (one program, or all), newest first, with the totals. */
  async list(programId?: string) {
    const rows = await this.prisma.submission.findMany({
      where: programId ? { programId } : {},
      orderBy: { submittedAt: 'desc' },
      include: { hypothesis: { select: { title: true, severity: true, endpoint: { select: { method: true, host: true, pathTemplate: true } } } }, program: { select: { name: true } } },
    });
    const summary = summarizeBounties(rows.map((r) => ({ ...r, history: (r.history as SubmissionRow['history']) ?? [] })));
    return {
      summary,
      programs: Object.fromEntries(rows.map((r) => [r.programId, r.program.name])),
      rows: rows.map((r) => ({
        id: r.id, programId: r.programId, programName: r.program.name, hypothesisId: r.hypothesisId, title: r.hypothesis.title, severity: r.hypothesis.severity,
        endpoint: `${r.hypothesis.endpoint.method} ${r.hypothesis.endpoint.host}${r.hypothesis.endpoint.pathTemplate}`,
        platform: r.platform, reference: r.reference, state: r.state, payout: r.payout, currency: r.currency,
        submittedAt: r.submittedAt, paidAt: r.paidAt, note: r.note, history: r.history, updatedAt: r.updatedAt,
      })),
    };
  }

  /** Earlier findings (any program) this one may duplicate. */
  async similar(programId: string, hypothesisId: string) {
    const h = await this.prisma.hypothesis.findFirst({ where: { id: hypothesisId, programId }, include: { endpoint: { select: { method: true, pathTemplate: true } } } });
    if (!h) throw new NotFoundException('No such finding in this program');
    const others = await this.prisma.hypothesis.findMany({
      where: { id: { not: hypothesisId }, status: 'confirmed' },
      select: { id: true, programId: true, title: true, cwe: true, rationale: true, endpoint: { select: { method: true, pathTemplate: true } }, submission: { select: { platform: true, state: true, reference: true, submittedAt: true } }, program: { select: { name: true } } },
      take: 5000,
      orderBy: { createdAt: 'desc' },
    });
    const byId = new Map(others.map((o) => [o.id, o]));
    const hits = similarFindings(
      { id: h.id, programId, title: h.title, cwe: h.cwe, rationale: h.rationale, method: h.endpoint.method, pathTemplate: h.endpoint.pathTemplate },
      others.map((o) => ({ id: o.id, programId: o.programId, title: o.title, cwe: o.cwe, rationale: o.rationale, method: o.endpoint.method, pathTemplate: o.endpoint.pathTemplate })),
    );
    return hits.map((x) => {
      const o = byId.get(x.id)!;
      return { ...x, programName: o.program.name, submission: o.submission };
    });
  }

  /** Every program at a glance. */
  async dashboard() {
    const programs = await this.prisma.program.findMany({ select: { id: true, name: true, scope: true, updatedAt: true }, orderBy: { updatedAt: 'desc' } });
    const [eps, reviews, hyps, subs, last] = await Promise.all([
      this.prisma.endpoint.groupBy({ by: ['programId'], _count: { _all: true } }),
      this.prisma.endpointReview.groupBy({ by: ['programId', 'status'], _count: { _all: true } }),
      this.prisma.hypothesis.groupBy({ by: ['programId', 'status'], _count: { _all: true } }),
      this.prisma.submission.findMany({ select: { programId: true, state: true, payout: true, currency: true, submittedAt: true, paidAt: true, history: true } }),
      this.prisma.exchange.groupBy({ by: ['programId'], _max: { startedAt: true } }),
    ]);
    const today = new Date().toISOString().slice(0, 10);
    const count = <T extends { programId: string; _count: { _all: number } }>(rows: T[], id: string, pick?: (r: T) => boolean) => rows.filter((r) => r.programId === id && (!pick || pick(r))).reduce((n, r) => n + r._count._all, 0);
    const list = programs.map((p) => {
      const scope = p.scope as { authorization?: { expiresAt?: string }; killSwitch?: boolean; discovery?: boolean; rules?: { kind: string }[] };
      const endpoints = count(eps, p.id);
      const done = count(reviews, p.id, (r) => r.status === 'tested' || r.status === 'skip');
      const mine = subs.filter((s) => s.programId === p.id);
      const sum = summarizeBounties(mine.map((s) => ({ ...s, history: (s.history as SubmissionRow['history']) ?? [] })));
      const expiresAt = scope.authorization?.expiresAt ?? null;
      return {
        id: p.id, name: p.name, updatedAt: p.updatedAt,
        killSwitch: !!scope.killSwitch, discovery: !!scope.discovery, inScopeRules: (scope.rules ?? []).filter((r) => r.kind === 'include').length,
        expiresAt, daysLeft: expiresAt ? Math.round((new Date(expiresAt).getTime() - new Date(today).getTime()) / 86_400_000) : null,
        endpoints, tested: done, untested: Math.max(0, endpoints - done),
        unverified: count(hyps, p.id, (r) => r.status === 'unverified'), confirmed: count(hyps, p.id, (r) => r.status === 'confirmed'),
        submissions: mine.length, waiting: mine.filter((s) => (OPEN_STATES as readonly string[]).includes(s.state)).length, paid: sum.paid,
        lastTraffic: last.find((l) => l.programId === p.id)?._max.startedAt ?? null,
      };
    });
    const all = summarizeBounties(subs.map((s) => ({ ...s, history: (s.history as SubmissionRow['history']) ?? [] })));
    return { programs: list, bounties: { paid: all.paid, pending: all.pending, count: all.count, acceptance: all.acceptance, byMonth: all.byMonth } };
  }
}

@Controller()
export class BountyController {
  constructor(private readonly bounty: BountyService) {}

  @Put('programs/:programId/hypotheses/:id/submission')
  save(@Param('programId') programId: string, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.bounty.save(programId, id, body ?? {});
  }

  @Delete('programs/:programId/hypotheses/:id/submission')
  remove(@Param('programId') programId: string, @Param('id') id: string) {
    return this.bounty.remove(programId, id);
  }

  @Get('programs/:programId/hypotheses/:id/similar')
  similar(@Param('programId') programId: string, @Param('id') id: string) {
    return this.bounty.similar(programId, id);
  }

  @Get('bounties')
  list(@Query('programId') programId?: string) {
    return this.bounty.list(programId || undefined);
  }

  @Get('dashboard')
  dashboard() {
    return this.bounty.dashboard();
  }
}

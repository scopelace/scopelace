import { BadRequestException, Controller, Get, Injectable, Param, Query } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';

/*
 * "Done for today": what was tested since the start of your day (the browser
 * sends it, so it is your local midnight), the defects logged and verified,
 * and what is still open or waiting for a retest. Read-only, from your own
 * records; the dashboard turns it into a stand-up note to paste.
 */

const SEVERITY = ['critical', 'high', 'medium', 'low', 'info'];

export interface Today {
  since: string;
  requests: number;
  endpointsTested: number;
  cases: { passed: number; failed: number; blocked: number; skipped: number };
  defectsLogged: { id: string; title: string; severity: string }[];
  verified: number;
  reopenedToday: number;
  open: { total: number; bySeverity: Record<string, number>; top: { id: string; title: string; severity: string; state: string }[] };
  waitingRetest: { id: string; title: string; fixedIn: string | null }[];
}

@Injectable()
export class TodayService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
  ) {}

  async get(programId: string, sinceRaw?: string): Promise<Today> {
    await this.programs.get(programId);
    const now = Date.now();
    let since = new Date(now - 24 * 3600_000);
    if (sinceRaw !== undefined) {
      const d = new Date(sinceRaw);
      if (Number.isNaN(d.getTime())) throw new BadRequestException('since must be a date, e.g. 2026-11-26T00:00:00.000Z');
      // At most a week back, and not in the future.
      since = new Date(Math.min(now, Math.max(d.getTime(), now - 7 * 24 * 3600_000)));
    }
    const [requests, endpointsTested, caseRows, logged, verified, reopenedToday, open, waiting] = await Promise.all([
      this.prisma.exchange.count({ where: { programId, createdAt: { gte: since } } }),
      this.prisma.endpointReview.count({ where: { programId, status: 'tested', updatedAt: { gte: since } } }),
      this.prisma.testCase.groupBy({ by: ['result'], where: { programId, testedAt: { gte: since } }, _count: { _all: true } }),
      this.prisma.hypothesis.findMany({ where: { programId, status: 'confirmed', OR: [{ decidedAt: { gte: since } }, { decidedAt: null, createdAt: { gte: since } }] }, select: { id: true, title: true, severity: true }, orderBy: { createdAt: 'asc' }, take: 50 }),
      this.prisma.hypothesis.count({ where: { programId, verifiedAt: { gte: since } } }),
      this.prisma.auditEvent.count({ where: { action: 'defect.reopen', at: { gte: since }, targetId: { in: (await this.prisma.hypothesis.findMany({ where: { programId, reopenCount: { gt: 0 } }, select: { id: true } })).map((h) => h.id) } } }),
      this.prisma.hypothesis.findMany({ where: { programId, status: 'confirmed', OR: [{ defectState: null }, { defectState: { in: ['open', 'reopened'] } }] }, select: { id: true, title: true, severity: true, defectState: true } }),
      this.prisma.hypothesis.findMany({ where: { programId, status: 'confirmed', defectState: 'fixed' }, select: { id: true, title: true, fixedIn: true }, orderBy: { fixedAt: 'asc' }, take: 20 }),
    ]);
    const cases = { passed: 0, failed: 0, blocked: 0, skipped: 0 };
    for (const g of caseRows) if (g.result in cases) cases[g.result as keyof typeof cases] = g._count._all;
    const sev = (s: string | null) => (s && SEVERITY.includes(s) ? s : 'info');
    const bySeverity: Record<string, number> = {};
    for (const h of open) bySeverity[sev(h.severity)] = (bySeverity[sev(h.severity)] ?? 0) + 1;
    const top = [...open]
      .sort((a, b) => SEVERITY.indexOf(sev(a.severity)) - SEVERITY.indexOf(sev(b.severity)))
      .slice(0, 5)
      .map((h) => ({ id: h.id, title: h.title, severity: sev(h.severity), state: h.defectState ?? 'open' }));
    return {
      since: since.toISOString(),
      requests,
      endpointsTested,
      cases,
      defectsLogged: logged.map((h) => ({ id: h.id, title: h.title, severity: sev(h.severity) })),
      verified,
      reopenedToday,
      open: { total: open.length, bySeverity, top },
      waitingRetest: waiting,
    };
  }
}

@Controller('programs/:programId/today')
export class TodayController {
  constructor(private readonly today: TodayService) {}

  /** ?since= the start of your day (ISO), at most a week back; the last 24 hours without it. */
  @Get()
  get(@Param('programId') programId: string, @Query('since') since?: string) {
    return this.today.get(programId, since);
  }
}

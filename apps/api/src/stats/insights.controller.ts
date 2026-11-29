import { Controller, Get, Injectable, Param } from '@nestjs/common';
import { IdentitiesService } from '../insight/identities.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';

/*
 * What the stored traffic shows, in plain sentences: where the requests go,
 * what started failing and when, what is slow, what is new, where test users
 * got different answers, how much changes data. Each note says where to
 * look. Descriptions of your own data only: no suggestions of attacks.
 */

export interface TrafficNote {
  id: string;
  tone: 'info' | 'warn' | 'good';
  text: string;
  /** Page inside the program, with a query when useful. */
  to?: string;
}

const HOUR = 3_600_000;
const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);

@Injectable()
export class InsightsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
    private readonly identities: IdentitiesService,
  ) {}

  async notes(programId: string): Promise<TrafficNote[]> {
    await this.programs.get(programId);
    const total = await this.prisma.exchange.count({ where: { programId } });
    if (total === 0) return [];
    const last = await this.prisma.exchange.findFirst({ where: { programId }, orderBy: { startedAt: 'desc' }, select: { startedAt: true } });
    // "Recent" is measured from the newest captured request, so imported files read the same as live traffic.
    const now = last!.startedAt.getTime();
    const [byEndpoint, endpoints, writes, slowGroups, recentErr, earlierErr, newEps, matrix] = await Promise.all([
      this.prisma.exchange.groupBy({ by: ['endpointId'], where: { programId }, _count: { _all: true }, orderBy: { _count: { endpointId: 'desc' } }, take: 3 }),
      this.prisma.endpoint.findMany({ where: { programId }, select: { id: true, method: true, pathTemplate: true, firstSeenAt: true } }),
      this.prisma.exchange.count({ where: { programId, method: { in: ['POST', 'PUT', 'PATCH', 'DELETE'] } } }),
      this.prisma.exchange.groupBy({ by: ['endpointId'], where: { programId, durationMs: { gte: 1000 } }, _count: { _all: true }, orderBy: { _count: { endpointId: 'desc' } }, take: 5 }),
      this.prisma.exchange.groupBy({ by: ['endpointId'], where: { programId, status: { gte: 400 }, startedAt: { gte: new Date(now - HOUR) } }, _count: { _all: true } }),
      this.prisma.exchange.groupBy({ by: ['endpointId'], where: { programId, status: { gte: 400 }, startedAt: { lt: new Date(now - HOUR) } }, _count: { _all: true } }),
      this.prisma.endpoint.count({ where: { programId, firstSeenAt: { gte: new Date(now - 24 * HOUR) } } }),
      this.identities.matrix(programId).catch(() => null),
    ]);
    const label = new Map(endpoints.map((e) => [e.id, `${e.method} ${e.pathTemplate}`]));
    const notes: TrafficNote[] = [];

    // Where the requests go.
    const top = byEndpoint.reduce((n, g) => n + g._count._all, 0);
    if (endpoints.length > 5 && pct(top, total) >= 50) {
      notes.push({ id: 'concentration', tone: 'info', text: `${pct(top, total)}% of requests go to ${byEndpoint.length} endpoints (${byEndpoint.map((g) => label.get(g.endpointId)).filter(Boolean).join(', ')}). The other ${endpoints.length - byEndpoint.length} share the rest: some may have been called only once.`, to: 'endpoints' });
    }
    // What started failing recently.
    const before = new Set(earlierErr.map((g) => g.endpointId));
    const started = recentErr.filter((g) => !before.has(g.endpointId));
    if (started.length) {
      notes.push({ id: 'new-errors', tone: 'warn', text: `${started.length} endpoint${started.length === 1 ? '' : 's'} started answering with errors in the last hour of traffic: ${started.slice(0, 3).map((g) => label.get(g.endpointId)).join(', ')}${started.length > 3 ? '…' : ''}. Their pages show "Answers over time".`, to: `endpoints/${started[0]!.endpointId}` });
    }
    // What is slow.
    if (slowGroups.length) {
      notes.push({ id: 'slow', tone: 'warn', text: `${slowGroups.length === 5 ? '5 or more' : slowGroups.length} endpoint${slowGroups.length === 1 ? '' : 's'} took a second or more at least once, most often ${label.get(slowGroups[0]!.endpointId)} (${slowGroups[0]!._count._all}×).`, to: `endpoints/${slowGroups[0]!.endpointId}` });
    }
    // What is new.
    if (newEps > 0 && newEps < endpoints.length) {
      notes.push({ id: 'new-endpoints', tone: 'info', text: `${newEps} endpoint${newEps === 1 ? '' : 's'} first appeared in the last day of traffic: new features or newly visited ones, and not tested yet.`, to: 'review' });
    }
    // Where test users got different answers.
    const flagged = (matrix?.rows ?? []).filter((r: { flags: unknown[] }) => r.flags.length).length;
    if (flagged) {
      notes.push({ id: 'users-differ', tone: 'warn', text: `${flagged} endpoint${flagged === 1 ? '' : 's'} answered your test users differently (one allowed, another refused, or different data). The Access Matrix shows who got what.`, to: 'access' });
    }
    // How much changes data.
    notes.push({ id: 'writes', tone: 'info', text: writes ? `${pct(writes, total)}% of requests change data (POST, PUT, PATCH, DELETE): ${writes} of ${total}.` : `All ${total} requests only read data: no POST, PUT, PATCH or DELETE was captured yet.`, to: 'traffic?method=POST' });
    if (!started.length && !slowGroups.length && !flagged) notes.push({ id: 'calm', tone: 'good', text: 'No new errors, no slow answers and no differences between test users in the traffic so far.' });
    return notes;
  }
}

@Controller('programs/:programId/stats')
export class InsightsController {
  constructor(private readonly insights: InsightsService) {}

  @Get('insights')
  notes(@Param('programId') programId: string) {
    return this.insights.notes(programId);
  }
}

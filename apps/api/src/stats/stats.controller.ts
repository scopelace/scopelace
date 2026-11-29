import { Controller, Get, Param, Query } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';

@Controller('programs/:programId/stats')
export class StatsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
  ) {}

  /**
   * The heartbeat: requests as they arrive (stored), errors among them, and
   * out-of-scope requests refused, in 60 buckets over the last 5 minutes,
   * hour or day. Polled by the live line on Overview and Traffic.
   */
  @Get('pulse')
  async pulse(@Param('programId') programId: string, @Query('window') window?: string) {
    await this.programs.get(programId);
    const span = window === '24h' ? 86_400_000 : window === '1h' ? 3_600_000 : 300_000;
    const bucketMs = span / 60;
    const now = Date.now();
    const end = Math.ceil(now / bucketMs) * bucketMs;
    const from = end - span;
    const since = new Date(from);
    const [rows, runs] = await Promise.all([
      this.prisma.exchange.findMany({ where: { programId, createdAt: { gte: since } }, select: { createdAt: true, status: true }, take: 200_000 }),
      this.prisma.importRun.findMany({ where: { programId, startedAt: { gte: since } }, select: { startedAt: true, finishedAt: true, refusedEntries: true } }),
    ]);
    const points = Array.from({ length: 60 }, (_, i) => ({ at: new Date(from + i * bucketMs).toISOString(), requests: 0, errors: 0, refused: 0 }));
    const slot = (t: number) => Math.min(59, Math.floor((t - from) / bucketMs));
    for (const r of rows) {
      const i = slot(r.createdAt.getTime());
      if (i < 0) continue;
      points[i]!.requests++;
      if (r.status >= 400) points[i]!.errors++;
    }
    for (const r of runs) {
      const i = slot((r.finishedAt ?? r.startedAt).getTime());
      if (i >= 0) points[i]!.refused += r.refusedEntries;
    }
    return { window: window === '24h' || window === '1h' ? window : '5m', bucketMs, now: new Date(now).toISOString(), points };
  }

  @Get()
  async stats(@Param('programId') programId: string) {
    await this.programs.get(programId);
    const where = { programId };
    const [exchanges, endpoints, imports, hosts, methods, statuses, runs, lastExchange] = await Promise.all([
      this.prisma.exchange.count({ where }),
      this.prisma.endpoint.count({ where }),
      this.prisma.importRun.count({ where }),
      this.prisma.exchange.groupBy({ by: ['host'], where, _count: { _all: true }, orderBy: { host: 'asc' } }),
      this.prisma.exchange.groupBy({ by: ['method'], where, _count: { _all: true } }),
      this.prisma.exchange.groupBy({ by: ['status'], where, _count: { _all: true } }),
      this.prisma.importRun.findMany({ where, select: { refusedEntries: true, refused: true } }),
      this.prisma.exchange.findFirst({ where, orderBy: { startedAt: 'desc' }, select: { startedAt: true } }),
    ]);
    const statusClasses: Record<string, number> = {};
    for (const s of statuses) {
      const k = `${Math.floor(s.status / 100)}xx`;
      statusClasses[k] = (statusClasses[k] ?? 0) + s._count._all;
    }
    const refusedByHost: Record<string, number> = {};
    const refusedByReason: Record<string, number> = {};
    let refusedTotal = 0;
    for (const r of runs) {
      refusedTotal += r.refusedEntries;
      const detail = r.refused as { byHost?: Record<string, number>; byReason?: Record<string, number> };
      for (const [h, n] of Object.entries(detail.byHost ?? {})) refusedByHost[h] = (refusedByHost[h] ?? 0) + n;
      for (const [k, n] of Object.entries(detail.byReason ?? {})) refusedByReason[k] = (refusedByReason[k] ?? 0) + n;
    }
    return {
      exchanges,
      endpoints,
      imports,
      hosts: hosts.map((h) => ({ host: h.host, count: h._count._all })),
      methods: Object.fromEntries(methods.map((m) => [m.method, m._count._all])),
      statusClasses,
      refused: { total: refusedTotal, byHost: refusedByHost, byReason: refusedByReason },
      lastSeenAt: lastExchange?.startedAt ?? null,
      activity: await this.activity(programId),
    };
  }

  /**
   * Requests over time, in at most 48 buckets sized to the span of the
   * capture (a minute for a short session, a week for months), with how many
   * answered with an error status.
   */
  private async activity(programId: string) {
    const rows = await this.prisma.exchange.findMany({ where: { programId }, select: { startedAt: true, status: true }, orderBy: { startedAt: 'desc' }, take: 50_000 });
    if (!rows.length) return { bucketMs: 0, buckets: [] as { at: string; count: number; errors: number }[] };
    const last = rows[0]!.startedAt.getTime();
    const first = rows[rows.length - 1]!.startedAt.getTime();
    const sizes = [60_000, 300_000, 900_000, 3_600_000, 21_600_000, 86_400_000, 604_800_000];
    const bucketMs = sizes.find((b) => (last - first) / b < 48) ?? sizes[sizes.length - 1]!;
    const start = Math.floor(first / bucketMs) * bucketMs;
    const n = Math.min(48, Math.floor((last - start) / bucketMs) + 1);
    const from = Math.floor(last / bucketMs) * bucketMs - (n - 1) * bucketMs;
    const buckets = Array.from({ length: n }, (_, i) => ({ at: new Date(from + i * bucketMs).toISOString(), count: 0, errors: 0 }));
    for (const r of rows) {
      const i = Math.floor((r.startedAt.getTime() - from) / bucketMs);
      if (i < 0 || i >= n) continue;
      buckets[i]!.count++;
      if (r.status >= 400) buckets[i]!.errors++;
    }
    return { bucketMs, buckets };
  }
}

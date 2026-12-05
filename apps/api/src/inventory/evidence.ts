import { captureTime, hasVerifiedTime, VERIFIED_TIME_SOURCES } from '@scopelace/core';
import type { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';

interface Run { adapter: string; fileName: string; startedAt: Date }

/** A stored request with where it came from: source, verified capture time (or null) and import time. */
export function exchangeEvidence<T extends { startedAt: Date; importRun: Run }>(row: T) {
  const { importRun, ...rest } = row;
  return {
    ...rest,
    source: importRun.adapter,
    sourceFile: importRun.fileName,
    capturedAt: captureTime(importRun.adapter, importRun.fileName, row.startedAt),
    importedAt: importRun.startedAt,
  };
}

/** Import runs whose times are verified. The two ZAP kinds share a name, so ZAP matches on the file name as well. */
const verifiedRuns: Prisma.ImportRunWhereInput = {
  OR: [
    { adapter: { in: [...VERIFIED_TIME_SOURCES] } },
    { adapter: 'zap', OR: [{ fileName: { startsWith: 'zap http' } }, { AND: [{ fileName: { startsWith: 'zap-2' } }, { fileName: { endsWith: 'Z.har' } }] }] },
  ],
};

/**
 * Filter by source and capture window. A window only ever matches requests with
 * a verified capture time. Returns null when a bound is not a date.
 */
export function timeAndSourceWhere(source?: string, from?: string, to?: string): Prisma.ExchangeWhereInput | null {
  const bound = (v: string | undefined) => (v ? new Date(v) : undefined);
  const gte = bound(from);
  const lt = bound(to);
  if ([gte, lt].some((d) => d && Number.isNaN(d.getTime()))) return null;
  const run: Prisma.ImportRunWhereInput[] = [];
  if (typeof source === 'string' && source) run.push({ adapter: source.slice(0, 200) });
  const windowed = Boolean(gte || lt);
  if (windowed) run.push(verifiedRuns);
  return {
    ...(run.length && { importRun: { is: { AND: run } } }),
    ...(windowed && { startedAt: { gt: new Date(0), ...(gte && { gte }), ...(lt && { lt }) } }),
  };
}

export async function trafficSources(prisma: PrismaService, programId: string) {
  const runs = await prisma.importRun.findMany({ where: { programId }, select: { id: true, adapter: true, fileName: true } });
  const counts = await prisma.exchange.groupBy({ by: ['importRunId'], where: { programId }, _count: { _all: true } });
  const noTime = await prisma.exchange.groupBy({ by: ['importRunId'], where: { programId, startedAt: { lte: new Date(0) } }, _count: { _all: true } });
  const missing = new Map(noTime.map((c) => [c.importRunId, c._count._all]));
  const byId = new Map(runs.map((r) => [r.id, r]));
  const sources = new Map<string, { source: string; requests: number; withoutCaptureTime: number }>();
  for (const c of counts) {
    const run = byId.get(c.importRunId);
    if (!run) continue;
    const s = sources.get(run.adapter) ?? { source: run.adapter, requests: 0, withoutCaptureTime: 0 };
    s.requests += c._count._all;
    s.withoutCaptureTime += hasVerifiedTime(run.adapter, run.fileName) ? (missing.get(run.id) ?? 0) : c._count._all;
    sources.set(run.adapter, s);
  }
  return [...sources.values()].sort((a, b) => a.source.localeCompare(b.source));
}

import { Injectable } from '@nestjs/common';
import { findRuns, type HarEntry, RUN_MIN, type RunExchange } from '@scopelace/core';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';

/** Most requests read per endpoint, and rows returned per run. */
const PER_ENDPOINT = 2000;
const ROWS = 1000;

/**
 * Run results: lists of values you sent through your proxy (Caido Automate,
 * Burp Intruder, ZAP Fuzzer) and imported back, found in stored traffic.
 */
@Injectable()
export class RunsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
  ) {}

  async list(programId: string, endpointId?: string) {
    await this.programs.get(programId);
    const busy = await this.prisma.exchange.groupBy({ by: ['endpointId'], where: { programId, ...(endpointId && { endpointId }) }, _count: { _all: true } });
    const ids = busy.filter((b) => b._count._all >= RUN_MIN).map((b) => b.endpointId);
    const exchanges: RunExchange[] = [];
    for (const id of ids) {
      const rows = await this.prisma.exchange.findMany({ where: { endpointId: id }, orderBy: { startedAt: 'desc' }, take: PER_ENDPOINT, select: { id: true, endpointId: true, startedAt: true, entry: true } });
      for (const r of rows) exchanges.push({ id: r.id, endpointId: r.endpointId, startedAt: r.startedAt, entry: r.entry as unknown as HarEntry });
    }
    const runs = findRuns(exchanges);
    const eps = new Map((await this.prisma.endpoint.findMany({ where: { id: { in: [...new Set(runs.map((r) => r.endpointId))] } }, select: { id: true, method: true, host: true, pathTemplate: true } })).map((e) => [e.id, e]));
    return runs.map((r) => ({ ...r, endpoint: eps.get(r.endpointId)!, rows: r.rows.slice(0, ROWS), truncated: r.rows.length > ROWS }));
  }
}

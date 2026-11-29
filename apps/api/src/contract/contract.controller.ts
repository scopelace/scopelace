import { BadRequestException, Body, Controller, Get, Injectable, Param, Put } from '@nestjs/common';
import { checkJson, type Contract, explainDifference, type HarEntry, schemaForStatus, surfaceKey } from '@scopelace/core';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';

/*
 * Stored answers checked against the API document (OpenAPI responses):
 * statuses it does not list, and fields missing, of the wrong type or not
 * allowed. Read-only: only answers already captured are looked at.
 */

const PER_OPERATION = 25;

interface Problem { at: string; problem: string; count: number; exampleId: string; exampleStatus: number; kind: string; expected: string; observed: string; review: string | null }
const STATES = ['bug', 'expected', 'doc'] as const;

@Injectable()
export class ContractService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
    private readonly audit: AuditService,
  ) {}

  /** Your decision on one difference (bug, expected, document out of date), or null to clear it. */
  async review(programId: string, body: unknown) {
    await this.programs.get(programId);
    const b = (body ?? {}) as Record<string, unknown>;
    const str = (v: unknown, max: number) => typeof v === 'string' && v.length > 0 && v.length <= max;
    if (!str(b.opKey, 600) || !str(b.at, 600) || !str(b.problem, 300)) throw new BadRequestException('opKey, at and problem are required');
    const key = { programId, opKey: b.opKey as string, at: b.at as string, problem: b.problem as string };
    if (b.state === null) {
      await this.prisma.contractReview.deleteMany({ where: key });
    } else {
      if (!STATES.includes(b.state as (typeof STATES)[number])) throw new BadRequestException('state must be bug, expected, doc or null');
      const note = typeof b.note === 'string' ? b.note.slice(0, 2000) : null;
      await this.prisma.contractReview.upsert({ where: { programId_opKey_at_problem: key }, create: { ...key, state: b.state as string, note }, update: { state: b.state as string, note } });
    }
    await this.audit.record({ action: 'contract.reviewed', targetType: 'program', targetId: programId, detail: { opKey: key.opKey, at: key.at, problem: key.problem, state: (b.state as string | null) ?? null } });
    return { ok: true };
  }

  async check(programId: string) {
    await this.programs.get(programId);
    const [declared, endpoints] = await Promise.all([
      this.prisma.declaredEndpoint.findMany({ where: { programId, source: 'openapi' }, select: { id: true, method: true, host: true, pathTemplate: true, key: true, summary: true, contract: true } }),
      this.prisma.endpoint.findMany({ where: { programId }, select: { id: true, method: true, host: true, pathTemplate: true } }),
    ]);
    const byKey = new Map<string, typeof endpoints>();
    for (const e of endpoints) {
      const k = surfaceKey(e.method, e.pathTemplate);
      byKey.set(k, [...(byKey.get(k) ?? []), e]);
    }
    const withContract = declared.filter((d) => d.contract);
    const reviews = new Map((await this.prisma.contractReview.findMany({ where: { programId } })).map((r) => [`${r.opKey} ${r.at} ${r.problem}`, r.state]));
    const operations = [];
    for (const d of withContract) {
      const eps = (byKey.get(d.key) ?? []).filter((e) => !d.host || e.host === d.host);
      if (!eps.length) {
        operations.push({ id: d.id, opKey: d.key, method: d.method, host: d.host, pathTemplate: d.pathTemplate, summary: d.summary, documentedStatuses: Object.keys((d.contract ?? {}) as object), endpointIds: [], checked: 0, passed: 0, skipped: 0, statuses: [] as { status: number; count: number; exampleId: string; review: string | null }[], problems: [] as Problem[] });
        continue;
      }
      const contract = d.contract as unknown as Contract;
      const rows = await this.prisma.exchange.findMany({ where: { programId, endpointId: { in: eps.map((e) => e.id) } }, orderBy: { startedAt: 'desc' }, take: PER_OPERATION, select: { id: true, status: true, entry: true } });
      const statuses = new Map<number, { count: number; exampleId: string }>();
      const problems = new Map<string, Problem>();
      let checked = 0;
      let passed = 0;
      let skipped = 0;
      for (const r of rows) {
        const schema = schemaForStatus(contract, r.status);
        if (schema === undefined) {
          const s = statuses.get(r.status) ?? { count: 0, exampleId: r.id };
          s.count += 1;
          statuses.set(r.status, s);
          checked += 1;
          continue;
        }
        if (schema === null) {
          checked += 1;
          passed += 1;
          continue;
        }
        const text = (r.entry as unknown as HarEntry).response.content.text;
        let body: unknown;
        try {
          body = text ? JSON.parse(text) : undefined;
        } catch {
          body = undefined;
        }
        // No body, or one cut short in storage: nothing reliable to compare.
        if (body === undefined) {
          skipped += 1;
          continue;
        }
        checked += 1;
        const found = checkJson(schema, body);
        if (!found.length) passed += 1;
        for (const p of found) {
          const k = `${p.at} ${p.problem}`;
          const prev = problems.get(k);
          if (prev) prev.count += 1;
          else problems.set(k, { ...p, ...explainDifference(schema, body, p.at, p.problem), count: 1, exampleId: r.id, exampleStatus: r.status, review: reviews.get(`${d.key} ${p.at} ${p.problem}`) ?? null });
        }
      }
      operations.push({
        id: d.id, opKey: d.key, method: d.method, host: d.host, pathTemplate: d.pathTemplate, summary: d.summary, documentedStatuses: Object.keys(contract),
        endpointIds: eps.map((e) => e.id), checked, passed, skipped,
        statuses: [...statuses.entries()].map(([status, v]) => ({ status, ...v, review: reviews.get(`${d.key} status ${status}`) ?? null })).sort((a, b) => b.count - a.count),
        problems: [...problems.values()].sort((a, b) => b.count - a.count).slice(0, 30),
      });
    }
    operations.sort((a, b) => (b.problems.length + b.statuses.length) - (a.problems.length + a.statuses.length) || b.checked - a.checked);
    return {
      documented: declared.length,
      withSchema: withContract.length,
      called: operations.filter((o) => o.endpointIds.length).length,
      failing: operations.filter((o) => o.problems.length || o.statuses.length).length,
      operations,
    };
  }
}

@Controller('programs/:programId/contract')
export class ContractController {
  constructor(private readonly contract: ContractService) {}

  @Get()
  check(@Param('programId') programId: string) {
    return this.contract.check(programId);
  }

  @Put('review')
  review(@Param('programId') programId: string, @Body() body: unknown) {
    return this.contract.review(programId, body);
  }
}

import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { focusOf, RULE_PACKS, surfaceKey } from '@scopelace/core';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';
import { FindingsService } from '../findings/findings.service';
import { ALL_ITEM_IDS, ASVS_OF, checklistFor, type Facts, firstSteps } from './checklist';

export const COVERAGE_STATUSES = ['todo', 'doing', 'done', 'na'] as const;

@Injectable()
export class CoverageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
    private readonly audit: AuditService,
    private readonly findings: FindingsService,
  ) {}

  async facts(programId: string): Promise<Facts> {
    const scope = await this.programs.scopeOf(programId);
    const qa = focusOf(scope) !== 'security';
    const qaRuleNames = RULE_PACKS.find((p) => p.id === 'qa-checks')?.rules.map((r) => r.name) ?? [];
    const [tested, identities, serverErrors, clientErrors, slow, rulesOn, retests, rulesEnabled, goals] = await Promise.all([
      this.prisma.endpointReview.count({ where: { programId, status: { in: ['tested', 'skip'] } } }),
      this.prisma.identity.count({ where: { programId } }),
      this.prisma.exchange.count({ where: { programId, status: { gte: 500 } } }),
      this.prisma.exchange.count({ where: { programId, status: { gte: 400, lt: 500 } } }),
      this.prisma.exchange.count({ where: { programId, durationMs: { gte: 2000 } } }),
      this.prisma.watchRule.count({ where: { OR: [{ programId }, { programId: null }], enabled: true, name: { in: qaRuleNames } } }),
      // Retest state costs a comparison per finding: only for QA programs, whose checklist uses it.
      qa ? this.findings.retest(programId).then((r) => r.findings).catch(() => []) : Promise.resolve([]),
      this.prisma.watchRule.count({ where: { OR: [{ programId }, { programId: null }], enabled: true } }),
      this.prisma.goal.count({ where: { programId } }),
    ]);
    const day = qa ? await this.qaDay(programId) : undefined;
    const retested = (retests as { verdict: string }[]).filter((r) => r.verdict !== 'not-retested' && r.verdict !== 'no-proof').length;
    const [runs, caido, endpoints, declared, modules, leadGroups, leadTools, hyp, aiJobs] = await Promise.all([
      this.prisma.importRun.findMany({ where: { programId, status: 'completed' }, select: { adapter: true }, distinct: ['adapter'] }),
      this.prisma.caidoSync.findUnique({ where: { programId } }),
      this.prisma.endpoint.findMany({ where: { programId }, select: { method: true, host: true, pathTemplate: true } }),
      this.prisma.declaredEndpoint.findMany({ where: { programId }, select: { host: true, key: true } }),
      this.prisma.moduleRun.findMany({ where: { programId, status: 'completed' }, select: { moduleId: true }, distinct: ['moduleId'] }),
      this.prisma.lead.groupBy({ by: ['kind', 'status'], where: { programId }, _count: { _all: true } }),
      this.prisma.lead.findMany({ where: { programId }, select: { tool: true }, distinct: ['tool'] }),
      this.prisma.hypothesis.groupBy({ by: ['status'], where: { programId }, _count: { _all: true } }),
      this.prisma.aiJob.count({ where: { programId } }),
    ]);
    const seen = new Map<string, Set<string>>();
    for (const e of endpoints) {
      const k = surfaceKey(e.method, e.pathTemplate);
      (seen.get(k) ?? seen.set(k, new Set()).get(k)!).add(e.host);
    }
    const leads: Facts['leads'] = {};
    for (const g of leadGroups) {
      const l = (leads[g.kind] ??= { open: 0, total: 0 });
      l.total += g._count._all;
      if (g.status === 'open' || g.status === 'reviewing') l.open += g._count._all;
    }
    const h = Object.fromEntries(hyp.map((g) => [g.status, g._count._all]));
    return {
      adapters: new Set(runs.map((r) => r.adapter)),
      caido: Boolean(caido),
      endpoints: endpoints.length,
      declared: declared.length,
      declaredNotSeen: declared.filter((d) => {
        const hosts = seen.get(d.key);
        return !(hosts && (d.host === '' || hosts.has(d.host)));
      }).length,
      hosts: new Set(endpoints.map((e) => e.host)).size,
      modules: new Set(modules.map((m) => m.moduleId)),
      leads,
      leadTools: new Set(leadTools.map((l) => l.tool)),
      hypotheses: { unverified: h['unverified'] ?? 0, confirmed: h['confirmed'] ?? 0, total: Object.values(h).reduce((a, b) => a + b, 0) },
      aiJobs,
      hasExpiry: Boolean(scope.authorization.expiresAt),
      rules: scope.rules.length,
      qa: { tested, identities, serverErrors, clientErrors, slow, rulesOn, retested, ...(day && { day }) },
      rulesEnabled,
      goals,
    };
  }

  /** Counts for the guided QA first day. A test-case library export is not the report. */
  private async qaDay(programId: string): Promise<NonNullable<Facts['qa']['day']>> {
    const [cases, casesRun, fromCases, retested, runs, exportEvents] = await Promise.all([
      this.prisma.testCase.count({ where: { programId } }),
      this.prisma.testCase.count({ where: { programId, result: { not: 'not-run' } } }),
      this.prisma.testCase.count({ where: { programId, hypothesisId: { not: null } } }),
      // Retested at least once, even if fixed again since: verified, reopened, or a verification on record.
      this.prisma.hypothesis.count({ where: { programId, OR: [{ defectState: { in: ['verified', 'reopened'] } }, { reopenCount: { gt: 0 } }, { verifiedAt: { not: null } }] } }),
      this.prisma.testRun.count({ where: { programId } }),
      this.prisma.auditEvent.findMany({ where: { action: 'report.exported', targetType: 'program', targetId: programId }, select: { detail: true }, take: 50, orderBy: { at: 'desc' } }),
    ]);
    const exports = exportEvents.filter((e) => (e.detail as { format?: string } | null)?.format !== 'test-cases-library.csv').length;
    return { cases, casesRun, defects: fromCases, retested, runs, exports };
  }

  async get(programId: string) {
    const [facts, saved, scope] = await Promise.all([this.facts(programId), this.prisma.coverageItem.findMany({ where: { programId } }), this.programs.scopeOf(programId)]);
    const focus = focusOf(scope);
    const { phases, items: list } = checklistFor(focus);
    const byId = new Map(saved.map((s) => [s.itemId, s]));
    const items = list.map((c) => {
      const s = byId.get(c.id);
      return {
        id: c.id, phase: c.phase, title: c.title, why: c.why, how: c.how, tools: c.tools, ref: c.ref ?? null, asvs: ASVS_OF[c.id] ?? [],
        signal: c.signal(facts),
        status: s?.status ?? 'todo',
        note: s?.note ?? null,
        updatedAt: s?.updatedAt ?? null,
      };
    });
    const counted = items.filter((i) => i.status !== 'na');
    const done = counted.filter((i) => i.status === 'done').length;
    const currentPhase = phases.find((p) => items.some((i) => i.phase === p && i.status !== 'done' && i.status !== 'na')) ?? 'Done';
    return { focus, phases, items, progress: { done, total: counted.length, percent: counted.length ? Math.round((done / counted.length) * 100) : 0 }, currentPhase };
  }

  async firstSteps(programId: string) {
    const [facts, scope] = await Promise.all([this.facts(programId), this.programs.scopeOf(programId)]);
    const focus = focusOf(scope);
    return { focus, steps: firstSteps(focus, facts) };
  }

  async set(programId: string, itemId: string, body: { status?: unknown; note?: unknown }) {
    await this.programs.get(programId);
    if (!ALL_ITEM_IDS.has(itemId)) throw new NotFoundException('No such checklist item');
    const status = body.status;
    if (status !== undefined && (typeof status !== 'string' || !(COVERAGE_STATUSES as readonly string[]).includes(status))) {
      throw new BadRequestException(`status must be one of ${COVERAGE_STATUSES.join(', ')}`);
    }
    if (body.note !== undefined && body.note !== null && typeof body.note !== 'string') throw new BadRequestException('note must be text');
    const note = body.note === undefined ? undefined : body.note ? String(body.note).slice(0, 4000) : null;
    const row = await this.prisma.coverageItem.upsert({
      where: { programId_itemId: { programId, itemId } },
      create: { programId, itemId, status: (status as string | undefined) ?? 'todo', note: note ?? null },
      update: { ...(status !== undefined && { status: status as string }), ...(note !== undefined && { note }) },
    });
    await this.audit.record({ action: 'coverage.updated', targetType: 'program', targetId: programId, detail: { itemId, status: row.status } });
    return row;
  }
}

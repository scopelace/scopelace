import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { checkTestingHeaders, type HarEntry, parseProgram, type Program, type ProgramFocus } from '@scopelace/core';
import type { Prisma } from '../generated/prisma/client';
import { AuditService } from '../audit/audit.service';
import { rethrowAsBadRequest } from '../common/zod-error';
import { PrismaService } from '../prisma/prisma.service';
import { EventsService } from '../events/events.service';

/** The newest requests the testing-rules check reads. */
const TESTING_CHECK_LIMIT = 5000;

/** Program ids the labs' scope files and one-click loads use: shoplab-live, teamboard-demo… */
const LAB_ID = /^(shoplab|teamboard|graphlab|walletlab|filehub)-/;

@Injectable()
export class ProgramsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: EventsService,
  ) {}

  private parse(body: unknown): Program {
    try {
      return parseProgram(body);
    } catch (err) {
      rethrowAsBadRequest(err, 'Scope file');
    }
  }

  async create(body: unknown) {
    const program = this.parse(body);
    if (await this.prisma.program.findUnique({ where: { id: program.id } })) {
      throw new ConflictException(`Program "${program.id}" already exists`);
    }
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.program.create({
        data: { id: program.id, name: program.name, scope: program as unknown as Prisma.InputJsonValue },
      });
      await this.audit.record(
        { action: 'program.created', targetType: 'program', targetId: program.id, detail: { rules: program.rules.length } },
        tx,
      );
      return row;
    });
  }

  async replaceScope(id: string, body: unknown) {
    const program = this.parse(body);
    if (program.id !== id) throw new ConflictException('Program id in the body does not match the URL');
    const before = await this.get(id);
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.program.update({
        where: { id },
        data: { name: program.name, scope: program as unknown as Prisma.InputJsonValue },
      });
      await this.audit.record(
        { action: 'program.scope-replaced', targetType: 'program', targetId: id, detail: { before: before.scope, after: row.scope } },
        tx,
      );
      return row;
    });
  }

  async setFocus(id: string, focus: ProgramFocus) {
    const scope = await this.scopeOf(id);
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.program.update({ where: { id }, data: { scope: { ...scope, focus } as unknown as Prisma.InputJsonValue } });
      await this.audit.record({ action: 'program.focus-changed', targetType: 'program', targetId: id, detail: { from: scope.focus ?? 'security', to: focus } }, tx);
      return updated;
    });
    this.events.emit('program.updated', id, { focus });
    return row;
  }

  /** Which automatic local-model analysis runs after an import. Local work only, so no password. */
  async setAnalysis(id: string, patch: Partial<Record<AnalysisSwitch, boolean>>) {
    const scope = await this.scopeOf(id);
    const was = { newEndpoints: true, highMatches: true, events: true, ...(scope.analysis ?? {}) };
    const analysis = { ...was, ...patch };
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.program.update({ where: { id }, data: { scope: { ...scope, analysis } as unknown as Prisma.InputJsonValue } });
      await this.audit.record({ action: 'program.analysis-changed', targetType: 'program', targetId: id, detail: { from: was, to: analysis } }, tx);
      return updated;
    });
    this.events.emit('program.updated', id, { analysis });
    return row;
  }

  /** The emergency stop: when on, nothing for this program is processed or sent. */
  async setKillSwitch(id: string, on: boolean) {
    const scope = await this.scopeOf(id);
    const next = { ...scope, killSwitch: on };
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.program.update({ where: { id }, data: { scope: next as unknown as Prisma.InputJsonValue } });
      await this.audit.record({ action: on ? 'program.kill-switch-on' : 'program.kill-switch-off', targetType: 'program', targetId: id }, tx);
      return updated;
    });
    this.events.emit('program.updated', id, { killSwitch: on });
    return row;
  }

  /** Every program; `lab` marks the demo labs (an answer key, or a lab's own scope file), which get Missions and the Scorecard. */
  async list() {
    const rows = await this.prisma.program.findMany({ orderBy: { createdAt: 'asc' } });
    return rows.map((r) => ({ ...r, lab: r.answerKey !== null || LAB_ID.test(r.id) }));
  }

  async get(id: string) {
    const row = await this.prisma.program.findUnique({ where: { id } });
    if (!row) throw new NotFoundException(`Program "${id}" not found`);
    return row;
  }

  /**
   * How the latest captured requests measure up to the program's testing
   * rules: per header, how many requests lacked it or sent another value.
   */
  async testingCheck(id: string) {
    const scope = await this.scopeOf(id);
    const rules = scope.testing;
    const wanted = [...(rules?.requiredHeaders ?? []), ...(rules?.userAgent ? [{ name: 'User-Agent', value: rules.userAgent }] : [])];
    if (wanted.length === 0) return { rules: rules ?? null, checked: 0, failing: 0, headers: [] };
    const rows = await this.prisma.exchange.findMany({
      where: { programId: id },
      orderBy: { startedAt: 'desc' },
      take: TESTING_CHECK_LIMIT,
      select: { id: true, entry: true },
    });
    const per = new Map(wanted.map((w) => [w.name.toLowerCase(), { name: w.name, expected: w.value, missing: 0, wrongValue: 0, example: null as string | null }]));
    let failing = 0;
    for (const r of rows) {
      const problems = checkTestingHeaders(rules, (r.entry as unknown as HarEntry).request.headers);
      if (problems.length) failing++;
      for (const p of problems) {
        const h = per.get(p.name.toLowerCase())!;
        if (p.got === undefined) h.missing++;
        else h.wrongValue++;
        h.example ??= r.id;
      }
    }
    return { rules, checked: rows.length, failing, headers: [...per.values()] };
  }

  async scopeOf(id: string): Promise<Program> {
    return parseProgram((await this.get(id)).scope);
  }
}

export const ANALYSIS_SWITCHES = ['newEndpoints', 'highMatches', 'events'] as const;
export type AnalysisSwitch = (typeof ANALYSIS_SWITCHES)[number];

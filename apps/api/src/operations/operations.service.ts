import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  PASSIVE_MODULES,
  authMatrix,
  cookieAudit,
  corsAudit,
  credentialsInUrl,
  headerAudit,
  programRulesAudit,
  dataExposure,
  jsEndpointMining,
  secretsInClientCode,
  surfaceDiffBetween,
  type HarEntry,
  type ModuleExchange,
  type ModuleManifest,
  type ModuleResult,
} from '@scopelace/core';
import type { Prisma } from '../generated/prisma/client';
import { AuditService } from '../audit/audit.service';
import { EventsService } from '../events/events.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';

const MAX_EXCHANGES = 20_000;
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

@Injectable()
export class OperationsService {
  /** Active modules register here (Step 10); each must go through approval and the egress proxy. */
  private readonly extraModules: ModuleManifest[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
    private readonly audit: AuditService,
    private readonly events: EventsService,
  ) {}

  registerModules(list: ModuleManifest[]): void {
    this.extraModules.push(...list);
  }

  modules(): ModuleManifest[] {
    return [...PASSIVE_MODULES, ...this.extraModules];
  }

  async list(programId: string) {
    await this.programs.get(programId);
    return this.prisma.operation.findMany({ where: { programId }, orderBy: { createdAt: 'desc' }, include: { _count: { select: { runs: true } } } });
  }

  async create(programId: string, body: Record<string, unknown>) {
    const scope = await this.programs.scopeOf(programId);
    if (scope.killSwitch) throw new ConflictException('The kill switch is on for this program');
    const name = str(body.name, 120);
    const objective = str(body.objective, 1000);
    if (name.length < 3 || objective.length < 3) throw new BadRequestException('name and objective are required');
    const op = await this.prisma.operation.create({ data: { programId, name, objective } });
    await this.audit.record({ action: 'operation.created', targetType: 'operation', targetId: op.id, detail: { programId, name } });
    return op;
  }

  async get(operationId: string) {
    const op = await this.prisma.operation.findUnique({ where: { id: operationId } });
    if (!op) throw new NotFoundException('Operation not found');
    return op;
  }

  async close(operationId: string) {
    const op = await this.get(operationId);
    if (op.status === 'closed') throw new ConflictException('Operation already closed');
    const row = await this.prisma.operation.update({ where: { id: operationId }, data: { status: 'closed', closedAt: new Date() } });
    await this.audit.record({ action: 'operation.closed', targetType: 'operation', targetId: operationId });
    return row;
  }

  runs(operationId: string) {
    return this.prisma.moduleRun.findMany({ where: { operationId }, orderBy: { createdAt: 'desc' } });
  }

  /** Checks shared by every module run: open operation, kill switch off, known module. */
  async preflight(operationId: string, moduleId: string) {
    const op = await this.get(operationId);
    if (op.status !== 'active') throw new ConflictException('This operation is closed');
    const scope = await this.programs.scopeOf(op.programId);
    if (scope.killSwitch) throw new ConflictException('The kill switch is on for this program');
    const manifest = this.modules().find((m) => m.id === moduleId);
    if (!manifest) throw new NotFoundException(`Unknown module "${moduleId}"`);
    return { op, scope, manifest };
  }

  async runPassive(operationId: string, moduleId: string, params: Record<string, unknown>) {
    const { op, manifest, scope } = await this.preflight(operationId, moduleId);
    if (manifest.kind !== 'passive') throw new BadRequestException('Active modules need an approved job (see the active module flow)');
    const rows = await this.prisma.exchange.findMany({
      where: { programId: op.programId },
      orderBy: { startedAt: 'desc' },
      take: MAX_EXCHANGES,
      select: { id: true, endpointId: true, importRunId: true, method: true, host: true, path: true, status: true, entry: true },
    });
    const xs: ModuleExchange[] = rows.map((r) => ({ ...r, entry: r.entry as unknown as HarEntry }));
    const endpoints = await this.prisma.endpoint.findMany({ where: { programId: op.programId }, select: { id: true, method: true, host: true, pathTemplate: true } });
    const label = (id: string) => {
      const e = endpoints.find((x) => x.id === id);
      return e ? `${e.method} ${e.pathTemplate}` : id;
    };
    let result: ModuleResult;
    switch (moduleId) {
      case 'header-audit': result = headerAudit(xs); break;
      case 'program-rules': result = programRulesAudit(xs, scope.testing); break;
      case 'data-exposure': result = dataExposure(xs, label); break;
      case 'cookie-audit': result = cookieAudit(xs); break;
      case 'cors-audit': result = corsAudit(xs); break;
      case 'credentials-in-url': result = credentialsInUrl(xs); break;
      case 'secrets-in-client-code': result = secretsInClientCode(xs); break;
      case 'js-endpoint-mining': result = jsEndpointMining(xs, new Set(endpoints.map((e) => e.pathTemplate))); break;
      case 'auth-matrix': result = authMatrix(xs, label); break;
      case 'surface-diff': {
        const a = str(params.importA, 64);
        const b = str(params.importB, 64);
        if (!a || !b || a === b) throw new BadRequestException('Choose two different imports');
        result = surfaceDiffBetween(xs, a, b, label);
        break;
      }
      default:
        throw new NotFoundException(`No runner for "${moduleId}"`);
    }
    const run = await this.prisma.moduleRun.create({
      data: {
        operationId, programId: op.programId, moduleId, kind: 'passive', status: 'done',
        params: params as Prisma.InputJsonValue, result: result as unknown as Prisma.InputJsonValue, finishedAt: new Date(),
      },
    });
    await this.audit.record({ action: 'module.run', targetType: 'module-run', targetId: run.id, detail: { operationId, moduleId, kind: 'passive', summary: result.summary } });
    this.events.emit('module.finished', op.programId, { operationId, moduleId, runId: run.id });
    return run;
  }

  /** Turns one observation into an unverified hypothesis a person must verify. */
  async promote(runId: string, index: unknown) {
    const run = await this.prisma.moduleRun.findUnique({ where: { id: runId } });
    if (!run?.result) throw new NotFoundException('Run not found');
    const obs = (run.result as unknown as ModuleResult).observations[Number(index)];
    if (!obs) throw new BadRequestException('No observation at that index');
    let endpointId = obs.endpointId;
    if (!endpointId && obs.evidence[0]) {
      endpointId = (await this.prisma.exchange.findUnique({ where: { id: obs.evidence[0] }, select: { endpointId: true } }))?.endpointId;
    }
    if (!endpointId) throw new BadRequestException('This observation is not tied to an endpoint');
    const h = await this.prisma.hypothesis.create({
      data: {
        programId: run.programId, endpointId, source: 'module', model: run.moduleId,
        title: obs.title, rationale: obs.detail, confidence: obs.severity === 'medium' ? 0.6 : obs.severity === 'low' ? 0.4 : 0.2,
        verifySteps: ['Reproduce the observation on the live target within scope', 'Decide whether it has real impact here'],
      },
    });
    await this.audit.record({ action: 'hypothesis.created', targetType: 'hypothesis', targetId: h.id, detail: { source: 'module', runId } });
    return h;
  }
}

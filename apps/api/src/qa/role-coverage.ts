import { BadRequestException, Body, Controller, Get, Inject, Injectable, NotFoundException, Param, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { AuditService } from '../audit/audit.service';
import { APP_CONFIG, type AppConfig } from '../config';
import { ANONYMOUS, IdentitiesService } from '../insight/identities.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';
import { teamName } from '../team/whoami';

/*
 * Coverage by role: for each endpoint and each test user (role), what a
 * tester recorded (verified, pending review, failed, not applicable), per
 * environment. A cell is a record of verification, never inferred from
 * traffic; what the traffic showed is returned beside it as "observed".
 */

export const ROLE_STATUSES = ['verified', 'pending', 'failed', 'na'] as const;
export type RoleStatus = (typeof ROLE_STATUSES)[number];

@Injectable()
export class RoleCoverageService {
  constructor(
    readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
    private readonly identities: IdentitiesService,
    readonly audit: AuditService,
  ) {}

  async get(programId: string, environmentRaw?: string) {
    await this.programs.get(programId);
    const [matrix, checks] = await Promise.all([
      this.identities.matrix(programId),
      this.prisma.roleCheck.findMany({ where: { programId }, orderBy: { updatedAt: 'desc' } }),
    ]);
    const environments = [...new Set(checks.map((c) => c.environment))].sort((a, b) => a.localeCompare(b));
    // Without a choice, the environment of the latest recorded result.
    const environment = environmentRaw !== undefined ? clip(environmentRaw, 60) : (checks[0]?.environment ?? '');
    const roles = [
      ...matrix.identities.map((i) => ({ key: i.label, label: i.label, color: i.color, identityId: i.id as string | null })),
      { key: ANONYMOUS, label: 'Guest', color: 'var(--color-dim)', identityId: null as string | null },
    ];
    const keyOf = new Map<string, string>([...matrix.identities.map((i) => [i.id, i.label] as [string, string]), [ANONYMOUS, ANONYMOUS]]);
    const byEndpoint = new Map<string, Record<string, { status: string; note: string | null; recordedBy: string | null; updatedAt: Date }>>();
    for (const c of checks) {
      if (c.environment !== environment) continue;
      const row = byEndpoint.get(c.endpointId) ?? {};
      row[c.role] = { status: c.status, note: c.note, recordedBy: c.recordedBy, updatedAt: c.updatedAt };
      byEndpoint.set(c.endpointId, row);
    }
    const rows = matrix.rows
      .map((r) => {
        const observed: Record<string, { count: number; ok: number; denied: number }> = {};
        for (const [who, cell] of Object.entries(r.cells)) {
          const k = keyOf.get(who);
          if (k) observed[k] = { count: cell.count, ok: cell.ok, denied: cell.denied };
        }
        return { endpoint: r.endpoint, cells: byEndpoint.get(r.endpoint.id) ?? {}, observed };
      })
      .sort((a, b) => a.endpoint.pathTemplate.localeCompare(b.endpoint.pathTemplate) || a.endpoint.method.localeCompare(b.endpoint.method));
    const counts: Record<RoleStatus | 'recorded', number> = { verified: 0, pending: 0, failed: 0, na: 0, recorded: 0 };
    for (const r of rows) for (const role of roles) {
      const s = r.cells[role.key]?.status as RoleStatus | undefined;
      if (s && s in counts) { counts[s] += 1; counts.recorded += 1; }
    }
    return { environment, environments, roles, rows, counts, cellsTotal: rows.length * roles.length };
  }

  async set(programId: string, body: Record<string, unknown>, who: string | null) {
    await this.programs.get(programId);
    const endpointId = typeof body.endpointId === 'string' ? body.endpointId : '';
    const ep = await this.prisma.endpoint.findFirst({ where: { id: endpointId, programId }, select: { id: true } });
    if (!ep) throw new NotFoundException('Endpoint not found');
    const role = typeof body.role === 'string' ? body.role : '';
    if (role !== ANONYMOUS && !(await this.prisma.identity.findFirst({ where: { programId, label: role }, select: { id: true } }))) throw new BadRequestException('role must be a test user of this program, or "anonymous"');
    if (body.environment !== undefined && typeof body.environment !== 'string') throw new BadRequestException('environment must be text');
    const environment = clip(body.environment, 60);
    const key = { endpointId, role, environment };
    // No status clears the cell back to "not recorded".
    if (body.status === null) {
      await this.prisma.roleCheck.deleteMany({ where: { programId, ...key } });
      await this.audit.record({ action: 'role-check.cleared', targetType: 'program', targetId: programId, detail: { endpointId, role, environment } });
      return { cleared: true };
    }
    const status = body.status as string;
    if (!(ROLE_STATUSES as readonly string[]).includes(status)) throw new BadRequestException(`status must be one of ${ROLE_STATUSES.join(', ')}, or null to clear`);
    if (body.note !== undefined && body.note !== null && typeof body.note !== 'string') throw new BadRequestException('note must be text');
    const note = body.note === undefined ? undefined : clip(body.note, 1000) || null;
    const row = await this.prisma.roleCheck.upsert({
      where: { endpointId_role_environment: key },
      create: { programId, ...key, status, note: note ?? null, recordedBy: who },
      update: { status, ...(note !== undefined && { note }), recordedBy: who },
    });
    await this.audit.record({ action: 'role-check.recorded', targetType: 'program', targetId: programId, detail: { endpointId, role, environment, status } });
    return row;
  }

  setMany(programId: string, body: Record<string, unknown>, who: string | null) {
    return this.programs.get(programId).then(() => setManyChecks(this, programId, body, who));
  }
}

export const MAX_BULK = 5000;

export interface BulkCell { endpointId: string; role: string; status: RoleStatus | null; note?: string | null }

/** Many cells at once (a whole row or column, or an Undo): all checked first, then written in one transaction. */
export async function setManyChecks(svc: { prisma: PrismaService; audit: AuditService }, programId: string, body: Record<string, unknown>, who: string | null) {
  const list = Array.isArray(body.cells) ? (body.cells as unknown[]) : null;
  if (!list || list.length === 0 || list.length > MAX_BULK) throw new BadRequestException(`cells must be a list of 1 to ${MAX_BULK}`);
  if (body.environment !== undefined && typeof body.environment !== 'string') throw new BadRequestException('environment must be text');
  const environment = clip(body.environment, 60);
  const cells: BulkCell[] = list.map((raw, i) => {
    const c = (raw ?? {}) as Record<string, unknown>;
    if (typeof c.endpointId !== 'string' || typeof c.role !== 'string') throw new BadRequestException(`cell ${i + 1}: endpointId and role are required`);
    if (c.status !== null && !(ROLE_STATUSES as readonly unknown[]).includes(c.status)) throw new BadRequestException(`cell ${i + 1}: status must be one of ${ROLE_STATUSES.join(', ')}, or null to clear`);
    if (c.note !== undefined && c.note !== null && typeof c.note !== 'string') throw new BadRequestException(`cell ${i + 1}: note must be text`);
    return { endpointId: c.endpointId, role: c.role, status: c.status as RoleStatus | null, ...(c.note !== undefined && { note: c.note === null ? null : clip(c.note, 1000) || null }) };
  });
  const ids = [...new Set(cells.map((c) => c.endpointId))];
  const found = new Set((await svc.prisma.endpoint.findMany({ where: { programId, id: { in: ids } }, select: { id: true } })).map((e) => e.id));
  const missing = ids.filter((id) => !found.has(id));
  if (missing.length) throw new NotFoundException(`${missing.length} endpoint${missing.length === 1 ? '' : 's'} not found`);
  const roles = new Set([ANONYMOUS, ...(await svc.prisma.identity.findMany({ where: { programId }, select: { label: true } })).map((i) => i.label)]);
  const bad = cells.find((c) => !roles.has(c.role));
  if (bad) throw new BadRequestException(`role "${bad.role}" is not a test user of this program, or "anonymous"`);
  let recorded = 0;
  let cleared = 0;
  await svc.prisma.$transaction(cells.map((c) => {
    const key = { endpointId: c.endpointId, role: c.role, environment };
    if (c.status === null) { cleared += 1; return svc.prisma.roleCheck.deleteMany({ where: { programId, ...key } }); }
    recorded += 1;
    return svc.prisma.roleCheck.upsert({
      where: { endpointId_role_environment: key },
      create: { programId, ...key, status: c.status, note: c.note ?? null, recordedBy: who },
      update: { status: c.status, ...(c.note !== undefined && { note: c.note }), recordedBy: who },
    });
  }));
  await svc.audit.record({ action: 'role-check.bulk', targetType: 'program', targetId: programId, detail: { environment, recorded, cleared } });
  return { recorded, cleared };
}

const clip = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

@Controller('programs/:programId/role-coverage')
export class RoleCoverageController {
  constructor(
    private readonly coverage: RoleCoverageService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get()
  get(@Param('programId') programId: string, @Query('environment') environment?: string) {
    return this.coverage.get(programId, environment);
  }

  /** Many cells at once: { environment, cells: [{ endpointId, role, status | null, note? }] }. */
  @Put('many')
  setMany(@Param('programId') programId: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    const user = (req as Request & { tlUser?: { username: string } }).tlUser;
    return this.coverage.setMany(programId, body ?? {}, teamName(this.config.dataDir, programId, user?.username) ?? user?.username ?? null);
  }

  @Put()
  set(@Param('programId') programId: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    const user = (req as Request & { tlUser?: { username: string } }).tlUser;
    return this.coverage.set(programId, body ?? {}, teamName(this.config.dataDir, programId, user?.username) ?? user?.username ?? null);
  }
}

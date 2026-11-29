import { BadRequestException, Body, Controller, Delete, Get, Injectable, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';

/*
 * The goal map: what you set out to show or check in a program, written by
 * you, and the endpoints and ideas/findings you link to each goal. It is a
 * record of your own work: nothing here is generated, suggested or chained,
 * and nothing is sent anywhere.
 */

const STATUSES = ['open', 'met', 'dropped'] as const;
type Status = (typeof STATUSES)[number];
const text = (v: unknown, min: number, max: number, what: string) => {
  if (typeof v !== 'string' || v.trim().length < min || v.trim().length > max) throw new BadRequestException(`${what}: ${min}–${max} characters`);
  return v.trim();
};

@Injectable()
export class GoalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
    private readonly audit: AuditService,
  ) {}

  async list(programId: string) {
    await this.programs.get(programId);
    const goals = await this.prisma.goal.findMany({
      where: { programId },
      orderBy: [{ createdAt: 'asc' }],
      include: {
        links: {
          orderBy: { createdAt: 'asc' },
          include: {
            endpoint: { select: { id: true, method: true, host: true, pathTemplate: true, review: { select: { status: true } } } },
            hypothesis: { select: { id: true, title: true, status: true, severity: true, endpointId: true, reportedAt: true } },
          },
        },
      },
    });
    return goals.map((g) => {
      const endpoints = g.links.filter((l) => l.endpoint).map((l) => ({ linkId: l.id, id: l.endpoint!.id, method: l.endpoint!.method, host: l.endpoint!.host, pathTemplate: l.endpoint!.pathTemplate, review: l.endpoint!.review?.status ?? 'untested' }));
      const findings = g.links.filter((l) => l.hypothesis).map((l) => ({ linkId: l.id, id: l.hypothesis!.id, title: l.hypothesis!.title, status: l.hypothesis!.status, severity: l.hypothesis!.severity, endpointId: l.hypothesis!.endpointId, reported: Boolean(l.hypothesis!.reportedAt) }));
      return {
        id: g.id, title: g.title, why: g.why, status: g.status, author: g.author, createdAt: g.createdAt, updatedAt: g.updatedAt,
        endpoints, findings,
        progress: {
          endpoints: endpoints.length,
          tested: endpoints.filter((e) => e.review === 'tested' || e.review === 'skip').length,
          findings: findings.length,
          confirmed: findings.filter((f) => f.status === 'confirmed').length,
          ruledOut: findings.filter((f) => f.status === 'refuted').length,
        },
      };
    });
  }

  async create(programId: string, body: { title?: unknown; why?: unknown }) {
    await this.programs.get(programId);
    const title = text(body?.title, 3, 200, 'Goal');
    const why = body?.why === undefined || body.why === null || body.why === '' ? null : text(body.why, 1, 1000, 'Why');
    const row = await this.prisma.goal.create({ data: { programId, title, why } });
    await this.audit.record({ action: 'goal.created', targetType: 'program', targetId: programId, detail: { goalId: row.id, title } });
    return row;
  }

  private async goal(programId: string, goalId: string) {
    const g = await this.prisma.goal.findFirst({ where: { id: goalId, programId } });
    if (!g) throw new NotFoundException('No such goal in this program');
    return g;
  }

  async update(programId: string, goalId: string, body: { title?: unknown; why?: unknown; status?: unknown }) {
    await this.goal(programId, goalId);
    if (body?.status !== undefined && !(STATUSES as readonly unknown[]).includes(body.status)) throw new BadRequestException(`status is one of ${STATUSES.join(', ')}`);
    const data = {
      ...(body?.title !== undefined && { title: text(body.title, 3, 200, 'Goal') }),
      ...(body?.why !== undefined && { why: body.why === null || body.why === '' ? null : text(body.why, 1, 1000, 'Why') }),
      ...(body?.status !== undefined && { status: body.status as Status }),
    };
    const row = await this.prisma.goal.update({ where: { id: goalId }, data });
    await this.audit.record({ action: 'goal.updated', targetType: 'program', targetId: programId, detail: { goalId, ...data } });
    return row;
  }

  async remove(programId: string, goalId: string) {
    const g = await this.goal(programId, goalId);
    await this.prisma.goal.delete({ where: { id: goalId } });
    await this.audit.record({ action: 'goal.deleted', targetType: 'program', targetId: programId, detail: { goalId, title: g.title } });
    return { deleted: goalId };
  }

  async link(programId: string, goalId: string, body: { endpointId?: unknown; hypothesisId?: unknown }) {
    await this.goal(programId, goalId);
    const endpointId = typeof body?.endpointId === 'string' ? body.endpointId : null;
    const hypothesisId = typeof body?.hypothesisId === 'string' ? body.hypothesisId : null;
    if (Boolean(endpointId) === Boolean(hypothesisId)) throw new BadRequestException('Link exactly one endpoint or one idea/finding');
    // Only this program's own endpoints and findings.
    const ok = endpointId
      ? await this.prisma.endpoint.findFirst({ where: { id: endpointId, programId }, select: { id: true } })
      : await this.prisma.hypothesis.findFirst({ where: { id: hypothesisId!, programId }, select: { id: true } });
    if (!ok) throw new NotFoundException(endpointId ? 'No such endpoint in this program' : 'No such idea or finding in this program');
    const existing = await this.prisma.goalLink.findFirst({ where: { goalId, endpointId, hypothesisId } });
    if (existing) return existing;
    const row = await this.prisma.goalLink.create({ data: { programId, goalId, endpointId, hypothesisId } });
    await this.audit.record({ action: 'goal.linked', targetType: 'program', targetId: programId, detail: { goalId, endpointId, hypothesisId } });
    return row;
  }

  async unlink(programId: string, goalId: string, linkId: string) {
    await this.goal(programId, goalId);
    const l = await this.prisma.goalLink.findFirst({ where: { id: linkId, goalId } });
    if (!l) throw new NotFoundException('No such link');
    await this.prisma.goalLink.delete({ where: { id: linkId } });
    await this.audit.record({ action: 'goal.unlinked', targetType: 'program', targetId: programId, detail: { goalId, linkId } });
    return { deleted: linkId };
  }
}

@Controller('programs/:programId/goals')
export class GoalsController {
  constructor(private readonly goals: GoalsService) {}

  @Get()
  list(@Param('programId') programId: string) {
    return this.goals.list(programId);
  }

  @Post()
  create(@Param('programId') programId: string, @Body() body: { title?: unknown; why?: unknown }) {
    return this.goals.create(programId, body);
  }

  @Patch(':goalId')
  update(@Param('programId') programId: string, @Param('goalId') goalId: string, @Body() body: { title?: unknown; why?: unknown; status?: unknown }) {
    return this.goals.update(programId, goalId, body);
  }

  @Delete(':goalId')
  remove(@Param('programId') programId: string, @Param('goalId') goalId: string) {
    return this.goals.remove(programId, goalId);
  }

  @Post(':goalId/links')
  link(@Param('programId') programId: string, @Param('goalId') goalId: string, @Body() body: { endpointId?: unknown; hypothesisId?: unknown }) {
    return this.goals.link(programId, goalId, body);
  }

  @Delete(':goalId/links/:linkId')
  unlink(@Param('programId') programId: string, @Param('goalId') goalId: string, @Param('linkId') linkId: string) {
    return this.goals.unlink(programId, goalId, linkId);
  }
}

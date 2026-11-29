import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { hostInScope, hostMatches, isThirdParty, rootDomain } from '@scopelace/core';
import { AuditService } from '../audit/audit.service';
import { EventsService } from '../events/events.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';

export const LEAD_KINDS = ['host', 'service', 'tls', 'code', 'secret', 'parameter', 'route'] as const;
export const LEAD_STATUSES = ['open', 'reviewing', 'done', 'dismissed'] as const;
const SEVERITY_ORDER = ['critical', 'high', 'medium', 'low', 'info'];

@Injectable()
export class LeadsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
    private readonly audit: AuditService,
    private readonly events: EventsService,
  ) {}

  async list(programId: string, q: { kind?: string; status?: string; tool?: string }) {
    await this.programs.get(programId);
    const where = {
      programId,
      ...(q.kind && (LEAD_KINDS as readonly string[]).includes(q.kind) && { kind: q.kind }),
      ...(q.status && (LEAD_STATUSES as readonly string[]).includes(q.status) && { status: q.status }),
      ...(q.tool && /^[a-z0-9-]{2,20}$/.test(q.tool) && { tool: q.tool }),
    };
    const rows = await this.prisma.lead.findMany({ where, orderBy: { createdAt: 'desc' }, take: 2000 });
    rows.sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity));
    const all = await this.prisma.lead.groupBy({ by: ['kind', 'status'], where: { programId }, _count: { _all: true } });
    const counts = { byKind: {} as Record<string, { open: number; total: number }>, open: 0, total: 0 };
    for (const g of all) {
      const k = (counts.byKind[g.kind] ??= { open: 0, total: 0 });
      k.total += g._count._all;
      counts.total += g._count._all;
      if (g.status === 'open' || g.status === 'reviewing') {
        k.open += g._count._all;
        counts.open += g._count._all;
      }
    }
    return { leads: rows, counts };
  }

  /**
   * Hosts that imports refused (traffic or leads), not covered by the scope now
   * and not explicitly excluded: candidates to ASK the program about. Adding
   * one is a scope change (password confirmation), never automatic.
   */
  async scopeSuggestions(programId: string) {
    const scope = await this.programs.scopeOf(programId);
    const runs = await this.prisma.importRun.findMany({ where: { programId }, select: { refused: true, startedAt: true, adapter: true } });
    const hosts = new Map<string, { host: string; refused: number; imports: number; lastSeen: Date; sources: Set<string> }>();
    for (const run of runs) {
      const byHost = ((run.refused ?? {}) as { byHost?: Record<string, number> }).byHost ?? {};
      for (const [raw, n] of Object.entries(byHost)) {
        const host = raw.toLowerCase().replace(/:\d+$/, '');
        if (!/^[a-z0-9.-]+$/.test(host) || host === '(invalid url)') continue;
        const h = hosts.get(host) ?? { host, refused: 0, imports: 0, lastSeen: run.startedAt, sources: new Set<string>() };
        h.refused += n;
        h.imports += 1;
        if (run.startedAt > h.lastSeen) h.lastSeen = run.startedAt;
        h.sources.add(run.adapter);
        hosts.set(host, h);
      }
    }
    const excluded = (host: string) => scope.rules.some((r) => r.kind === 'exclude' && !r.paths && !r.ports && hostMatches(r.host, host));
    return [...hosts.values()]
      .filter((h) => !hostInScope({ ...scope, killSwitch: false }, h.host) && !excluded(h.host))
      .sort((a, b) => b.refused - a.refused)
      .slice(0, 500)
      .map((h) => ({ host: h.host, domain: rootDomain(h.host), thirdParty: isThirdParty(h.host), refused: h.refused, imports: h.imports, lastSeen: h.lastSeen.toISOString(), sources: [...h.sources].sort() }));
  }

  async update(programId: string, id: string, body: { status?: unknown; note?: unknown }) {
    const row = await this.prisma.lead.findFirst({ where: { id, programId } });
    if (!row) throw new NotFoundException('No such lead');
    const data: { status?: string; note?: string | null } = {};
    if (body.status !== undefined) {
      if (typeof body.status !== 'string' || !(LEAD_STATUSES as readonly string[]).includes(body.status)) {
        throw new BadRequestException(`status must be one of ${LEAD_STATUSES.join(', ')}`);
      }
      data.status = body.status;
    }
    if (body.note !== undefined) {
      if (body.note !== null && typeof body.note !== 'string') throw new BadRequestException('note must be text');
      data.note = body.note ? body.note.slice(0, 4000) : null;
    }
    const updated = await this.prisma.lead.update({ where: { id }, data });
    await this.audit.record({ action: 'lead.updated', targetType: 'lead', targetId: id, detail: { programId, ...(data.status && { status: data.status }), note: data.note !== undefined } });
    this.events.emit('lead.updated', programId, { id, status: updated.status });
    return updated;
  }
}

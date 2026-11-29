import { Injectable, NotFoundException } from '@nestjs/common';
import { computeRelations, type HarEntry, hostInScope, type Relations, rootDomain } from '@scopelace/core';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';

const MAX_EXCHANGES = 20_000;

@Injectable()
export class GraphService {
  private cache = new Map<string, { stamp: string; relations: Relations }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
  ) {}

  /**
   * Every host the program knows, from traffic and from tool leads, under its
   * root domain: in scope or not, with its endpoints, open services, stack
   * and TLS issues. Recon and traffic in one picture.
   */
  async hosts(programId: string) {
    const scope = await this.programs.scopeOf(programId);
    const [eps, leads, refused] = await Promise.all([
      this.prisma.endpoint.groupBy({ by: ['host'], where: { programId }, _count: { _all: true }, _sum: { hitCount: true } }),
      this.prisma.lead.findMany({ where: { programId, status: { not: 'dismissed' } }, select: { id: true, tool: true, kind: true, ruleId: true, title: true, location: true, host: true, detail: true, severity: true, evidence: true } }),
      this.prisma.importRun.findMany({ where: { programId }, select: { refused: true } }),
    ]);
    const bare = (h: string) => h.toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
    // What was checked about each host, strongest last: a name only, it resolves (or not), a port answers, HTTP answers.
    type Alive = { http: boolean; open: boolean; resolves: boolean | null; dangling: boolean };
    const hosts = new Map<string, { host: string; endpoints: number; requests: number; ports: Set<string>; stack: Set<string>; tls: string[]; sources: Set<string>; leadIds: string[]; alive: Alive }>();
    const at = (h: string) => {
      const key = bare(h);
      if (!key) return null;
      let e = hosts.get(key);
      if (!e) {
        e = { host: key, endpoints: 0, requests: 0, ports: new Set(), stack: new Set(), tls: [], sources: new Set(), leadIds: [], alive: { http: false, open: false, resolves: null, dangling: false } };
        hosts.set(key, e);
      }
      return e;
    };
    for (const g of eps) {
      const e = at(g.host)!;
      e.endpoints += g._count._all;
      e.requests += g._sum.hitCount ?? 0;
      e.sources.add('traffic');
      // Traffic (from a proxy, a HAR or httpx) means the host answered HTTP.
      e.alive.http = true;
      const port = /:(\d+)$/.exec(g.host)?.[1];
      if (port) e.ports.add(port);
    }
    for (const l of leads) {
      const h = l.host ?? (/^[a-z0-9.-]+(:\d+)?$/i.test(l.location) ? l.location : (() => { try { return new URL(l.location).host; } catch { return null; } })());
      if (!h) continue;
      const e = at(h);
      if (!e) continue;
      e.sources.add(l.tool);
      e.leadIds.push(l.id);
      if (l.kind === 'host' && l.tool === 'dnsx') {
        const ev = Array.isArray(l.evidence) ? (l.evidence as unknown[]).map(String) : [];
        const answered = ev.some((x) => /^(A|AAAA) /.test(x));
        const status = ev.find((x) => x.startsWith('status: '))?.slice(8) ?? 'NOERROR';
        if (l.ruleId === 'dangling-cname') e.alive.dangling = true;
        e.alive.resolves = (e.alive.resolves ?? false) || (answered && status === 'NOERROR');
      }
      if (l.kind === 'service') {
        e.alive.open = true;
        const port = /:(\d+)$/.exec(l.location)?.[1];
        if (port) e.ports.add(port);
        if (l.detail && /technolog/i.test(l.title)) l.detail.split(/,\s*/).slice(0, 12).forEach((t) => e.stack.add(t));
        else if (/^WordPress|firewall| in front of /i.test(l.title)) e.stack.add(l.title.replace(/ in front of .*/, '').slice(0, 60));
      }
      if (l.kind === 'tls') e.tls.push(`${l.title.replace(/ on .*/, '')} (${l.severity})`);
    }
    // Hosts that were refused on import are listed by name too, marked out of scope.
    for (const run of refused) {
      const byHost = ((run.refused ?? {}) as { byHost?: Record<string, number> }).byHost ?? {};
      for (const h of Object.keys(byHost)) at(h)?.sources.add('refused');
    }
    const root = rootDomain;
    const list = [...hosts.values()].map((e) => ({
      host: e.host,
      domain: root(e.host),
      inScope: hostInScope(scope, e.host),
      endpoints: e.endpoints,
      requests: e.requests,
      ports: [...e.ports].sort((a, b) => Number(a) - Number(b)),
      stack: [...e.stack].slice(0, 12),
      tls: e.tls.slice(0, 8),
      sources: [...e.sources].sort(),
      leads: e.leadIds.length,
      alive: liveness(e.alive),
    }));
    return list.sort((a, b) => a.domain.localeCompare(b.domain) || Number(b.inScope) - Number(a.inScope) || b.endpoints - a.endpoints || a.host.localeCompare(b.host)).slice(0, 500);
  }

  async surface(programId: string) {
    const program = await this.programs.get(programId);
    const [endpoints, runs] = await Promise.all([
      this.prisma.endpoint.findMany({
        where: { programId },
        select: { id: true, method: true, host: true, pathTemplate: true, hitCount: true, statuses: true },
        orderBy: [{ host: 'asc' }, { pathTemplate: 'asc' }],
      }),
      this.prisma.importRun.findMany({ where: { programId }, select: { refused: true } }),
    ]);
    const refused: Record<string, number> = {};
    for (const r of runs) {
      for (const [h, n] of Object.entries((r.refused as { byHost?: Record<string, number> }).byHost ?? {})) {
        refused[h] = (refused[h] ?? 0) + n;
      }
    }
    const inScopeHosts = new Set(endpoints.map((e) => e.host));
    return {
      program: { id: program.id, name: program.name },
      endpoints,
      // Hosts seen only in refused traffic: shown greyed and locked, never stored.
      refusedHosts: Object.entries(refused)
        .filter(([h]) => !inScopeHosts.has(h))
        .map(([host, count]) => ({ host, count })),
    };
  }

  async relations(programId: string): Promise<Relations> {
    await this.programs.get(programId);
    const latest = await this.prisma.exchange.aggregate({ where: { programId }, _count: { _all: true }, _max: { createdAt: true } });
    // Test users name the token lanes: a renamed user or a new fingerprint makes a new picture.
    const idents = await this.prisma.identity.findMany({ where: { programId }, select: { label: true, fingerprints: true }, orderBy: { label: 'asc' } });
    const owners = new Map<string, string>();
    for (const i of idents) for (const fp of i.fingerprints as string[]) owners.set(fp, i.label);
    const stamp = `${latest._count._all}:${latest._max.createdAt?.toISOString() ?? ''}:${JSON.stringify(idents)}`;
    const hit = this.cache.get(programId);
    if (hit?.stamp === stamp) return hit.relations;
    const rows = await this.prisma.exchange.findMany({
      where: { programId },
      select: { endpointId: true, startedAt: true, path: true, entry: true },
      orderBy: { startedAt: 'desc' },
      take: MAX_EXCHANGES,
    });
    const relations = computeRelations(rows.map((r) => ({ ...r, entry: r.entry as unknown as HarEntry })), owners);
    this.cache.set(programId, { stamp, relations });
    return relations;
  }

  async caseFile(programId: string, endpointId: string) {
    const endpoint = await this.prisma.endpoint.findFirst({ where: { id: endpointId, programId } });
    if (!endpoint) throw new NotFoundException('Endpoint not found');
    const [recent, relations, all] = await Promise.all([
      this.prisma.exchange.findMany({
        where: { programId, endpointId },
        orderBy: { startedAt: 'desc' },
        take: 10,
        omit: { entry: true },
      }),
      this.relations(programId),
      this.prisma.endpoint.findMany({ where: { programId }, select: { id: true, method: true, host: true, pathTemplate: true } }),
    ]);
    const byId = new Map(all.map((e) => [e.id, e]));
    const related = relations.edges
      .filter((e) => e.source === endpointId || e.target === endpointId)
      .map((e) => {
        const otherId = e.source === endpointId ? e.target : e.source;
        const direction = e.kind === 'issues' ? (e.source === endpointId ? 'issues-to' : 'issued-by') : 'with';
        return { kind: e.kind, direction, evidence: e.evidence, endpoint: byId.get(otherId) };
      })
      .filter((r) => r.endpoint);
    const flows = relations.flows.filter((f) => f.steps.some((s) => s.endpointId === endpointId)).slice(0, 10);
    return { endpoint, recent, related, flows, endpoints: Object.fromEntries(byId) };
  }
}

/**
 * One word for how alive a host is, from the strongest evidence found:
 * http (answered HTTP), open (a port answered), resolves (DNS only),
 * dead (does not resolve), dangling (CNAME to a name that does not resolve)
 * or unchecked (a name from subfinder or Amass, nothing more).
 */
export function liveness(a: { http: boolean; open: boolean; resolves: boolean | null; dangling: boolean }): 'http' | 'open' | 'resolves' | 'dangling' | 'dead' | 'unchecked' {
  if (a.http) return 'http';
  if (a.open) return 'open';
  if (a.dangling) return 'dangling';
  if (a.resolves === true) return 'resolves';
  if (a.resolves === false) return 'dead';
  return 'unchecked';
}

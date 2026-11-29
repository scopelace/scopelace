import { BadRequestException, Controller, Get, Injectable, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { type HarEntry, oastPayloads, oastTag, tagOf } from '@scopelace/core';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';

const SCAN = 2_000;

/**
 * Out-of-band callbacks: tagged payloads to paste into requests, and the
 * callbacks read from interactsh, each linked back to its endpoint and
 * parameter (by tag) or to the stored request that carried it.
 */
@Injectable()
export class OastService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private paramsOf(e: { queryParams: unknown; bodyParams: unknown }): string[] {
    const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
    return ['(path)', '(header)', ...list(e.queryParams).map((p) => `query ${p}`), ...list(e.bodyParams).map((p) => `body ${p}`)];
  }

  async payloads(programId: string, endpointId: string, domain: string) {
    if (!/^(?=.{3,200}$)([a-z0-9-]+\.)+[a-z0-9-]{2,}$/i.test(domain)) throw new BadRequestException('domain: your interactsh or Collaborator domain, e.g. abc123.oast.fun');
    const e = await this.prisma.endpoint.findFirst({ where: { id: endpointId, programId } });
    if (!e) throw new NotFoundException('Endpoint not found');
    return {
      endpoint: { id: e.id, method: e.method, host: e.host, pathTemplate: e.pathTemplate },
      params: this.paramsOf(e).map((param) => {
        const tag = oastTag(programId, e.id, param);
        return { param, tag, payloads: oastPayloads(tag, domain) };
      }),
    };
  }

  /** Callbacks with what they point back to. */
  async callbacks(programId: string) {
    const [leads, eps, rows] = await Promise.all([
      this.prisma.lead.findMany({ where: { programId, kind: 'callback', status: { not: 'dismissed' } }, orderBy: { createdAt: 'desc' }, take: 300 }),
      this.prisma.endpoint.findMany({ where: { programId }, select: { id: true, method: true, host: true, pathTemplate: true, queryParams: true, bodyParams: true } }),
      this.prisma.exchange.findMany({ where: { programId }, orderBy: { startedAt: 'desc' }, take: SCAN, select: { id: true, endpointId: true, url: true, startedAt: true, entry: true } }),
    ]);
    const byTag = new Map<string, { endpoint: (typeof eps)[number]; param: string }>();
    for (const e of eps) for (const p of this.paramsOf(e)) byTag.set(oastTag(programId, e.id, p), { endpoint: e, param: p });
    const text = rows.map((r) => {
      const h = r.entry as unknown as HarEntry;
      return { r, s: `${r.url}\n${h.request.headers.map((x) => `${x.name}: ${x.value}`).join('\n')}\n${h.request.postData?.text ?? ''}`.toLowerCase() };
    });
    return leads.map((l) => {
      const fullId = l.location.toLowerCase();
      const tag = tagOf(fullId);
      const viaTag = tag ? byTag.get(tag) : undefined;
      const unique = fullId.split('.').find((x) => x.length >= 20) ?? fullId;
      const carried = text.find((t) => t.s.includes(fullId) || (unique.length >= 20 && t.s.includes(unique)));
      const endpoint = viaTag?.endpoint ?? (carried ? eps.find((e) => e.id === carried.r.endpointId) : undefined);
      return {
        id: l.id,
        title: l.title,
        severity: l.severity,
        status: l.status,
        protocol: l.ruleId.replace(/^oast-/, ''),
        fullId: l.location,
        detail: l.detail,
        evidence: l.evidence,
        at: l.createdAt,
        seen: l.seen,
        tag,
        param: viaTag?.param ?? null,
        endpoint: endpoint ? { id: endpoint.id, method: endpoint.method, host: endpoint.host, pathTemplate: endpoint.pathTemplate } : null,
        exchange: carried ? { id: carried.r.id, url: carried.r.url, at: carried.r.startedAt } : null,
      };
    });
  }

  /** An unverified finding from a callback that points back to an endpoint, with the carrying request as proof when known. */
  async finding(programId: string, leadId: string) {
    const c = (await this.callbacks(programId)).find((x) => x.id === leadId);
    if (!c) throw new NotFoundException('Callback not found');
    if (!c.endpoint) throw new BadRequestException('This callback does not point back to an endpoint yet: import the request that carried it, or use a tagged payload');
    const where = c.param ? ` (${c.param})` : '';
    const h = await this.prisma.hypothesis.create({
      data: {
        programId,
        endpointId: c.endpoint.id,
        source: 'module',
        model: 'oast-callback',
        title: `Out-of-band ${c.protocol.toUpperCase()} callback from ${c.endpoint.method} ${c.endpoint.pathTemplate}${where}`.slice(0, 200),
        rationale: `${c.title}. ${c.detail ?? ''} The callback identifier ${c.fullId} was ${c.tag ? `tagged for this endpoint${where}` : 'found in a request to this endpoint'}. This suggests the server makes outbound requests to a host you supply (SSRF, XXE, or injection reaching a network call).`.slice(0, 2000),
        confidence: c.protocol === 'dns' ? 0.4 : 0.65,
        verifySteps: [
          'Check the callback came from the target’s servers (its source address and User-Agent), not from your browser, a link-preview bot or a mail scanner.',
          'Send the request again with a fresh tag and see the callback repeat; note the time between request and callback.',
          'Find what the server does with the URL (fetches it, resolves it, parses XML) and what an attacker could reach that way, staying within the program rules (no internal scanning unless allowed).',
        ],
      },
    });
    if (c.exchange) await this.prisma.findingEvidence.create({ data: { programId, hypothesisId: h.id, exchangeId: c.exchange.id, role: 'proof', caption: `Request that carried ${c.fullId}` } });
    await this.prisma.lead.update({ where: { id: c.id }, data: { status: 'reviewing' } });
    await this.audit.record({ action: 'finding.from-oast', targetType: 'hypothesis', targetId: h.id, detail: { programId, leadId } });
    return h;
  }
}

@Controller('programs/:programId')
export class OastController {
  constructor(private readonly oast: OastService) {}

  @Get('oast/payloads')
  payloads(@Param('programId') programId: string, @Query('endpointId') endpointId = '', @Query('domain') domain = '') {
    return this.oast.payloads(programId, endpointId, domain.trim().toLowerCase());
  }

  @Get('callbacks')
  callbacks(@Param('programId') programId: string) {
    return this.oast.callbacks(programId);
  }

  @Post('callbacks/:leadId/finding')
  finding(@Param('programId') programId: string, @Param('leadId') leadId: string) {
    return this.oast.finding(programId, leadId);
  }
}

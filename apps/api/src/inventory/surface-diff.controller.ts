import { Controller, Get, Param } from '@nestjs/common';
import { surfaceKey } from '@scopelace/core';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';

/** Documented but never called, and called but never documented. */
@Controller('programs/:programId/surface-diff')
export class SurfaceDiffController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
  ) {}

  @Get()
  async diff(@Param('programId') programId: string) {
    await this.programs.get(programId);
    const [declared, observed] = await Promise.all([
      this.prisma.declaredEndpoint.findMany({ where: { programId }, orderBy: [{ key: 'asc' }] }),
      this.prisma.endpoint.findMany({ where: { programId }, select: { id: true, method: true, host: true, pathTemplate: true, hitCount: true } }),
    ]);
    const obsKey = (e: { host: string; method: string; pathTemplate: string }) => surfaceKey(e.method, e.pathTemplate);
    const seen = new Map<string, Set<string>>();
    for (const o of observed) {
      const k = obsKey(o);
      if (!seen.has(k)) seen.set(k, new Set());
      seen.get(k)!.add(o.host);
    }
    const matches = (d: { host: string; key: string }) => {
      const hosts = seen.get(d.key);
      return !!hosts && (d.host === '' || hosts.has(d.host));
    };
    const documented = new Set(declared.map((d) => d.key));
    return {
      declared: declared.length,
      matched: declared.filter(matches).length,
      documentedNotSeen: declared.filter((d) => !matches(d)),
      seenNotDocumented: declared.length ? observed.filter((o) => !documented.has(obsKey(o))) : [],
    };
  }
}

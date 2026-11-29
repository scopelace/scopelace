import { BadRequestException, Body, Controller, Get, Injectable, NotFoundException, Param, Post } from '@nestjs/common';
import { type EncodedIdSighting, findEncodedIds, type HarEntry, parsePlatformScope, smartDecode } from '@scopelace/core';
import { PrismaService } from '../prisma/prisma.service';

const SCAN = 600;
const MAX_ROWS = 200;

/**
 * Decoding is pure text work done on this machine: a pasted value is
 * unwrapped and returned, never stored or sent anywhere. The traffic scan
 * reads stored (already redacted) requests, so masked secrets are skipped.
 */
@Injectable()
export class DecodeService {
  constructor(private readonly prisma: PrismaService) {}

  decode(text: unknown) {
    if (typeof text !== 'string' || text.length === 0) throw new BadRequestException('text is required');
    if (text.length > 20_000) throw new BadRequestException('text is limited to 20,000 characters');
    return smartDecode(text);
  }

  /** Encoded IDs seen in recent traffic, one row per endpoint, place and value. */
  async encodedIds(programId: string) {
    if (!(await this.prisma.program.findUnique({ where: { id: programId }, select: { id: true } }))) throw new NotFoundException('Program not found');
    const rows = await this.prisma.exchange.findMany({
      where: { programId },
      orderBy: { startedAt: 'desc' },
      take: SCAN,
      select: { id: true, endpointId: true, method: true, url: true, entry: true, endpoint: { select: { pathTemplate: true, host: true } } },
    });
    const seen = new Map<string, EncodedIdSighting & { exchangeId: string; endpointId: string; method: string; endpoint: string; side: 'request' | 'response'; count: number }>();
    for (const r of rows) {
      const e = r.entry as unknown as HarEntry;
      const sides: ['request' | 'response', EncodedIdSighting[]][] = [
        ['request', findEncodedIds(r.url, e.request.postData?.text)],
        ['response', findEncodedIds('', e.response.content.text)],
      ];
      for (const [side, found] of sides) {
        for (const f of found) {
          const key = `${r.endpointId}|${side}|${f.where}|${f.raw}`;
          const hit = seen.get(key);
          if (hit) hit.count += 1;
          else seen.set(key, { ...f, exchangeId: r.id, endpointId: r.endpointId, method: r.method, endpoint: `${r.endpoint.host}${r.endpoint.pathTemplate}`, side, count: 1 });
        }
      }
    }
    return [...seen.values()].slice(0, MAX_ROWS);
  }
}

@Controller()
export class DecodeController {
  constructor(private readonly svc: DecodeService) {}

  @Post('decode')
  decode(@Body() body: { text?: unknown }) {
    return this.svc.decode(body?.text);
  }

  /** Scope from a platform export (HackerOne CSV or API JSON, bounty-targets-data). Read only; nothing is saved. */
  @Post('scope-import')
  scopeImport(@Body() body: { text?: unknown }) {
    if (typeof body?.text !== 'string' || body.text.trim().length < 10) throw new BadRequestException('Paste the platform export as text');
    try {
      return parsePlatformScope(body.text);
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : String(err));
    }
  }

  @Get('programs/:programId/encoded-ids')
  encodedIds(@Param('programId') programId: string) {
    return this.svc.encodedIds(programId);
  }
}

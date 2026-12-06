import { BadRequestException, Controller, DefaultValuePipe, Get, NotFoundException, Param, ParseIntPipe, Query } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';
import { exchangeEvidence, timeAndSourceWhere, trafficSources } from './evidence';
import { searchTraffic } from './search';

@Controller('programs/:programId')
export class InventoryController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
  ) {}

  @Get('endpoints')
  async endpoints(
    @Param('programId') programId: string,
    @Query('host') host?: string,
    @Query('method') method?: string,
  ) {
    await this.programs.get(programId);
    return this.prisma.endpoint.findMany({
      where: { programId, ...(host && { host }), ...(method && { method: method.toUpperCase() }) },
      orderBy: [{ host: 'asc' }, { pathTemplate: 'asc' }, { method: 'asc' }],
    });
  }

  /** Newest first; the full redacted entry is only returned by the single-exchange route. */
  @Get('exchanges')
  async exchanges(
    @Param('programId') programId: string,
    @Query('endpointId') endpointId?: string,
    @Query('take', new DefaultValuePipe(50), ParseIntPipe) take = 50,
    @Query('cursor') cursor?: string,
    @Query('host') host?: string,
    @Query('method') method?: string,
    @Query('status') status?: string,
    @Query('q') q?: string,
    @Query('ws') ws?: string,
    @Query('source') source?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    await this.programs.get(programId);
    const statusFilter = (() => {
      if (!status) return undefined;
      const cls = /^([1-5])xx$/.exec(status);
      if (cls) return { gte: Number(cls[1]) * 100, lt: Number(cls[1]) * 100 + 100 };
      const n = Number(status);
      return Number.isInteger(n) ? n : undefined;
    })();
    const window = timeAndSourceWhere(source, from, to);
    if (window === null) throw new BadRequestException('"from" and "to" must be ISO date-times');
    const rows = await this.prisma.exchange.findMany({
      where: {
        programId,
        ...window,
        ...(endpointId && { endpointId }),
        ...(host && { host }),
        ...(method && { method: method.toUpperCase() }),
        ...(statusFilter !== undefined && { status: statusFilter }),
        ...(typeof q === 'string' && q && { path: { contains: q.slice(0, 200) } }),
        ...(ws === '1' && { wsMessages: { gt: 0 } }),
      },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      take: Math.min(Math.max(take, 1), 500),
      ...(cursor && { cursor: { id: cursor }, skip: 1 }),
      omit: { entry: true },
      include: { importRun: { select: { adapter: true, fileName: true, startedAt: true } } },
    });
    return rows.map(exchangeEvidence);
  }

  /** Where this program's requests came from, and how many have no verified capture time. */
  @Get('traffic-sources')
  async sources(@Param('programId') programId: string) {
    await this.programs.get(programId);
    return trafficSources(this.prisma, programId);
  }

  /**
   * The traffic query language over stored, redacted traffic: newest first,
   * in batches, up to SCAN_LIMIT requests scanned. Says how far it looked so
   * the page can tell "no match" from "not searched yet".
   */
  @Get('exchanges/search')
  async search(
    @Param('programId') programId: string,
    @Query('query') query = '',
    @Query('take', new DefaultValuePipe(100), ParseIntPipe) take = 100,
  ) {
    await this.programs.get(programId);
    return searchTraffic(this.prisma, programId, String(query), take);
  }

  @Get('exchanges/:exchangeId')
  async exchange(@Param('programId') programId: string, @Param('exchangeId') exchangeId: string) {
    const row = await this.prisma.exchange.findFirst({
      where: { id: exchangeId, programId },
      include: { importRun: { select: { adapter: true, fileName: true, startedAt: true } } },
    });
    if (!row) throw new NotFoundException('Exchange not found');
    return exchangeEvidence(row);
  }
}

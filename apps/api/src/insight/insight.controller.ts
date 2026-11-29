import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { APP_CONFIG, type AppConfig } from '../config';
import { teamName } from '../team/whoami';
import { IdentitiesService } from './identities.service';
import { InsightService } from './insight.service';

@Controller('programs/:programId')
export class InsightController {
  constructor(
    private readonly insight: InsightService,
    private readonly identities: IdentitiesService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get('identities')
  listIdentities(@Param('programId') programId: string) {
    return this.identities.list(programId);
  }

  @Post('identities')
  createIdentity(@Param('programId') programId: string, @Body() body: Record<string, unknown>) {
    return this.identities.create(programId, body ?? {});
  }

  @Patch('identities/:id')
  updateIdentity(@Param('programId') programId: string, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.identities.update(programId, id, body ?? {});
  }

  @Delete('identities/:id')
  removeIdentity(@Param('programId') programId: string, @Param('id') id: string) {
    return this.identities.remove(programId, id);
  }

  @Get('credentials')
  credentials(@Param('programId') programId: string) {
    return this.identities.credentials(programId);
  }

  @Get('credentials/:fingerprint/trail')
  trail(@Param('programId') programId: string, @Param('fingerprint') fingerprint: string) {
    return this.identities.trail(programId, fingerprint);
  }

  @Get('auth-matrix')
  matrix(@Param('programId') programId: string) {
    return this.identities.matrix(programId);
  }

  @Get('insight/endpoints')
  endpoints(@Param('programId') programId: string) {
    return this.insight.endpoints(programId);
  }

  @Get('test-next')
  testNext(@Param('programId') programId: string) {
    return this.insight.testNext(programId);
  }

  /** Mark many endpoints at once (a folder of the Map list): tested, skipped, back to untested. */
  @Put('endpoints/review')
  reviewMany(@Param('programId') programId: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.insight.setReviewMany(programId, body ?? {}, this.who(programId, req));
  }

  @Put('endpoints/:endpointId/review')
  review(@Param('programId') programId: string, @Param('endpointId') endpointId: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.insight.setReview(programId, endpointId, body ?? {}, this.who(programId, req));
  }

  @Get('changes')
  changes(@Param('programId') programId: string, @Query('since') since?: string) {
    return this.insight.changes(programId, since);
  }

  /** The team name of whoever is signed in (Settings → Team folder), or their username. */
  private who(programId: string, req: Request): string | null {
    const user = (req as Request & { tlUser?: { username: string } }).tlUser;
    return teamName(this.config.dataDir, programId, user?.username);
  }

  @Post('endpoints/:endpointId/claim')
  claim(@Param('programId') programId: string, @Param('endpointId') endpointId: string, @Body() body: { on?: unknown }, @Req() req: Request) {
    const user = (req as Request & { tlUser?: { username: string } }).tlUser;
    return this.insight.claim(programId, endpointId, body?.on, teamName(this.config.dataDir, programId, user?.username));
  }

  @Get('graph/link')
  link(@Param('programId') programId: string, @Query('source') source?: string, @Query('target') target?: string, @Query('evidence') evidence?: string) {
    return this.insight.linkEvidence(programId, { source, target, evidence });
  }

  @Get('search')
  search(@Param('programId') programId: string, @Query('q') q = '') {
    return this.insight.search(programId, q);
  }
}

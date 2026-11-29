import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { ChecksService } from './checks.service';
import { RunsService } from './runs.service';

@Controller('programs/:programId')
export class ChecksController {
  constructor(
    private readonly checks: ChecksService,
    private readonly runs: RunsService,
  ) {}

  /** What the traffic says is worth a look, for research or QA. */
  @Get('checks')
  list(@Param('programId') programId: string, @Query('role') role?: string, @Query('since') since?: string) {
    return this.checks.list(programId, { role, since });
  }

  /** Hide a check: this one, its kind on one host, or its kind everywhere. */
  @Post('checks/mutes')
  mute(@Param('programId') programId: string, @Body() body: Record<string, unknown>) {
    return this.checks.mute(programId, body ?? {});
  }

  @Delete('checks/mutes/:id')
  unmute(@Param('programId') programId: string, @Param('id') id: string) {
    return this.checks.unmute(programId, id);
  }

  /** Draft test assertions from the traffic, for QA to review and export. */
  @Get('checks/assertions')
  assertions(@Param('programId') programId: string) {
    return this.checks.assertions(programId);
  }

  /** Lists of values sent through your proxy and imported back, with what stands out. */
  @Get('runs')
  runList(@Param('programId') programId: string, @Query('endpointId') endpointId?: string) {
    return this.runs.list(programId, endpointId || undefined);
  }
}

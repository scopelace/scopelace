import { Body, Controller, Delete, Get, Param, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { requireStepUp } from '../../auth/step-up';
import { ProgramsService } from '../../programs/programs.service';
import { RequestAdviceService } from '../request-advice.service';
import { CloudModelsService } from './cloud.service';

/**
 * Cloud models: providers and the monthly limit (Settings → AI) and, per
 * program, which jobs go to which provider. Every change that lets data
 * leave this computer asks for your password again.
 */
@Controller()
export class CloudModelsController {
  constructor(
    private readonly cloud: CloudModelsService,
    private readonly advice: RequestAdviceService,
    private readonly programs: ProgramsService,
  ) {}

  @Get('ai/cloud')
  overview() {
    return this.cloud.overview();
  }

  @Post('ai/cloud/providers')
  save(@Body() body: Record<string, unknown>, @Req() req: Request) {
    const user = requireStepUp(req, 'add or change a cloud model provider');
    return this.cloud.saveProvider(body ?? {}, user.username);
  }

  @Delete('ai/cloud/providers/:id')
  remove(@Param('id') id: string, @Req() req: Request) {
    const user = requireStepUp(req, 'remove a cloud model provider');
    return this.cloud.removeProvider(id, user.username);
  }

  /** A fixed one-line request with no program data: do the key, model and address work? */
  @Post('ai/cloud/providers/:id/test')
  test(@Param('id') id: string) {
    return this.cloud.test(id);
  }

  @Put('ai/cloud/limit')
  limit(@Body() body: Record<string, unknown>, @Req() req: Request) {
    const user = requireStepUp(req, 'change the monthly cloud model limit');
    return this.cloud.setLimit(body ?? {}, user.username);
  }

  /** What this program sends where; with ?preview=1, exactly what would be sent for its newest request. */
  @Get('programs/:programId/cloud')
  async program(@Param('programId') programId: string, @Query('preview') preview?: string) {
    await this.programs.get(programId);
    return { current: this.cloud.forProgram(programId), ...(preview === '1' && { preview: await this.advice.preview(programId) }) };
  }

  @Put('programs/:programId/cloud')
  async setProgram(@Param('programId') programId: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    await this.programs.get(programId);
    const user = body?.['enabled'] === false ? { username: (req as Request & { tlUser?: { username: string } }).tlUser?.username ?? 'local' } : requireStepUp(req, 'send this program’s masked data to a cloud model');
    return { current: this.cloud.setProgram(programId, body ?? {}, user.username) };
  }
}

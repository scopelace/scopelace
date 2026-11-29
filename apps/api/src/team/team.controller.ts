import { Body, Controller, Delete, Get, Param, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { requireStepUp } from '../auth/step-up';
import { TeamFolderService } from './team.service';

@Controller('programs/:programId/team-folder')
export class TeamController {
  constructor(private readonly team: TeamFolderService) {}

  @Get()
  state(@Param('programId') programId: string) {
    return this.team.state(programId);
  }

  /** Your work leaves this computer (encrypted) through the folder: the password is asked first. */
  @Put()
  configure(@Param('programId') programId: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    requireStepUp(req, 'share this program through a team folder');
    return this.team.configure(programId, body ?? {});
  }

  @Post('sync')
  sync(@Param('programId') programId: string) {
    return this.team.sync(programId);
  }

  @Delete()
  stop(@Param('programId') programId: string) {
    return this.team.stop(programId);
  }
}

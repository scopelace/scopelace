import { Body, Controller, Get, Param, Patch, Query } from '@nestjs/common';
import { LeadsService } from './leads.service';

@Controller('programs/:programId')
export class LeadsController {
  constructor(private readonly leads: LeadsService) {}

  @Get('scope-suggestions')
  suggestions(@Param('programId') programId: string) {
    return this.leads.scopeSuggestions(programId);
  }

  @Get('leads')
  list(@Param('programId') programId: string, @Query('kind') kind?: string, @Query('status') status?: string, @Query('tool') tool?: string) {
    return this.leads.list(programId, { kind, status, tool });
  }

  @Patch('leads/:id')
  update(@Param('programId') programId: string, @Param('id') id: string, @Body() body: { status?: unknown; note?: unknown }) {
    return this.leads.update(programId, id, body ?? {});
  }
}

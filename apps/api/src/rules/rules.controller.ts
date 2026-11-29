import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { RulesService } from './rules.service';

@Controller('programs/:programId')
export class RulesController {
  constructor(private readonly rules: RulesService) {}

  @Get('rules')
  list(@Param('programId') programId: string) {
    return this.rules.list(programId);
  }

  @Get('rules/packs')
  packs(@Param('programId') programId: string) {
    return this.rules.packs(programId);
  }

  @Post('rules/packs/:packId')
  installPack(@Param('programId') programId: string, @Param('packId') packId: string) {
    return this.rules.installPack(programId, packId);
  }

  @Patch('rules/packs/:packId')
  setPack(@Param('programId') programId: string, @Param('packId') packId: string, @Body() body: { enabled?: unknown }) {
    return this.rules.setPackEnabled(programId, packId, body?.enabled);
  }

  @Delete('rules/packs/:packId')
  removePack(@Param('programId') programId: string, @Param('packId') packId: string) {
    return this.rules.removePack(programId, packId);
  }

  /** Your own rules as a shareable pack file. */
  @Get('rules/export')
  exportPack(@Param('programId') programId: string) {
    return this.rules.exportPack(programId);
  }

  /** A shared pack file: checked, added switched off. */
  @Post('rules/import')
  importPack(@Param('programId') programId: string, @Body() body: unknown) {
    return this.rules.importPack(programId, body);
  }

  @Get('rules/starters')
  starters() {
    return this.rules.starters();
  }

  @Post('rules')
  create(@Param('programId') programId: string, @Body() body: Record<string, unknown>) {
    return this.rules.create(programId, body ?? {});
  }

  @Post('rules/test')
  test(@Param('programId') programId: string, @Body() body: Record<string, unknown>) {
    return this.rules.test(programId, body ?? {});
  }

  @Post('rules/draft')
  draft(@Param('programId') programId: string, @Body() body: { prompt?: unknown; hypothesisId?: unknown }) {
    return this.rules.draft(programId, body ?? {});
  }

  @Post('rules/suggest')
  suggest(@Param('programId') programId: string) {
    return this.rules.suggest(programId);
  }

  @Post('rules/run')
  runAll(@Param('programId') programId: string) {
    return this.rules.run(programId);
  }

  @Patch('rules/:id')
  update(@Param('programId') programId: string, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.rules.update(programId, id, body ?? {});
  }

  @Delete('rules/:id')
  remove(@Param('programId') programId: string, @Param('id') id: string) {
    return this.rules.remove(programId, id);
  }

  @Post('rules/:id/run')
  run(@Param('programId') programId: string, @Param('id') id: string) {
    return this.rules.run(programId, id);
  }

  @Get('rule-matches')
  matches(@Param('programId') programId: string, @Query('ruleId') ruleId?: string, @Query('status') status?: string) {
    return this.rules.matches(programId, { ruleId, status });
  }

  @Patch('rule-matches/:id')
  setMatch(@Param('programId') programId: string, @Param('id') id: string, @Body() body: { status?: unknown }) {
    return this.rules.setMatch(programId, id, body?.status);
  }
}

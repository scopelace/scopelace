import { BadRequestException, Body, Controller, Get, Param, Post, Put, Req } from '@nestjs/common';
import { ProgramFocus } from '@scopelace/core';
import type { Request } from 'express';
import { requireStepUp } from '../auth/step-up';
import { ANALYSIS_SWITCHES, type AnalysisSwitch, ProgramsService } from './programs.service';

@Controller('programs')
export class ProgramsController {
  constructor(private readonly programs: ProgramsService) {}

  @Post()
  create(@Body() body: unknown) {
    return this.programs.create(body);
  }

  @Get()
  list() {
    return this.programs.list();
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.programs.get(id);
  }

  @Get(':id/testing-check')
  testingCheck(@Param('id') id: string) {
    return this.programs.testingCheck(id);
  }

  @Post(':id/kill-switch')
  killSwitch(@Param('id') id: string, @Body() body: { on?: unknown }, @Req() req: Request) {
    if (typeof body?.on !== 'boolean') throw new BadRequestException('Send {"on": true} or {"on": false}');
    // Stopping is always allowed at once; resuming needs the password again.
    if (!body.on) requireStepUp(req, 'turn the kill switch off');
    return this.programs.setKillSwitch(id, body.on);
  }

  /** Who works on the program (security, qa, both): it shapes suggestions, not what is allowed, so no password. */
  @Put(':id/focus')
  setFocus(@Param('id') id: string, @Body() body: { focus?: unknown }) {
    const focus = ProgramFocus.safeParse(body?.focus);
    if (!focus.success) throw new BadRequestException('Send {"focus": "security"}, "qa" or "both"');
    return this.programs.setFocus(id, focus.data);
  }

  /** Automatic analysis by the local models after an import: {"newEndpoints": true, "highMatches": false, "events": true}. */
  @Put(':id/analysis')
  setAnalysis(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const patch: Partial<Record<AnalysisSwitch, boolean>> = {};
    for (const [k, v] of Object.entries(body ?? {})) {
      if (!(ANALYSIS_SWITCHES as readonly string[]).includes(k) || typeof v !== 'boolean') throw new BadRequestException(`Send booleans for ${ANALYSIS_SWITCHES.join(', ')}`);
      patch[k as AnalysisSwitch] = v;
    }
    if (!Object.keys(patch).length) throw new BadRequestException(`Send booleans for ${ANALYSIS_SWITCHES.join(', ')}`);
    return this.programs.setAnalysis(id, patch);
  }

  @Put(':id/scope')
  replaceScope(@Param('id') id: string, @Body() body: unknown, @Req() req: Request) {
    requireStepUp(req, 'change the scope');
    return this.programs.replaceScope(id, body);
  }
}

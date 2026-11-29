import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { CoverageService } from './coverage.service';

@Controller('programs/:programId/coverage')
export class CoverageController {
  constructor(private readonly coverage: CoverageService) {}

  @Get()
  get(@Param('programId') programId: string) {
    return this.coverage.get(programId);
  }

  /** The first hour for who is testing, each step ticked from the data. */
  @Get('first-steps')
  firstSteps(@Param('programId') programId: string) {
    return this.coverage.firstSteps(programId);
  }

  @Put(':itemId')
  set(@Param('programId') programId: string, @Param('itemId') itemId: string, @Body() body: { status?: unknown; note?: unknown }) {
    return this.coverage.set(programId, itemId, body ?? {});
  }
}

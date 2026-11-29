import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { OperationsService } from './operations.service';

@Controller()
export class OperationsController {
  constructor(private readonly ops: OperationsService) {}

  @Get('modules')
  modules() {
    return this.ops.modules();
  }

  @Get('programs/:programId/operations')
  list(@Param('programId') programId: string) {
    return this.ops.list(programId);
  }

  @Post('programs/:programId/operations')
  create(@Param('programId') programId: string, @Body() body: Record<string, unknown>) {
    return this.ops.create(programId, body ?? {});
  }

  @Get('operations/:operationId')
  get(@Param('operationId') id: string) {
    return this.ops.get(id);
  }

  @Post('operations/:operationId/close')
  close(@Param('operationId') id: string) {
    return this.ops.close(id);
  }

  @Get('operations/:operationId/runs')
  runs(@Param('operationId') id: string) {
    return this.ops.runs(id);
  }

  @Post('operations/:operationId/modules/:moduleId/run')
  run(@Param('operationId') id: string, @Param('moduleId') moduleId: string, @Body() body: { params?: Record<string, unknown> }) {
    return this.ops.runPassive(id, moduleId, body?.params ?? {});
  }

  @Post('module-runs/:runId/promote')
  promote(@Param('runId') runId: string, @Body() body: { index?: unknown }) {
    return this.ops.promote(runId, body?.index);
  }
}

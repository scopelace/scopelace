import { Controller, Get, Param } from '@nestjs/common';
import { GraphService } from './graph.service';

@Controller('programs/:programId')
export class GraphController {
  constructor(private readonly graph: GraphService) {}

  @Get('graph/hosts')
  hosts(@Param('programId') programId: string) {
    return this.graph.hosts(programId);
  }

  @Get('graph/surface')
  surface(@Param('programId') programId: string) {
    return this.graph.surface(programId);
  }

  @Get('graph/relations')
  relations(@Param('programId') programId: string) {
    return this.graph.relations(programId);
  }

  @Get('endpoints/:endpointId/case')
  caseFile(@Param('programId') programId: string, @Param('endpointId') endpointId: string) {
    return this.graph.caseFile(programId, endpointId);
  }
}

import { Body, Controller, Delete, Get, Param, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { requireStepUp } from '../auth/step-up';
import { CaidoService } from './caido.service';

@Controller()
export class CaidoController {
  constructor(private readonly caido: CaidoService) {}

  @Get('caido/status')
  status() {
    return this.caido.status();
  }

  /** The token is stored in the data directory (mode 0600) and never returned. */
  @Put('caido/token')
  setToken(@Body() body: { token?: unknown }, @Req() req: Request) {
    requireStepUp(req, 'change the Caido token');
    return this.caido.setToken(body?.token);
  }

  @Delete('caido/token')
  clearToken(@Req() req: Request) {
    requireStepUp(req, 'remove the Caido token');
    return this.caido.clearToken();
  }

  @Get('programs/:programId/caido')
  state(@Param('programId') programId: string) {
    return this.caido.syncState(programId);
  }

  @Post('programs/:programId/caido/sync')
  sync(@Param('programId') programId: string) {
    return this.caido.sync(programId);
  }

  /** Reads Caido's history again from the start: requests to hosts added to the scope since are kept now (repeats are skipped). */
  @Post('programs/:programId/caido/skip-history')
  skip(@Param('programId') programId: string) {
    return this.caido.skipHistory(programId);
  }

  @Post('programs/:programId/caido/rewind')
  rewind(@Param('programId') programId: string) {
    return this.caido.rewind(programId);
  }

  @Post('programs/:programId/caido/watch')
  watch(@Param('programId') programId: string, @Body() body: { on?: unknown }) {
    return this.caido.setWatch(programId, body?.on);
  }
}

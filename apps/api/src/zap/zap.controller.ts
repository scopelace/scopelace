import { Body, Controller, Delete, Get, Param, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { requireStepUp } from '../auth/step-up';
import { ZapService } from './zap.service';

@Controller()
export class ZapController {
  constructor(private readonly zap: ZapService) {}

  @Get('zap/status')
  status() {
    return this.zap.status();
  }

  /** The API key is stored in the data directory (mode 0600) and never returned. */
  @Put('zap/key')
  setKey(@Body() body: { key?: unknown }, @Req() req: Request) {
    requireStepUp(req, 'change the ZAP API key');
    return this.zap.setKey(body?.key);
  }

  @Delete('zap/key')
  clearKey(@Req() req: Request) {
    requireStepUp(req, 'remove the ZAP API key');
    return this.zap.clearKey();
  }

  @Get('programs/:programId/zap')
  state(@Param('programId') programId: string) {
    return this.zap.syncState(programId);
  }

  @Post('programs/:programId/zap/sync')
  sync(@Param('programId') programId: string) {
    return this.zap.sync(programId);
  }

  @Post('programs/:programId/zap/watch')
  watch(@Param('programId') programId: string, @Body() body: { on?: unknown }) {
    return this.zap.setWatch(programId, body?.on);
  }
}

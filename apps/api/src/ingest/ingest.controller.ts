import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { requireStepUp } from '../auth/step-up';
import { OutboxStore } from '../open-in/open-in';
import { IngestService } from './ingest.service';

@Controller()
export class IngestController {
  constructor(
    private readonly ingest: IngestService,
    private readonly outbox: OutboxStore,
  ) {}

  @Get('programs/:programId/ingest-keys')
  list(@Param('programId') programId: string) {
    return this.ingest.list(programId);
  }

  @Post('programs/:programId/ingest-keys')
  create(@Param('programId') programId: string, @Body() body: { label?: unknown; kind?: unknown }, @Req() req: Request) {
    requireStepUp(req, body?.kind === 'automation' ? 'create a command-line key' : 'create a browser extension key');
    return this.ingest.create(programId, body?.label, body?.kind ?? 'ingest');
  }

  @Delete('programs/:programId/ingest-keys/:id')
  revoke(@Param('programId') programId: string, @Param('id') id: string) {
    return this.ingest.revoke(programId, id);
  }

  /** The Burp extension polls this with its key: requests you chose to open in Repeater. Each is handed over once. */
  @Get('ingest/outbox')
  async takeOutbox(@Headers('authorization') authorization: string | undefined) {
    const row = await this.ingest.keyRow(authorization);
    return { items: this.outbox.take(row.programId).map((i) => ({ id: i.id, name: i.name, host: i.host, port: i.port, secure: i.secure, raw: Buffer.from(i.raw, 'utf8').toString('base64') })) };
  }

  /** Used by the browser extension to load the program's scope with its key. */
  @Get('ingest/scope')
  scope(@Headers('authorization') authorization: string | undefined) {
    return this.ingest.scope(authorization);
  }

  /**
   * Live traffic pushed by the browser extension, the Burp extension, the
   * Caido plugin or the ZAP script; the body is raw HAR (application/x-har+json). Scope and
   * redaction apply exactly as for a dropped file.
   */
  @Post('ingest/har')
  @HttpCode(200)
  har(@Headers('authorization') authorization: string | undefined, @Headers('x-scopelace-source') source: string | undefined, @Req() req: Request) {
    return this.ingest.ingest(authorization, req.body, source);
  }
}

import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { InboxService } from './inbox.service';

@Controller('programs/:programId/inbox')
export class InboxController {
  constructor(private readonly inbox: InboxService) {}

  @Get()
  state(@Param('programId') programId: string) {
    return this.inbox.state(programId);
  }

  @Post('watch')
  watch(@Param('programId') programId: string, @Body() body: { on?: unknown }) {
    return this.inbox.setWatch(programId, body?.on);
  }

  /** Scan now instead of waiting for the next poll. */
  @Post('scan')
  async scan(@Param('programId') programId: string) {
    return { results: await this.inbox.scan(programId), ...(await this.inbox.state(programId)) };
  }
}

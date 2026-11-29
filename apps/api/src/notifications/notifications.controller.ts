import { Body, Controller, Get, Param, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { requireStepUp } from '../auth/step-up';
import { NotificationsService, type SettingsInput } from './notifications.service';

@Controller()
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get('notifications')
  list(@Query('unread') unread?: string, @Query('programId') programId?: string, @Query('limit') limit?: string) {
    return this.notifications.list({
      unread: unread === '1' || unread === 'true',
      ...(programId && { programId }),
      ...(limit && Number.isInteger(Number(limit)) && { limit: Number(limit) }),
    });
  }

  @Get('notifications/unread-count')
  unread(@Query('programId') programId?: string) {
    return this.notifications.unreadCount(programId || undefined);
  }

  @Post('notifications/read-all')
  readAll(@Body() body: { programId?: unknown }) {
    return this.notifications.markAllRead(typeof body?.programId === 'string' ? body.programId : undefined);
  }

  @Post('notifications/:id/read')
  read(@Param('id') id: string) {
    return this.notifications.markRead(id);
  }

  @Get('notify/settings')
  settings() {
    return this.notifications.settings();
  }

  /** The ntfy token is written to the data directory (mode 0600) and never returned. */
  @Put('notify/settings')
  update(@Body() body: SettingsInput, @Req() req: Request) {
    // Anything that sends data off this machine, or where it goes, needs the password again.
    const b = body ?? {};
    if (b.ntfyEnabled === true || b.ntfyUrl !== undefined || b.token !== undefined || b.includeProgramName === true) {
      requireStepUp(req, 'change where notifications are sent');
    }
    return this.notifications.updateSettings(body ?? {});
  }

  @Post('notify/test')
  test(@Req() req: Request) {
    requireStepUp(req, 'send a test push');
    return this.notifications.sendTest();
  }
}

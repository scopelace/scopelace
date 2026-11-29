import { join } from 'node:path';
import { BadGatewayException, BadRequestException, Inject, Injectable, NotFoundException, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import type { Subscription } from 'rxjs';
import { AuditService } from '../audit/audit.service';
import { readSecretFile, removeSecretFile, writeSecretFile } from '../common/secret-file';
import { APP_CONFIG, type AppConfig } from '../config';
import { EventsService } from '../events/events.service';
import { PrismaService } from '../prisma/prisma.service';
import { describeEvent, describeExpiry, LEVELS, levelRank, type NotificationDraft } from './describe';
import { sendNtfy, validateNtfyUrl } from './ntfy';

const EXPIRY_CHECK_MS = 60 * 60 * 1000;

export interface SettingsInput {
  ntfyEnabled?: unknown;
  ntfyUrl?: unknown;
  minLevel?: unknown;
  includeProgramName?: unknown;
  token?: unknown;
}

/**
 * The notification inbox and its one optional outbound channel (ntfy).
 * Everything is stored locally first; a push is sent only when the user has
 * turned ntfy on, and then only the draft's `push` text (labels and counts).
 */
@Injectable()
export class NotificationsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private sub?: Subscription;
  private timer?: NodeJS.Timeout;
  private readonly tokenFile: string;
  /** Replaced in tests; production uses the global fetch. */
  fetchImpl: typeof fetch = (...args) => fetch(...args);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) config: AppConfig,
  ) {
    this.tokenFile = join(config.dataDir, 'ntfy.token');
  }

  onApplicationBootstrap(): void {
    this.sub = this.events.stream().subscribe((e) => {
      const draft = describeEvent(e);
      if (draft) void this.create(draft, e.programId).catch(() => undefined);
    });
    void this.checkExpiry().catch(() => undefined);
    this.timer = setInterval(() => void this.checkExpiry().catch(() => undefined), EXPIRY_CHECK_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    this.sub?.unsubscribe();
    if (this.timer) clearInterval(this.timer);
  }

  async create(draft: NotificationDraft, programId?: string) {
    if (draft.dedupeKey && (await this.prisma.notification.findUnique({ where: { dedupeKey: draft.dedupeKey } }))) return null;
    const row = await this.prisma.notification.create({
      data: {
        kind: draft.kind,
        level: draft.level,
        title: draft.title,
        body: draft.body ?? null,
        link: draft.link ?? null,
        push: draft.push,
        dedupeKey: draft.dedupeKey ?? null,
        ...(programId && { programId }),
      },
    });
    this.events.emit('notification.created', programId, { id: row.id, level: row.level, title: row.title, link: row.link });
    void this.deliver(row.level, draft.push, programId);
    return row;
  }

  /** Checks every program's authorization end date and warns from three days before. */
  async checkExpiry(now = new Date()): Promise<number> {
    const programs = await this.prisma.program.findMany({ select: { id: true, scope: true } });
    let created = 0;
    for (const p of programs) {
      const expiresAt = (p.scope as { authorization?: { expiresAt?: unknown } }).authorization?.expiresAt;
      if (typeof expiresAt !== 'string') continue;
      const draft = describeExpiry(p.id, expiresAt, now);
      if (draft && (await this.create(draft, p.id))) created += 1;
    }
    return created;
  }

  list(q: { unread?: boolean; programId?: string; limit?: number }) {
    return this.prisma.notification.findMany({
      where: { ...(q.unread && { readAt: null }), ...(q.programId && { OR: [{ programId: q.programId }, { programId: null }] }) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: Math.min(Math.max(q.limit ?? 50, 1), 200),
      select: { id: true, programId: true, kind: true, level: true, title: true, body: true, link: true, createdAt: true, readAt: true },
    });
  }

  async unreadCount(programId?: string) {
    const count = await this.prisma.notification.count({
      where: { readAt: null, ...(programId && { OR: [{ programId }, { programId: null }] }) },
    });
    return { count };
  }

  async markRead(id: string) {
    const row = await this.prisma.notification.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('No such notification');
    if (!row.readAt) await this.prisma.notification.update({ where: { id }, data: { readAt: new Date() } });
    return { ok: true };
  }

  async markAllRead(programId?: string) {
    const { count } = await this.prisma.notification.updateMany({
      where: { readAt: null, ...(programId && { OR: [{ programId }, { programId: null }] }) },
      data: { readAt: new Date() },
    });
    return { count };
  }

  private async settingsRow() {
    return this.prisma.notifySettings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });
  }

  private token(): string | undefined {
    return process.env['SCOPELACE_NTFY_TOKEN'] || readSecretFile(this.tokenFile);
  }

  /** Settings as the dashboard sees them. The token itself is never returned. */
  async settings() {
    const s = await this.settingsRow();
    return {
      ntfyEnabled: s.ntfyEnabled,
      ntfyUrl: s.ntfyUrl,
      minLevel: s.minLevel,
      includeProgramName: s.includeProgramName,
      hasToken: Boolean(this.token()),
      delivered: s.delivered,
      lastDeliveryAt: s.lastDeliveryAt,
      lastError: s.lastError,
    };
  }

  async updateSettings(input: SettingsInput) {
    const data: { ntfyEnabled?: boolean; ntfyUrl?: string | null; minLevel?: string; includeProgramName?: boolean } = {};
    if (input.ntfyUrl !== undefined) {
      if (input.ntfyUrl === null || input.ntfyUrl === '') data.ntfyUrl = null;
      else if (typeof input.ntfyUrl === 'string') data.ntfyUrl = validateNtfyUrl(input.ntfyUrl);
      else throw new BadRequestException('ntfyUrl must be a string');
    }
    if (input.minLevel !== undefined) {
      if (typeof input.minLevel !== 'string' || !LEVELS.includes(input.minLevel as never)) throw new BadRequestException(`minLevel must be one of ${LEVELS.join(', ')}`);
      data.minLevel = input.minLevel;
    }
    for (const key of ['ntfyEnabled', 'includeProgramName'] as const) {
      if (input[key] === undefined) continue;
      if (typeof input[key] !== 'boolean') throw new BadRequestException(`${key} must be true or false`);
      data[key] = input[key];
    }
    const current = await this.settingsRow();
    if ((data.ntfyEnabled ?? current.ntfyEnabled) && !(data.ntfyUrl !== undefined ? data.ntfyUrl : current.ntfyUrl)) {
      throw new BadRequestException('Set an ntfy URL before turning push on');
    }
    if (input.token !== undefined) {
      if (input.token === null || input.token === '') removeSecretFile(this.tokenFile);
      else if (typeof input.token === 'string' && input.token.length <= 512 && !/\s/.test(input.token)) writeSecretFile(this.tokenFile, input.token);
      else throw new BadRequestException('The token must be a single word of at most 512 characters');
    }
    await this.prisma.notifySettings.update({ where: { id: 1 }, data });
    await this.audit.record({
      action: 'notify.settings-changed',
      targetType: 'settings',
      targetId: 'notifications',
      // The URL names a private topic: record that it changed, not what it is.
      detail: { ...data, ...(data.ntfyUrl !== undefined && { ntfyUrl: data.ntfyUrl ? 'set' : 'cleared' }), ...(input.token !== undefined && { token: input.token ? 'set' : 'cleared' }) },
    });
    return this.settings();
  }

  /** Sends one test push now, whatever the level filter says. */
  async sendTest() {
    const s = await this.settingsRow();
    if (!s.ntfyUrl) throw new BadRequestException('Set an ntfy URL first');
    try {
      await sendNtfy(s.ntfyUrl, { text: 'Test notification: push delivery works.', level: 'info' }, this.token(), this.fetchImpl);
      await this.prisma.notifySettings.update({ where: { id: 1 }, data: { delivered: { increment: 1 }, lastDeliveryAt: new Date(), lastError: null } });
      await this.audit.record({ action: 'notify.test-sent', targetType: 'settings', targetId: 'notifications' });
      return { ok: true };
    } catch (err) {
      const message = (err as Error).message.slice(0, 200);
      await this.prisma.notifySettings.update({ where: { id: 1 }, data: { lastError: message } });
      throw new BadGatewayException(`Push failed: ${message}`);
    }
  }

  private async deliver(level: string, push: string, programId?: string): Promise<void> {
    const s = await this.settingsRow().catch(() => null);
    if (!s?.ntfyEnabled || !s.ntfyUrl || levelRank(level) < levelRank(s.minLevel)) return;
    let text = push;
    if (s.includeProgramName && programId) {
      const p = await this.prisma.program.findUnique({ where: { id: programId }, select: { name: true } });
      if (p) text = `[${p.name.slice(0, 60)}] ${push}`;
    }
    try {
      await sendNtfy(s.ntfyUrl, { text, level }, this.token(), this.fetchImpl);
      await this.prisma.notifySettings.update({ where: { id: 1 }, data: { delivered: { increment: 1 }, lastDeliveryAt: new Date(), lastError: null } });
    } catch (err) {
      await this.prisma.notifySettings.update({ where: { id: 1 }, data: { lastError: (err as Error).message.slice(0, 200) } }).catch(() => undefined);
    }
  }
}

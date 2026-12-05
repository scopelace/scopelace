import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
  ServiceUnavailableException,
} from '@nestjs/common';
import { type HarEntry, rawToHarEntry } from '@scopelace/core';
import { AuditService } from '../audit/audit.service';
import { APP_CONFIG, type AppConfig } from '../config';
import { EventsService } from '../events/events.service';
import { ImportsService } from '../imports/imports.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';
import { ZAP_TESTED_VERSION, ZapClient, ZapError, type ZapMessage } from './zap.client';

const PAGE = 200;
/** Messages imported together; the place reached is saved after each batch. */
const BATCH = 2_000;
const BATCH_BYTES = 96 * 1024 * 1024;
/** ZAP history types: 1 proxied, 15 sent from the Requester / Manual Request Editor. */
const MANUAL_TYPES = new Set(['15']);

/** A ZAP message as a HAR entry; the request line carries the absolute URL. */
export function zapToHar(m: ZapMessage): HarEntry | null {
  const line = m.requestHeader.split(/\r?\n/, 1)[0] ?? '';
  const target = line.split(' ')[1] ?? '';
  let u: URL;
  try {
    u = new URL(target);
  } catch {
    return null;
  }
  const isTls = u.protocol === 'https:';
  const ms = Number(m.timestamp);
  return rawToHarEntry({
    request: Buffer.from(`${m.requestHeader.replace(/\r?\n?$/, '')}\r\n\r\n${m.requestBody ?? ''}`, 'utf8'),
    response: m.responseHeader ? Buffer.from(`${m.responseHeader.replace(/\r?\n?$/, '')}\r\n\r\n${m.responseBody ?? ''}`, 'utf8') : null,
    isTls,
    host: u.hostname,
    port: Number(u.port) || (isTls ? 443 : 80),
    // No time on the message: the epoch means "unknown", never the sync moment.
    startedAt: Number.isFinite(ms) && ms > 0 ? new Date(ms) : new Date(0),
    durationMs: Number(m.rtt) || 0,
  });
}

@Injectable()
export class ZapService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('ZAP');
  private timer: NodeJS.Timeout | undefined;
  private readonly syncing = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
    private readonly imports: ImportsService,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly client: ZapClient,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.watchTick(), this.config.zapWatchMs);
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private wrap(err: unknown): never {
    if (err instanceof ZapError) {
      if (err.code === 'UNREACHABLE') throw new ServiceUnavailableException(err.message);
      throw new BadRequestException({ statusCode: 400, error: 'ZAP', code: err.code, message: err.message });
    }
    throw err;
  }

  async status() {
    const out: Record<string, unknown> = { endpoint: this.client.endpoint, testedVersion: ZAP_TESTED_VERSION, keySet: this.client.hasKey() };
    try {
      const v = await this.client.view<{ version: string }>('version');
      out.reachable = true;
      out.authorized = true;
      out.version = v.version;
      out.versionMatches = v.version === ZAP_TESTED_VERSION;
      const n = await this.client.view<{ numberOfMessages: string }>('numberOfMessages');
      out.messages = Number(n.numberOfMessages) || 0;
    } catch (err) {
      out.reachable = !(err instanceof ZapError && err.code === 'UNREACHABLE');
      out.authorized = false;
      out.error = err instanceof Error ? err.message : String(err);
    }
    return out;
  }

  async setKey(key: unknown) {
    if (typeof key !== 'string' || key.trim().length < 8 || key.length > 512) throw new BadRequestException('Send {"key": "<ZAP API key>"}');
    this.client.setKey(key.trim());
    await this.audit.record({ action: 'zap.key-set' });
    return { keySet: true };
  }

  async clearKey() {
    this.client.clearKey();
    await this.audit.record({ action: 'zap.key-cleared' });
    return { keySet: false };
  }

  syncState(programId: string) {
    return this.prisma.zapSync.findUnique({ where: { programId } });
  }

  async setWatch(programId: string, on: unknown) {
    if (typeof on !== 'boolean') throw new BadRequestException('Send {"on": true|false}');
    await this.programs.get(programId);
    const row = await this.prisma.zapSync.upsert({ where: { programId }, create: { programId, watch: on }, update: { watch: on } });
    await this.audit.record({ action: on ? 'zap.watch-on' : 'zap.watch-off', targetType: 'program', targetId: programId });
    return row;
  }

  /**
   * Reads ZAP's history after the last id seen and imports it through the
   * normal pipeline (scope, redaction, de-duplication). Messages sent from
   * ZAP's Requester are recorded as "zap-manual", so they show up in Back
   * from Proxy as resends.
   */
  async sync(programId: string, maxMessages = 500_000) {
    const scope = await this.programs.scopeOf(programId);
    if (scope.killSwitch) throw new ConflictException('The kill switch is on for this program');
    if (this.syncing.has(programId)) throw new ConflictException('A sync is already running');
    this.syncing.add(programId);
    try {
      const state = await this.prisma.zapSync.findUnique({ where: { programId } });
      const lastId = state?.lastId ?? 0;
      let total: number;
      try {
        total = Number((await this.client.view<{ numberOfMessages: string }>('numberOfMessages')).numberOfMessages) || 0;
      } catch (err) {
        await this.prisma.zapSync.upsert({ where: { programId }, create: { programId, lastError: String((err as Error).message) }, update: { lastError: String((err as Error).message) } });
        this.wrap(err);
      }
      // History ids grow with position; start a little before the last place read and skip ids already seen.
      let proxied: HarEntry[] = [];
      let manual: HarEntry[] = [];
      let maxId = lastId;
      let savedId = lastId;
      let start = Math.max(1, Math.min(lastId, total) - 20);
      let count = PAGE;
      let bytes = 0;
      const done = { fetched: 0, kept: 0, refused: 0, tooLarge: 0 };
      let row = state;
      /** Imports what was read and remembers the place, so a later failure never repeats it. */
      const save = async () => {
        const source = (adapter: string, entries: HarEntry[]) => ({ adapter, fileName: `zap ${this.client.endpoint}`, fileSha256: createHash('sha256').update(`${adapter}:${savedId}-${maxId}:${entries.length}`).digest('hex'), fileBytes: 0 });
        const a = proxied.length ? await this.imports.importEntries(programId, proxied, source('zap', proxied), false, scope) : null;
        const b = manual.length ? await this.imports.importEntries(programId, manual, source('zap-manual', manual), false, scope) : null;
        const kept = (a?.kept ?? 0) + (b?.kept ?? 0);
        done.fetched += proxied.length + manual.length;
        done.kept += kept;
        done.refused += (a?.refused.total ?? 0) + (b?.refused.total ?? 0);
        const lastError = done.tooLarge ? `${done.tooLarge} message${done.tooLarge === 1 ? ' was' : 's were'} too large or damaged to read, and left out` : null;
        row = await this.prisma.zapSync.upsert({
          where: { programId },
          create: { programId, lastId: maxId, lastSyncAt: new Date(), imported: kept, lastError },
          update: { lastId: maxId, lastSyncAt: new Date(), imported: { increment: kept }, lastError },
        });
        this.events.emit('zap.synced', programId, { fetched: proxied.length + manual.length, kept });
        savedId = maxId;
        proxied = [];
        manual = [];
        bytes = 0;
      };
      while (start <= total && done.fetched + proxied.length + manual.length < maxMessages) {
        let page: { messages: ZapMessage[] };
        try {
          page = await this.client.view<{ messages: ZapMessage[] }>('messages', { start, count });
        } catch (err) {
          if (err instanceof ZapError && err.code === 'TOO_LARGE') {
            // Ask for fewer until the large one is alone, then step over it.
            if (count > 1) count = Math.ceil(count / 2);
            else {
              done.tooLarge++;
              start++;
              count = PAGE;
            }
            continue;
          }
          await this.prisma.zapSync.upsert({ where: { programId }, create: { programId, lastError: String((err as Error).message) }, update: { lastError: String((err as Error).message) } });
          this.wrap(err);
        }
        if (!page.messages?.length) break;
        for (const m of page.messages) {
          const id = Number(m.id);
          if (!Number.isFinite(id) || id <= lastId) continue;
          maxId = Math.max(maxId, id);
          let e: HarEntry | null = null;
          try {
            e = zapToHar(m);
          } catch (err) {
            done.tooLarge++;
            this.log.warn(`ZAP message ${id} could not be read: ${(err as Error).message}`);
          }
          if (!e) continue;
          bytes += (m.requestBody?.length ?? 0) + (m.responseBody?.length ?? 0);
          (MANUAL_TYPES.has(String(m.type)) ? manual : proxied).push(e);
        }
        start += page.messages.length;
        count = PAGE;
        if (proxied.length + manual.length >= BATCH || bytes >= BATCH_BYTES) await save();
      }
      await save();
      return { fetched: done.fetched, kept: done.kept, refused: done.refused, tooLarge: done.tooLarge, caughtUp: start > total, state: row };
    } finally {
      this.syncing.delete(programId);
    }
  }

  private async watchTick(): Promise<void> {
    const watched = await this.prisma.zapSync.findMany({ where: { watch: true }, select: { programId: true } }).catch(() => []);
    for (const { programId } of watched) {
      try {
        await this.sync(programId);
      } catch (err) {
        this.log.warn(`ZAP sync for ${programId} failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
}

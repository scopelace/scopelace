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
import { rawToHarEntry, type HarEntry } from '@scopelace/core';
import { AuditService } from '../audit/audit.service';
import { APP_CONFIG, type AppConfig } from '../config';
import { EventsService } from '../events/events.service';
import { ImportsService } from '../imports/imports.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';
import { CAIDO_TESTED_VERSION, CaidoClient, CaidoError } from './caido.client';

const PAGE = 100;

const REQUESTS_QUERY = `query ScopeLaceRequests($first: Int!, $after: String) {
  requests(first: $first, after: $after) {
    pageInfo { hasNextPage endCursor }
    edges { node { id host port isTls method createdAt raw response { statusCode roundtripTime raw } } }
  }
}`;

interface CaidoNode {
  id: string;
  host: string;
  port: number;
  isTls: boolean;
  createdAt: string | number;
  raw: string;
  response: { statusCode: number; roundtripTime: number; raw: string } | null;
}

const toDate = (v: string | number) => new Date(typeof v === 'number' ? v : /^\d+$/.test(v) ? Number(v) : Date.parse(v));

@Injectable()
export class CaidoService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('Caido');
  private timer: NodeJS.Timeout | undefined;
  private readonly syncing = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
    private readonly imports: ImportsService,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly client: CaidoClient,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.watchTick(), this.config.caidoWatchMs);
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private wrap(err: unknown): never {
    if (err instanceof CaidoError) {
      if (err.code === 'UNREACHABLE') throw new ServiceUnavailableException(err.message);
      throw new BadRequestException({ statusCode: 400, error: 'Caido', code: err.code, message: err.message });
    }
    throw err;
  }

  async status() {
    const out: Record<string, unknown> = { endpoint: this.client.endpoint, testedVersion: CAIDO_TESTED_VERSION, tokenSet: this.client.hasToken() };
    try {
      out.capability = await this.client.capability();
      out.reachable = true;
    } catch (err) {
      out.reachable = false;
      out.error = err instanceof Error ? err.message : String(err);
      return out;
    }
    if (this.client.hasToken()) {
      try {
        const r = await this.client.query<{ runtime: { version: string } }>('query { runtime { version } }');
        out.version = r.runtime.version;
        out.authorized = true;
        out.versionMatches = r.runtime.version === CAIDO_TESTED_VERSION;
      } catch (err) {
        out.authorized = false;
        out.error = err instanceof Error ? err.message : String(err);
      }
    }
    return out;
  }

  async setToken(token: unknown) {
    if (typeof token !== 'string' || token.trim().length < 10 || token.length > 4096) {
      throw new BadRequestException('Send {"token": "<Caido access token>"}');
    }
    this.client.setToken(token.trim());
    await this.audit.record({ action: 'caido.token-set' });
    return { tokenSet: true };
  }

  async clearToken() {
    this.client.clearToken();
    await this.audit.record({ action: 'caido.token-cleared' });
    return { tokenSet: false };
  }

  syncState(programId: string) {
    return this.prisma.caidoSync.findUnique({ where: { programId } });
  }

  async setWatch(programId: string, on: unknown) {
    if (typeof on !== 'boolean') throw new BadRequestException('Send {"on": true|false}');
    await this.programs.get(programId);
    const row = await this.prisma.caidoSync.upsert({ where: { programId }, create: { programId, watch: on }, update: { watch: on } });
    await this.audit.record({ action: on ? 'caido.watch-on' : 'caido.watch-off', targetType: 'program', targetId: programId });
    return row;
  }

  /**
   * After hosts were added to the scope (Discovery), Caido still holds what
   * was browsed before: read its history again from the start. Requests
   * already stored count as repeats; the rest goes through the scope check
   * as usual, so only the newly added hosts gain traffic.
   */
  async rewind(programId: string) {
    const scope = await this.programs.scopeOf(programId);
    if (scope.killSwitch) throw new ConflictException('The kill switch is on for this program');
    if (this.syncing.has(programId)) throw new ConflictException('A sync is already running');
    await this.prisma.caidoSync.upsert({ where: { programId }, create: { programId, cursor: null }, update: { cursor: null } });
    await this.audit.record({ action: 'caido.rewind', targetType: 'program', targetId: programId });
    return this.sync(programId, 20_000);
  }

  /** Pull new requests since the saved cursor and import them through the normal pipeline. */
  async sync(programId: string, maxRequests = 2_000) {
    const scope = await this.programs.scopeOf(programId);
    if (scope.killSwitch) throw new ConflictException('The kill switch is on for this program');
    if (this.syncing.has(programId)) throw new ConflictException('A sync is already running');
    this.syncing.add(programId);
    try {
      try {
        const cap = await this.client.capability();
        if (!cap.compatible) throw new CaidoError(`This Caido lacks fields ScopeLace reads: ${cap.missing.join(', ')}`, 'INCOMPATIBLE');
      } catch (err) {
        this.wrap(err);
      }
      const state = await this.prisma.caidoSync.findUnique({ where: { programId } });
      let cursor = state?.cursor ?? null;
      const entries: HarEntry[] = [];
      const ids: string[] = [];
      let more = true;
      while (more && entries.length < maxRequests) {
        let page;
        try {
          page = await this.client.query<{
            requests: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; edges: { node: CaidoNode }[] };
          }>(REQUESTS_QUERY, { first: PAGE, after: cursor });
        } catch (err) {
          await this.prisma.caidoSync.upsert({
            where: { programId },
            create: { programId, lastError: String((err as Error).message) },
            update: { lastError: String((err as Error).message) },
          });
          this.wrap(err);
        }
        for (const { node } of page.requests.edges) {
          ids.push(node.id);
          entries.push({
            ...rawToHarEntry({
              request: Buffer.from(node.raw, 'base64'),
              response: node.response ? Buffer.from(node.response.raw, 'base64') : null,
              isTls: node.isTls,
              host: node.host,
              port: node.port,
              startedAt: toDate(node.createdAt),
              durationMs: node.response?.roundtripTime ?? 0,
            }),
            // Caido's own ID for this request: Open in Caido Replay starts from Caido's original (real session values).
            _caidoId: node.id,
          } as HarEntry);
        }
        more = page.requests.pageInfo.hasNextPage;
        if (page.requests.pageInfo.endCursor) cursor = page.requests.pageInfo.endCursor;
      }
      const summary = entries.length
        ? await this.imports.importEntries(
            programId,
            entries,
            { adapter: 'caido', fileName: `caido ${this.client.endpoint}`, fileSha256: createHash('sha256').update(ids.join(',')).digest('hex'), fileBytes: 0 },
            false,
            scope,
          )
        : null;
      const row = await this.prisma.caidoSync.upsert({
        where: { programId },
        create: { programId, cursor, lastSyncAt: new Date(), imported: summary?.kept ?? 0, lastError: null },
        update: { cursor, lastSyncAt: new Date(), imported: { increment: summary?.kept ?? 0 }, lastError: null },
      });
      this.events.emit('caido.synced', programId, { fetched: entries.length, kept: summary?.kept ?? 0 });
      return { fetched: entries.length, summary, state: row };
    } finally {
      this.syncing.delete(programId);
    }
  }

  private async watchTick(): Promise<void> {
    const watched = await this.prisma.caidoSync.findMany({ where: { watch: true }, select: { programId: true } }).catch(() => []);
    for (const { programId } of watched) {
      try {
        await this.sync(programId);
      } catch (err) {
        this.log.warn(`Watch sync for ${programId} failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
}

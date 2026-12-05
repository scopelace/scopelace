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
import { checkScope, rawToHarEntry, type HarEntry } from '@scopelace/core';
import { AuditService } from '../audit/audit.service';
import { APP_CONFIG, type AppConfig } from '../config';
import { EventsService } from '../events/events.service';
import { ImportsService, type ImportSummary } from '../imports/imports.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';
import { CAIDO_TESTED_VERSION, CaidoClient, CaidoError } from './caido.client';

const PAGE = 100;
/** Requests imported together; the place reached is saved after each batch. */
const BATCH = 2_000;
const BATCH_BYTES = 96 * 1024 * 1024;
/** One press of Sync reads at most this many; the next continues from there. */
const MAX_PER_SYNC = 500_000;
const PARALLEL = 4;

/*
 * The history is listed without any content first. Only requests the program's
 * scope allows are then read in full, one at a time, so other browsing is never
 * pulled out of Caido and one huge answer cannot stop the whole sync.
 */
const REQUESTS_QUERY = `query ScopeLaceRequests($first: Int!, $after: String) {
  requests(first: $first, after: $after) {
    pageInfo { hasNextPage endCursor }
    edges { node { id host port isTls method path query createdAt } }
  }
}`;
const FULL_QUERY = 'query ScopeLaceRequestFull($id: ID!) { request(id: $id) { id host port isTls createdAt raw response { statusCode roundtripTime raw } } }';
const LAST_QUERY = 'query ScopeLaceRequestsEnd { requests(last: 1) { pageInfo { endCursor } } }';

interface Listed {
  id: string;
  host: string;
  port: number;
  isTls: boolean;
  method: string;
  path: string;
  query: string;
  createdAt: string | number;
}

interface CaidoNode {
  id: string;
  host: string;
  port: number;
  isTls: boolean;
  createdAt: string | number;
  raw: string;
  response: { statusCode: number; roundtripTime: number; raw: string } | null;
}

/** A time Caido gave; one that cannot be read counts as "no capture time" rather than stopping the sync. */
const toDate = (v: string | number) => {
  const d = new Date(typeof v === 'number' ? v : /^\d+$/.test(v) ? Number(v) : Date.parse(v));
  return Number.isNaN(d.getTime()) ? new Date(0) : d;
};

const urlOf = (n: Listed) => `${n.isTls ? 'https' : 'http'}://${n.host.includes(':') ? `[${n.host}]` : n.host}:${n.port}${n.path || '/'}${n.query ? `?${n.query}` : ''}`;

/** What stands for a request outside the scope: its address, for the refused counts, and nothing else. */
const addressOnly = (n: Listed): HarEntry => ({
  startedDateTime: toDate(n.createdAt).toISOString(),
  time: 0,
  request: { method: n.method, url: urlOf(n), httpVersion: 'HTTP/1.1', headers: [] },
  response: { status: 0, headers: [], content: {} },
}) as unknown as HarEntry;

const toEntry = (node: CaidoNode) => ({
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
}) as HarEntry;

function combine(a: ImportSummary | null, b: ImportSummary): ImportSummary {
  if (!a) return b;
  const add = (x: Record<string, number> = {}, y: Record<string, number> = {}) => {
    const out = { ...x };
    for (const [k, v] of Object.entries(y)) out[k] = (out[k] ?? 0) + v;
    return out;
  };
  return {
    ...b,
    totalEntries: a.totalEntries + b.totalEntries,
    kept: a.kept + b.kept,
    duplicates: a.duplicates + b.duplicates,
    refused: { total: a.refused.total + b.refused.total, byReason: add(a.refused.byReason, b.refused.byReason), byHost: add(a.refused.byHost, b.refused.byHost) },
    ...((a.filtered || b.filtered) && { filtered: { total: (a.filtered?.total ?? 0) + (b.filtered?.total ?? 0), byKind: add(a.filtered?.byKind, b.filtered?.byKind) } }),
    endpoints: { touched: Math.max(a.endpoints.touched, b.endpoints.touched), new: a.endpoints.new + b.endpoints.new },
  };
}

@Injectable()
export class CaidoService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('Caido');
  private timer: NodeJS.Timeout | undefined;
  private readonly syncing = new Set<string>();
  /** Requests read and kept by the sync that is running now. */
  private readonly progress = new Map<string, { read: number; kept: number }>();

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

  async syncState(programId: string) {
    const row = await this.prisma.caidoSync.findUnique({ where: { programId } });
    const running = this.progress.get(programId);
    return row && running ? { ...row, running } : row;
  }

  /** Starts from now: what Caido already holds is not read. "Read history again" brings it back. */
  async skipHistory(programId: string) {
    await this.programs.get(programId);
    if (this.syncing.has(programId)) throw new ConflictException('A sync is running: switch "Keep syncing" off and wait for it to finish');
    let cursor: string | null = null;
    try {
      cursor = (await this.client.query<{ requests: { pageInfo: { endCursor: string | null } } }>(LAST_QUERY)).requests.pageInfo.endCursor;
    } catch (err) {
      this.wrap(err);
    }
    await this.audit.record({ action: 'caido.skip-history', targetType: 'program', targetId: programId });
    return this.prisma.caidoSync.upsert({ where: { programId }, create: { programId, cursor, lastError: null }, update: { cursor, lastError: null } });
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
    return this.sync(programId);
  }

  /** Reads everything new since the saved place, batch by batch, through the normal import. */
  async sync(programId: string) {
    await this.liveScope(programId);
    if (this.syncing.has(programId)) throw new ConflictException('A sync is already running');
    this.syncing.add(programId);
    try {
      try {
        const cap = await this.client.capability();
        if (!cap.compatible) throw new CaidoError(`This Caido lacks fields ScopeLace reads: ${cap.missing.join(', ')}`, 'INCOMPATIBLE');
      } catch (err) {
        this.wrap(err);
      }
      let fetched = 0;
      let tooLarge = 0;
      let summary: ImportSummary | null = null;
      let more = true;
      while (more && fetched < MAX_PER_SYNC) {
        const batch = await this.readBatch(programId);
        more = batch.more;
        fetched += batch.read;
        tooLarge += batch.tooLarge;
        if (batch.summary) summary = combine(summary, batch.summary);
        this.progress.set(programId, { read: fetched, kept: summary?.kept ?? 0 });
        this.events.emit('caido.synced', programId, { fetched: batch.read, kept: batch.summary?.kept ?? 0 });
        if (!batch.read) break;
      }
      const state = await this.prisma.caidoSync.findUnique({ where: { programId } });
      return { fetched, summary, state, tooLarge, caughtUp: !more };
    } finally {
      this.syncing.delete(programId);
      this.progress.delete(programId);
    }
  }

  private async liveScope(programId: string) {
    const scope = await this.programs.scopeOf(programId);
    if (scope.killSwitch) throw new ConflictException('The kill switch is on for this program');
    return scope;
  }

  private async readBatch(programId: string) {
    const scope = await this.liveScope(programId);
    let cursor = (await this.prisma.caidoSync.findUnique({ where: { programId } }))?.cursor ?? null;
    const entries: HarEntry[] = [];
    const ids: string[] = [];
    let bytes = 0;
    let tooLarge = 0;
    let more = true;
    try {
      while (more && ids.length < BATCH && bytes < BATCH_BYTES) {
        const page: { requests: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; edges: { node: Listed }[] } } = await this.client.query(REQUESTS_QUERY, { first: PAGE, after: cursor });
        const listed = page.requests.edges.map((e) => e.node);
        const read: (HarEntry | null)[] = [];
        for (let i = 0; i < listed.length; i += PARALLEL) {
          read.push(...(await Promise.all(listed.slice(i, i + PARALLEL).map((n) => (checkScope(scope, urlOf(n), { now: new Date() }).inScope ? this.readOne(n.id) : addressOnly(n))))));
        }
        for (const [i, entry] of read.entries()) {
          ids.push(listed[i]!.id);
          if (!entry) {
            tooLarge++;
            continue;
          }
          bytes += (entry.response.content.text?.length ?? 0) + (entry.request.postData?.text?.length ?? 0);
          entries.push(entry);
        }
        more = page.requests.pageInfo.hasNextPage;
        if (page.requests.pageInfo.endCursor) cursor = page.requests.pageInfo.endCursor;
        if (!listed.length) break;
      }
    } catch (err) {
      const lastError = String((err as Error).message);
      await this.prisma.caidoSync.upsert({ where: { programId }, create: { programId, lastError }, update: { lastError } });
      this.wrap(err);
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
    const lastError = tooLarge ? `${tooLarge} request${tooLarge === 1 ? ' was' : 's were'} too large or damaged to read, and left out` : null;
    await this.prisma.caidoSync.upsert({
      where: { programId },
      create: { programId, cursor, lastSyncAt: new Date(), imported: summary?.kept ?? 0, lastError },
      // An earlier note about left-out requests stays until a later batch brings something to say.
      update: { cursor, lastSyncAt: new Date(), imported: { increment: summary?.kept ?? 0 }, ...((lastError || ids.length) && { lastError }) },
    });
    return { read: ids.length, summary, more, tooLarge };
  }

  /** One request in full; without its answer when that is too large; null when even the request is. */
  private async readOne(id: string): Promise<HarEntry | null> {
    let node: CaidoNode | null;
    try {
      node = (await this.client.query<{ request: CaidoNode | null }>(FULL_QUERY, { id })).request;
    } catch (err) {
      if (!(err instanceof CaidoError && err.code === 'TOO_LARGE')) throw err;
      try {
        const o = await this.client.requestOriginal(id);
        if (!o) return null;
        return { ...rawToHarEntry({ request: Buffer.from(o.raw, 'latin1'), response: null, isTls: o.isTls, host: o.host, port: o.port, startedAt: new Date(0) }), _caidoId: id } as HarEntry;
      } catch (again) {
        if (again instanceof CaidoError && again.code !== 'TOO_LARGE') throw again;
        return null;
      }
    }
    if (!node) return null;
    try {
      return toEntry(node);
    } catch (err) {
      // One damaged message must not hold up everything after it.
      this.log.warn(`Caido request ${id} could not be read: ${(err as Error).message}`);
      return null;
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

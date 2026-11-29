import { randomUUID } from 'node:crypto';
import { BadRequestException, Body, ConflictException, Controller, Inject, Injectable, NotFoundException, Param, Post, ServiceUnavailableException } from '@nestjs/common';
import { applyAccount, checkScope, collectSecrets, markersIn, type OriginalRequest, restoreMarkers } from '@scopelace/core';
import { TestAccountsStore } from './test-accounts';
import { loadFingerprintKey } from '../common/redactor.provider';
import { APP_CONFIG, type AppConfig } from '../config';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CaidoClient, CaidoError } from '../caido/caido.client';
import { ProgramsService } from '../programs/programs.service';

/*
 * "Open in Burp Repeater / Caido Replay": a request you prepared (copied
 * from traffic, edited in the request editor) lands as a new tab in your
 * proxy. ScopeLace never sends it: you look at it and press Send there.
 * Only in-scope targets, never with the kill switch on.
 */

export interface OutboxItem { id: string; programId: string; raw: string; host: string; port: number; secure: boolean; name: string; at: number }

/** Requests waiting for the Burp extension to pick up: in memory only, ten minutes at most. */
@Injectable()
export class OutboxStore {
  private items: OutboxItem[] = [];

  push(item: Omit<OutboxItem, 'id' | 'at'>): OutboxItem {
    this.prune();
    if (this.items.filter((i) => i.programId === item.programId).length >= 50) throw new ConflictException('50 requests are already waiting for Burp: is the ScopeLace extension running?');
    const full = { ...item, id: randomUUID(), at: Date.now() };
    this.items.push(full);
    return full;
  }

  /** Hands over (and forgets) what waits for this program. */
  take(programId: string): OutboxItem[] {
    this.prune();
    const mine = this.items.filter((i) => i.programId === programId);
    this.items = this.items.filter((i) => i.programId !== programId);
    return mine;
  }

  waiting(programId: string): number {
    this.prune();
    return this.items.filter((i) => i.programId === programId).length;
  }

  private prune() {
    const cut = Date.now() - 10 * 60_000;
    this.items = this.items.filter((i) => i.at > cut);
  }
}

@Injectable()
export class OpenInService {
  constructor(
    private readonly programs: ProgramsService,
    private readonly caido: CaidoClient,
    private readonly outbox: OutboxStore,
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
    private readonly accounts: TestAccountsStore,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Real values for the masked ones, from Caido's own copies of the requests:
   * the one this request was edited from, and any capture that holds a marker
   * you put in (another user's session, for example). In memory only; never
   * stored, logged or shown in ScopeLace.
   */
  private async fillFromCaido(programId: string, exchangeId: string, raw: string): Promise<{ raw: string; restored: number; stillMasked: number }> {
    const markers = markersIn(raw);
    if (!markers.length) return { raw, restored: 0, stillMasked: 0 };
    const ex = await this.prisma.exchange.findFirst({ where: { id: exchangeId, programId }, select: { entry: true } });
    if (!ex) throw new NotFoundException('The request this was edited from is not in this program');
    const ids = new Set<string>();
    const own = (ex.entry as { _caidoId?: unknown })._caidoId;
    if (typeof own === 'string') ids.add(own);
    for (const m of markers.slice(0, 10)) {
      const rows = await this.prisma.$queryRawUnsafe<{ entry: unknown }[]>('SELECT "entry" FROM "Exchange" WHERE "programId" = ? AND "entry" LIKE ? LIMIT 3', programId, `%${m}%`);
      for (const r of rows) {
        const e = (typeof r.entry === 'string' ? JSON.parse(r.entry) : r.entry) as { _caidoId?: unknown };
        if (typeof e._caidoId === 'string') ids.add(e._caidoId);
      }
    }
    if (!ids.size) return { raw, restored: 0, stillMasked: markers.length };
    const originals: OriginalRequest[] = [];
    for (const id of [...ids].slice(0, 8)) {
      try {
        const o = await this.caido.requestOriginal(id);
        if (o) originals.push(o);
      } catch {
        // Caido not reachable or the request was deleted there: those values stay masked.
      }
    }
    const out = restoreMarkers(raw, collectSecrets(loadFingerprintKey(this.config.dataDir), originals));
    return { raw: out.text, restored: out.restored, stillMasked: out.missing.length };
  }

  async open(programId: string, body: { tool?: unknown; raw?: unknown; url?: unknown; name?: unknown; exchangeId?: unknown; account?: unknown }) {
    const scope = await this.programs.scopeOf(programId);
    if (scope.killSwitch) throw new ConflictException('The kill switch is on for this program');
    if (body.tool !== 'burp' && body.tool !== 'caido' && body.tool !== 'copy') throw new BadRequestException('tool must be "burp", "caido" or "copy"');
    if (typeof body.raw !== 'string' || !/^[A-Z]{3,10} \S+ HTTP\/\d/.test(body.raw.trimStart()) || body.raw.length > 2_000_000) throw new BadRequestException('raw must be an HTTP/1.x request (method, target, version)');
    let u: URL;
    try {
      u = new URL(String(body.url));
    } catch {
      throw new BadRequestException('url: the target URL (scheme, host and port decide where the tab points)');
    }
    // Where the tab will point must be in scope, whatever the Host header says.
    const hostHeader = /\r?\nhost:\s*([^\r\n]+)/i.exec(body.raw)?.[1]?.trim().toLowerCase();
    if (hostHeader && hostHeader !== u.host.toLowerCase()) throw new BadRequestException(`The Host header (${hostHeader}) and the target (${u.host}) differ: make them match`);
    const decision = checkScope(scope, u.toString(), { now: new Date() });
    if (!decision.inScope) throw new BadRequestException(`${u.host} is not in this program's scope (${decision.reason})`);
    const masked = body.raw.replace(/\r?\n/g, '\r\n');
    // "As" one of your test accounts: its session replaces the request's before anything else.
    const as = typeof body.account === 'string' && body.account && body.account !== 'none' ? this.accounts.get(programId, body.account) : undefined;
    const swapped = as ? applyAccount(masked, as.headers, 'as') : { raw: masked, applied: 0 };
    // Edited from a captured request: put the real session values back from Caido's originals.
    const caido = typeof body.exchangeId === 'string' && body.exchangeId ? await this.fillFromCaido(programId, body.exchangeId, swapped.raw) : { raw: swapped.raw, restored: 0, stillMasked: markersIn(swapped.raw).length };
    // What is still masked (captured outside Caido) comes from your default test account.
    const filler = body.account === 'none' ? undefined : (as ?? this.accounts.fallback(programId));
    const filled = caido.stillMasked && filler ? applyAccount(caido.raw, filler.headers, 'fill') : { raw: caido.raw, applied: 0 };
    const raw = filled.raw;
    const fill = { restored: caido.restored + filled.applied, stillMasked: markersIn(raw).length, account: (as ?? (filled.applied ? filler : undefined))?.name };
    const secure = u.protocol === 'https:';
    const port = Number(u.port) || (secure ? 443 : 80);
    const name = (typeof body.name === 'string' && body.name.trim() ? body.name.trim() : `ScopeLace ${masked.split(' ', 2).join(' ')}`).slice(0, 80);
    let result: Record<string, unknown>;
    if (body.tool === 'copy') {
      // For ZAP and anything else you paste into: the request with real values, to your clipboard only.
      result = { tool: 'copy', raw, name };
    } else if (body.tool === 'caido') {
      try {
        const s = await this.caido.createReplaySession(raw, { host: u.hostname, port, isTLS: secure }, name);
        result = { tool: 'caido', sessionId: s.id, name };
      } catch (err) {
        if (err instanceof CaidoError && err.code === 'UNREACHABLE') throw new ServiceUnavailableException(err.message);
        throw new BadRequestException(err instanceof Error ? err.message : String(err));
      }
    } else {
      const item = this.outbox.push({ programId, raw, host: u.hostname, port, secure, name });
      result = { tool: 'burp', queued: item.id, waiting: this.outbox.waiting(programId), name };
    }
    // Counts only: the values themselves are never recorded.
    await this.audit.record({ action: `open-in.${body.tool}`, targetType: 'program', targetId: programId, detail: { host: u.host, name, restored: fill.restored, stillMasked: fill.stillMasked, ...(fill.account && { account: fill.account }) } });
    return { ...result, restored: fill.restored, stillMasked: fill.stillMasked, ...(fill.account && { account: fill.account }) };
  }
}

@Controller('programs/:programId')
export class OpenInController {
  constructor(private readonly svc: OpenInService) {}

  @Post('open-in')
  open(@Param('programId') programId: string, @Body() body: Record<string, unknown>) {
    return this.svc.open(programId, body ?? {});
  }
}

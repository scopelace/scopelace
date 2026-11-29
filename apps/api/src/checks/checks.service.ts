import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { type Check, type CheckExchange, credentialsOf, draftAssertions, findChecks, type CheckInput, type HarEntry } from '@scopelace/core';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';

/** Most exchanges read per endpoint; checks look at recent behaviour. */
const PER_ENDPOINT = 40;

/**
 * Checks for security research and for QA, built from the stored, redacted
 * traffic only. "New" means after the latest import started (or `since`).
 */
@Injectable()
export class ChecksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
    private readonly audit: AuditService,
  ) {}

  async mutes(programId: string) {
    return this.prisma.checkMute.findMany({ where: { programId }, orderBy: { createdAt: 'desc' } });
  }

  /** Splits checks into the ones shown and the ones a mute hides. */
  async split(programId: string, checks: Check[]) {
    const mutes = await this.mutes(programId);
    const shown: Check[] = [];
    const hidden: { check: Check; muteId: string }[] = [];
    for (const c of checks) {
      const m = mutes.find((x) => muteMatches(x, c));
      if (m) hidden.push({ check: c, muteId: m.id });
      else shown.push(c);
    }
    return { shown, hidden, mutes };
  }

  async mute(programId: string, body: Record<string, unknown>) {
    await this.programs.get(programId);
    const kind = typeof body.kind === 'string' ? body.kind.trim() : '';
    if (!/^[a-z-]{2,40}$/.test(kind)) throw new BadRequestException('kind is required');
    const scope = body.scope ?? 'check';
    if (scope !== 'check' && scope !== 'host' && scope !== 'everywhere') throw new BadRequestException('scope must be check, host or everywhere');
    const reason = body.reason ?? 'not-useful';
    if (typeof reason !== 'string' || !MUTE_REASONS.includes(reason)) throw new BadRequestException(`reason must be one of ${MUTE_REASONS.join(', ')}`);
    const checkKey = scope === 'check' && typeof body.checkKey === 'string' ? body.checkKey.slice(0, 600) : '';
    const host = scope === 'host' && typeof body.host === 'string' ? body.host.trim().toLowerCase().slice(0, 255) : '';
    if (scope === 'check' && !checkKey) throw new BadRequestException('checkKey is required to hide one check');
    if (scope === 'host' && !host) throw new BadRequestException('host is required to hide a kind on one host');
    const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 500) : null;
    const key = { programId, kind, host, checkKey };
    const row = await this.prisma.checkMute.upsert({ where: { programId_kind_host_checkKey: key }, create: { ...key, reason, note }, update: { reason, note } });
    await this.audit.record({ action: 'check.muted', targetType: 'program', targetId: programId, detail: { kind, scope, host: host || null, reason } });
    return row;
  }

  async unmute(programId: string, id: string) {
    const row = await this.prisma.checkMute.findFirst({ where: { id, programId } });
    if (!row) throw new NotFoundException('Mute not found');
    await this.prisma.checkMute.delete({ where: { id } });
    await this.audit.record({ action: 'check.unmuted', targetType: 'program', targetId: programId, detail: { kind: row.kind } });
    return { ok: true };
  }

  /** The start of the latest import's captured traffic. */
  async lastImportStart(programId: string): Promise<Date | null> {
    const run = await this.prisma.importRun.findFirst({ where: { programId, keptEntries: { gt: 0 } }, orderBy: { startedAt: 'desc' }, select: { id: true } });
    if (!run) return null;
    return (await this.prisma.exchange.aggregate({ where: { importRunId: run.id }, _min: { startedAt: true } }))._min.startedAt;
  }

  async input(programId: string, sinceRaw?: string | Date | null): Promise<CheckInput> {
    await this.programs.get(programId);
    let since: Date | null;
    if (sinceRaw instanceof Date) since = sinceRaw;
    else if (sinceRaw) {
      since = new Date(sinceRaw);
      if (Number.isNaN(since.getTime())) throw new BadRequestException('since must be a date and time (ISO 8601)');
    } else since = await this.lastImportStart(programId);
    // Only one earlier import: nothing to compare with, so nothing is "new".
    if (since && !(await this.prisma.exchange.count({ where: { programId, startedAt: { lt: since } }, take: 1 }))) since = null;

    const [endpoints, identities, reviews] = await Promise.all([
      this.prisma.endpoint.findMany({ where: { programId }, select: { id: true, method: true, host: true, pathTemplate: true, firstSeenAt: true, queryParams: true, bodyParams: true } }),
      this.prisma.identity.findMany({ where: { programId }, select: { label: true, fingerprints: true } }),
      this.prisma.endpointReview.findMany({ where: { programId, status: { in: ['tested', 'skip'] } }, select: { endpointId: true } }),
    ]);
    const users: Record<string, string> = {};
    for (const i of identities) for (const fp of i.fingerprints as string[]) users[fp] = i.label;
    const exchanges: CheckExchange[] = [];
    for (const e of endpoints) {
      const rows = await this.prisma.exchange.findMany({ where: { endpointId: e.id }, orderBy: { startedAt: 'desc' }, take: PER_ENDPOINT, select: { id: true, endpointId: true, startedAt: true, entry: true } });
      for (const r of rows) {
        const entry = r.entry as unknown as HarEntry;
        exchanges.push({ id: r.id, endpointId: r.endpointId, startedAt: r.startedAt, entry, who: credentialsOf(entry).find((c) => c.use === 'sent')?.fingerprint ?? 'anonymous' });
      }
    }
    return {
      endpoints: endpoints.map((e) => ({ ...e, queryParams: e.queryParams as string[], bodyParams: e.bodyParams as string[] })),
      exchanges,
      users,
      since,
      reviewed: new Set(reviews.map((r) => r.endpointId)),
    };
  }

  async list(programId: string, q: { role?: string; since?: string }) {
    if (q.role && q.role !== 'research' && q.role !== 'qa') throw new BadRequestException('role must be research or qa');
    const input = await this.input(programId, q.since);
    const { shown: all, hidden, mutes } = await this.split(programId, findChecks(input));
    const mine = <T extends Check>(c: T) => !q.role || c.role === q.role;
    return {
      since: input.since,
      users: Object.keys(input.users).length,
      counts: { research: all.filter((c) => c.role === 'research').length, qa: all.filter((c) => c.role === 'qa').length, new: all.filter((c) => c.isNew).length },
      checks: all.filter(mine),
      hidden: hidden.filter((h) => mine(h.check)),
      mutes,
    };
  }

  async assertions(programId: string) {
    const input = await this.input(programId, null);
    return { generatedAt: new Date().toISOString(), program: programId, assertions: draftAssertions(input) };
  }
}

export const MUTE_REASONS = ['not-useful', 'expected', 'known', 'false-alarm'];

/** A mute hides one check (by key), a kind on one host (every endpoint of the check on it), or a kind everywhere. */
export function muteMatches(m: { kind: string; host: string; checkKey: string }, c: Check): boolean {
  if (m.kind !== c.kind) return false;
  if (m.checkKey) return m.checkKey === c.key;
  if (m.host) return c.endpoints.length > 0 && c.endpoints.every((e) => e.host.toLowerCase() === m.host);
  return true;
}

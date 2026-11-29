import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { changesState, credentialsOf, type HarEntry, isObjectRoute } from '@scopelace/core';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';

const MAX_EXCHANGES = 20_000;
const FP = /^[0-9a-f]{8}$/;
export const IDENTITY_COLORS = ['#22c55e', '#3b82f6', '#f59e0b', '#ec4899', '#a855f7', '#14b8a6', '#ef4444', '#84cc16'];
export const ANONYMOUS = 'anonymous';

/** One exchange reduced to what the matrix needs: who sent it and what came back. */
export interface Sighting {
  id: string;
  endpointId: string;
  status: number;
  at: Date;
  /** The concrete URL path and query (the object asked for), without the host. */
  url: string;
  /** Response body size in bytes (-1 when unknown). */
  size: number;
  sent: { kind: string; fingerprint: string }[];
}

export interface MatrixCell {
  count: number;
  statuses: number[];
  ok: number;
  denied: number;
  lastExchangeId: string;
  /** Median body size of the 2xx answers, in bytes; null without one. */
  okSize: number | null;
}

/** The same concrete object answered 2xx to several test users. */
export interface SameObject {
  url: string;
  users: string[];
  exchangeIds: string[];
}

function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname + u.search;
  } catch {
    return url;
  }
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};

@Injectable()
export class IdentitiesService {
  private cache = new Map<string, { stamp: string; sightings: Sighting[] }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
    private readonly audit: AuditService,
  ) {}

  /** Every exchange with the credential fingerprints it SENT. Cached until new traffic arrives. */
  async sightings(programId: string): Promise<Sighting[]> {
    const latest = await this.prisma.exchange.aggregate({ where: { programId }, _count: { _all: true }, _max: { createdAt: true } });
    const stamp = `${latest._count._all}:${latest._max.createdAt?.toISOString() ?? ''}`;
    const hit = this.cache.get(programId);
    if (hit?.stamp === stamp) return hit.sightings;
    const rows = await this.prisma.exchange.findMany({
      where: { programId },
      select: { id: true, endpointId: true, status: true, startedAt: true, entry: true },
      orderBy: { startedAt: 'desc' },
      take: MAX_EXCHANGES,
    });
    const sightings = rows.map((r) => ({
      id: r.id,
      endpointId: r.endpointId,
      status: r.status,
      at: r.startedAt,
      url: pathOf((r.entry as unknown as HarEntry).request?.url ?? ''),
      size: sizeOf(r.entry as unknown as HarEntry),
      sent: credentialsOf(r.entry as unknown as HarEntry)
        .filter((c) => c.use === 'sent')
        .map(({ kind, fingerprint }) => ({ kind, fingerprint })),
    }));
    this.cache.set(programId, { stamp, sightings });
    return sightings;
  }

  async list(programId: string) {
    await this.programs.get(programId);
    const rows = await this.prisma.identity.findMany({ where: { programId }, orderBy: { createdAt: 'asc' } });
    return rows.map((r) => ({ ...r, fingerprints: r.fingerprints as string[] }));
  }

  /** Masked credentials seen in requests, with how often and where, so the user can say whose they are. */
  async credentials(programId: string) {
    const [sightings, identities] = await Promise.all([this.sightings(programId), this.list(programId)]);
    const owner = new Map<string, string>();
    for (const i of identities) for (const fp of i.fingerprints) owner.set(fp, i.id);
    const byFp = new Map<string, { fingerprint: string; kind: string; requests: number; endpoints: Set<string>; first: Date; last: Date }>();
    for (const s of sightings) {
      for (const c of s.sent) {
        const e = byFp.get(c.fingerprint) ?? { fingerprint: c.fingerprint, kind: c.kind, requests: 0, endpoints: new Set<string>(), first: s.at, last: s.at };
        e.requests += 1;
        e.endpoints.add(s.endpointId);
        if (s.at < e.first) e.first = s.at;
        if (s.at > e.last) e.last = s.at;
        byFp.set(c.fingerprint, e);
      }
    }
    return [...byFp.values()]
      .sort((a, b) => b.requests - a.requests)
      .slice(0, 300)
      .map((e) => ({ fingerprint: e.fingerprint, kind: e.kind, requests: e.requests, endpoints: e.endpoints.size, firstSeenAt: e.first, lastSeenAt: e.last, identityId: owner.get(e.fingerprint) ?? null }));
  }

  /**
   * One credential's trail: the endpoints it was sent to, in the order they
   * were first used, with how often. Read from stored (masked) traffic; the
   * fingerprint is all that is known of the value.
   */
  async trail(programId: string, fingerprint: string) {
    if (!/^[0-9a-f]{8}$/.test(fingerprint)) throw new BadRequestException('fingerprint must be 8 hex characters');
    const sightings = await this.sightings(programId);
    const by = new Map<string, { endpointId: string; first: Date; last: Date; requests: number; ok: number; denied: number; lastExchangeId: string }>();
    for (const s of sightings) {
      if (!s.sent.some((c) => c.fingerprint === fingerprint)) continue;
      const e = by.get(s.endpointId) ?? { endpointId: s.endpointId, first: s.at, last: s.at, requests: 0, ok: 0, denied: 0, lastExchangeId: s.id };
      e.requests += 1;
      if (s.status >= 200 && s.status < 300) e.ok += 1;
      if (s.status === 401 || s.status === 403) e.denied += 1;
      if (s.at < e.first) e.first = s.at;
      if (s.at >= e.last) {
        e.last = s.at;
        e.lastExchangeId = s.id;
      }
      by.set(s.endpointId, e);
    }
    return [...by.values()].sort((a, b) => a.first.getTime() - b.first.getTime());
  }

  private clean(body: Record<string, unknown>) {
    const label = typeof body.label === 'string' ? body.label.trim().slice(0, 40) : undefined;
    if (label !== undefined && (label.length < 1 || label.toLowerCase() === ANONYMOUS)) throw new BadRequestException('label must be 1-40 characters and not "anonymous"');
    const color = typeof body.color === 'string' && /^#[0-9a-f]{6}$/i.test(body.color) ? body.color : undefined;
    let fingerprints: string[] | undefined;
    if (body.fingerprints !== undefined) {
      if (!Array.isArray(body.fingerprints) || !body.fingerprints.every((f) => typeof f === 'string' && FP.test(f))) {
        throw new BadRequestException('fingerprints must be 8-character hex fingerprints, as shown in [REDACTED:kind:fingerprint]');
      }
      fingerprints = [...new Set(body.fingerprints as string[])].slice(0, 50);
    }
    return { label, color, fingerprints };
  }

  /** A fingerprint belongs to one identity at most: assigning it elsewhere moves it. */
  private async release(programId: string, fps: string[], except?: string) {
    if (fps.length === 0) return;
    const others = await this.prisma.identity.findMany({ where: { programId, ...(except && { id: { not: except } }) } });
    for (const o of others) {
      const kept = (o.fingerprints as string[]).filter((f) => !fps.includes(f));
      if (kept.length !== (o.fingerprints as string[]).length) await this.prisma.identity.update({ where: { id: o.id }, data: { fingerprints: kept } });
    }
  }

  async create(programId: string, body: Record<string, unknown>) {
    await this.programs.get(programId);
    const c = this.clean(body);
    if (!c.label) throw new BadRequestException('label is required');
    if (await this.prisma.identity.findUnique({ where: { programId_label: { programId, label: c.label } } })) throw new ConflictException(`An identity "${c.label}" already exists`);
    const n = await this.prisma.identity.count({ where: { programId } });
    await this.release(programId, c.fingerprints ?? []);
    const row = await this.prisma.identity.create({
      data: { programId, label: c.label, color: c.color ?? IDENTITY_COLORS[n % IDENTITY_COLORS.length]!, fingerprints: c.fingerprints ?? [] },
    });
    await this.audit.record({ action: 'identity.created', targetType: 'identity', targetId: row.id, detail: { programId, fingerprints: (c.fingerprints ?? []).length } });
    return row;
  }

  async update(programId: string, id: string, body: Record<string, unknown>) {
    const row = await this.prisma.identity.findFirst({ where: { id, programId } });
    if (!row) throw new NotFoundException('Identity not found');
    const c = this.clean(body);
    if (c.fingerprints) await this.release(programId, c.fingerprints, id);
    const out = await this.prisma.identity.update({
      where: { id },
      data: { ...(c.label && { label: c.label }), ...(c.color && { color: c.color }), ...(c.fingerprints && { fingerprints: c.fingerprints }) },
    });
    // Coverage by role is kept by the test user's name: a rename carries the recorded results along.
    if (c.label && c.label !== row.label) await this.prisma.roleCheck.updateMany({ where: { programId, role: row.label }, data: { role: c.label } });
    await this.audit.record({ action: 'identity.updated', targetType: 'identity', targetId: id, detail: { programId } });
    return out;
  }

  async remove(programId: string, id: string) {
    const row = await this.prisma.identity.findFirst({ where: { id, programId } });
    if (!row) throw new NotFoundException('Identity not found');
    await this.prisma.identity.delete({ where: { id } });
    await this.audit.record({ action: 'identity.deleted', targetType: 'identity', targetId: id, detail: { programId } });
    return { ok: true };
  }

  /**
   * Endpoint × identity: how often each test account (or no credential at
   * all) called each endpoint and what came back. A request whose
   * credentials belong to no identity counts as "unlabelled".
   */
  async matrix(programId: string) {
    const [sightings, identities] = await Promise.all([this.sightings(programId), this.list(programId)]);
    const owner = new Map<string, string>();
    for (const i of identities) for (const fp of i.fingerprints) owner.set(fp, i.id);
    const cells = new Map<string, Map<string, MatrixCell>>();
    const sizes = new Map<string, number[]>();
    // endpoint -> concrete URL -> user -> latest 2xx exchange
    const objects = new Map<string, Map<string, Map<string, string>>>();
    for (const s of sightings) {
      const who = new Set<string>();
      if (s.sent.length === 0) who.add(ANONYMOUS);
      for (const c of s.sent) who.add(owner.get(c.fingerprint) ?? 'unlabelled');
      if (who.size > 1) who.delete('unlabelled');
      const row = cells.get(s.endpointId) ?? new Map<string, MatrixCell>();
      const ok = s.status >= 200 && s.status < 300;
      for (const w of who) {
        // Sightings are newest first, so the first one seen is the latest exchange.
        const cell = row.get(w) ?? { count: 0, statuses: [], ok: 0, denied: 0, lastExchangeId: s.id, okSize: null };
        cell.count += 1;
        if (!cell.statuses.includes(s.status)) cell.statuses.push(s.status);
        if (ok) cell.ok += 1;
        if (s.status === 401 || s.status === 403 || s.status === 404) cell.denied += 1;
        row.set(w, cell);
        if (ok && s.size >= 0) {
          const k = `${s.endpointId} ${w}`;
          sizes.set(k, [...(sizes.get(k) ?? []), s.size]);
        }
        if (ok && w !== ANONYMOUS && w !== 'unlabelled') {
          const byUrl = objects.get(s.endpointId) ?? new Map<string, Map<string, string>>();
          const users = byUrl.get(s.url) ?? new Map<string, string>();
          if (!users.has(w)) users.set(w, s.id);
          byUrl.set(s.url, users);
          objects.set(s.endpointId, byUrl);
        }
      }
      cells.set(s.endpointId, row);
    }
    for (const [epId, row] of cells) for (const [w, cell] of row) cell.okSize = median(sizes.get(`${epId} ${w}`) ?? []);
    const endpoints = await this.prisma.endpoint.findMany({ where: { programId }, select: { id: true, method: true, host: true, pathTemplate: true, queryParams: true, bodyParams: true } });
    const rows = endpoints.map((e) => {
      const row = cells.get(e.id) ?? new Map<string, MatrixCell>();
      const params = [...(e.queryParams as string[]), ...(e.bodyParams as string[])];
      const hasObject = isObjectRoute(e.pathTemplate, params);
      // Only when the object is named in the URL (a path id or a query value): GraphQL and
      // body-only ids share one URL for every object, so the URL says nothing there.
      const idInUrl = !e.pathTemplate.includes('#') && (e.pathTemplate.includes('{') || (e.queryParams as string[]).length > 0);
      const sameObject = hasObject && idInUrl ? sameObjectOf(objects.get(e.id)) : null;
      let flags = matrixFlags(hasObject, changesState(e.method, e.pathTemplate), row, identities.length);
      // The same object for two users says more than "several users on this route".
      if (sameObject) flags = ['same-object', ...flags.filter((f) => f !== 'shared-object')];
      return {
        endpoint: { id: e.id, method: e.method, host: e.host, pathTemplate: e.pathTemplate },
        cells: Object.fromEntries(row),
        flags,
        sameObject,
      };
    });
    return {
      identities: identities.map((i) => ({ id: i.id, label: i.label, color: i.color, fingerprints: i.fingerprints.length })),
      columns: [...identities.map((i) => i.id), ANONYMOUS, 'unlabelled'],
      rows: rows.sort((a, b) => b.flags.length - a.flags.length || a.endpoint.pathTemplate.localeCompare(b.endpoint.pathTemplate)),
    };
  }
}

export type MatrixFlag = 'same-object' | 'shared-object' | 'one-user-only' | 'anonymous-ok' | 'denied-for-some';

/** What the matrix row suggests checking. Hints for a person, never findings. */
export function matrixFlags(hasObject: boolean, writes: boolean, row: Map<string, MatrixCell>, identityCount: number): MatrixFlag[] {
  const flags: MatrixFlag[] = [];
  const users = [...row.entries()].filter(([k]) => k !== ANONYMOUS && k !== 'unlabelled');
  if (hasObject && users.filter(([, c]) => c.ok > 0).length >= 2) flags.push('shared-object');
  if (identityCount >= 2 && users.length === 1 && (hasObject || writes)) flags.push('one-user-only');
  const anon = row.get(ANONYMOUS);
  if (anon && anon.ok > 0 && users.some(([, c]) => c.ok > 0)) flags.push('anonymous-ok');
  if (users.some(([, c]) => c.ok > 0) && users.some(([, c]) => c.ok === 0 && c.denied > 0)) flags.push('denied-for-some');
  return flags;
}

/** The concrete URL answered 2xx to the most test users, when at least two. */
export function sameObjectOf(byUrl: Map<string, Map<string, string>> | undefined): SameObject | null {
  let best: SameObject | null = null;
  for (const [url, users] of byUrl ?? []) {
    if (users.size < 2 || (best && best.users.length >= users.size)) continue;
    best = { url, users: [...users.keys()], exchangeIds: [...users.values()] };
  }
  return best;
}

function sizeOf(e: HarEntry): number {
  const c = e.response?.content;
  if (typeof c?.size === 'number' && c.size >= 0) return c.size;
  if (typeof c?.text === 'string') return c.text.length;
  return -1;
}

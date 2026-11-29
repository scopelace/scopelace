import { BadRequestException, Controller, Get, Injectable, NotFoundException, Param, Query } from '@nestjs/common';
import { pathIdentifiers, type Relations } from '@scopelace/core';
import { GraphService } from '../graph/graph.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';
import { ANONYMOUS, IdentitiesService, type Sighting } from './identities.service';

/*
 * The investigation view: one subject and what hangs off it, small enough to
 * read. For a test user: their tokens, the endpoints each token reached, and
 * the object IDs those endpoints answered for, with any other user who got
 * the same object. For an object ID: every user who asked for it, by
 * endpoint, and whether it answered. Read from stored traffic only; a shared
 * object is a lead to check by hand, never a finding by itself.
 */

export const LIMITS = { tokens: 6, endpointsPerToken: 8, objects: 16, idEndpoints: 12 };

export interface EpRef { id: string; method: string; host: string; pathTemplate: string }
export interface UserRef { id: string; label: string; color: string }
interface Ident { id: string; label: string; color: string; fingerprints: string[] }

export interface UserInvestigation {
  mode: 'user';
  center: UserRef;
  tokens: { fingerprint: string; kind: string; requests: number; issuer: EpRef | null; endpoints: { endpoint: EpRef; requests: number; ok: number; denied: number }[]; moreEndpoints: number }[];
  objects: { value: string; endpoints: string[]; others: UserRef[] }[];
  more: { tokens: number; objects: number };
}

export interface IdInvestigation {
  mode: 'id';
  center: { value: string };
  users: { user: UserRef; endpoints: { endpoint: EpRef; requests: number; ok: number; denied: number }[] }[];
  more: { endpoints: number };
}

const GUEST: UserRef = { id: ANONYMOUS, label: 'Guest', color: 'var(--color-dim)' };
const ok = (s: number) => s >= 200 && s < 300;
const denied = (s: number) => s === 401 || s === 403 || s === 404;
const idsOf = (url: string) => pathIdentifiers(url.split('?')[0] ?? url);

function whoOf(s: Sighting, owner: Map<string, Ident>): Ident[] {
  if (s.sent.length === 0) return [];
  return [...new Set(s.sent.map((c) => owner.get(c.fingerprint)).filter((x): x is Ident => Boolean(x)))];
}

export function investigateUser(user: Ident, all: Ident[], sightings: Sighting[], eps: Map<string, EpRef>, issuers: Map<string, string>): UserInvestigation {
  const owner = new Map<string, Ident>();
  for (const i of all) for (const fp of i.fingerprints) owner.set(fp, i);
  const mine = new Set(user.fingerprints);
  const tokens = new Map<string, { kind: string; requests: number; eps: Map<string, { requests: number; ok: number; denied: number }> }>();
  // Object IDs this user got an answer for, and on which endpoints.
  const objects = new Map<string, Set<string>>();
  for (const s of sightings) {
    const fps = s.sent.filter((c) => mine.has(c.fingerprint));
    if (!fps.length || !eps.has(s.endpointId)) continue;
    for (const c of fps) {
      const t = tokens.get(c.fingerprint) ?? { kind: c.kind, requests: 0, eps: new Map() };
      t.requests += 1;
      const e = t.eps.get(s.endpointId) ?? { requests: 0, ok: 0, denied: 0 };
      e.requests += 1;
      if (ok(s.status)) e.ok += 1;
      if (denied(s.status)) e.denied += 1;
      t.eps.set(s.endpointId, e);
      tokens.set(c.fingerprint, t);
    }
    if (ok(s.status)) for (const id of idsOf(s.url)) objects.set(id, (objects.get(id) ?? new Set()).add(s.endpointId));
  }
  // Who else got the same objects answered.
  const others = new Map<string, Map<string, UserRef>>();
  for (const s of sightings) {
    if (!ok(s.status)) continue;
    const ids = idsOf(s.url).filter((id) => objects.has(id));
    if (!ids.length) continue;
    const who = whoOf(s, owner);
    const refs: UserRef[] = s.sent.length === 0 ? [GUEST] : who.filter((w) => w.id !== user.id).map((w) => ({ id: w.id, label: w.label, color: w.color }));
    for (const id of ids) for (const r of refs) others.set(id, (others.get(id) ?? new Map()).set(r.id, r));
  }
  const tokenList = [...tokens.entries()].sort((a, b) => b[1].requests - a[1].requests);
  const shownTokens = tokenList.slice(0, LIMITS.tokens).map(([fp, t]) => {
    const list = [...t.eps.entries()].sort((a, b) => b[1].requests - a[1].requests);
    const issuer = issuers.get(fp);
    return {
      fingerprint: fp,
      kind: t.kind,
      requests: t.requests,
      issuer: issuer ? eps.get(issuer) ?? null : null,
      endpoints: list.slice(0, LIMITS.endpointsPerToken).map(([id, c]) => ({ endpoint: eps.get(id)!, ...c })),
      moreEndpoints: Math.max(0, list.length - LIMITS.endpointsPerToken),
    };
  });
  // Only objects on endpoints drawn, shared ones first.
  const drawn = new Set(shownTokens.flatMap((t) => t.endpoints.map((e) => e.endpoint.id)));
  const objectList = [...objects.entries()]
    .map(([value, on]) => ({ value, endpoints: [...on].filter((id) => drawn.has(id)), others: [...(others.get(value)?.values() ?? [])].sort((a, b) => a.label.localeCompare(b.label)) }))
    .filter((o) => o.endpoints.length > 0)
    .sort((a, b) => b.others.length - a.others.length || a.value.localeCompare(b.value));
  return {
    mode: 'user',
    center: { id: user.id, label: user.label, color: user.color },
    tokens: shownTokens,
    objects: objectList.slice(0, LIMITS.objects),
    more: { tokens: Math.max(0, tokenList.length - LIMITS.tokens), objects: Math.max(0, objectList.length - LIMITS.objects) },
  };
}

export function investigateId(value: string, all: Ident[], sightings: Sighting[], eps: Map<string, EpRef>): IdInvestigation {
  const owner = new Map<string, Ident>();
  for (const i of all) for (const fp of i.fingerprints) owner.set(fp, i);
  const byUser = new Map<string, { user: UserRef; eps: Map<string, { requests: number; ok: number; denied: number }> }>();
  for (const s of sightings) {
    if (!eps.has(s.endpointId) || !idsOf(s.url).includes(value)) continue;
    const who: UserRef[] = s.sent.length === 0 ? [GUEST] : whoOf(s, owner).map((w) => ({ id: w.id, label: w.label, color: w.color }));
    for (const u of who) {
      const row = byUser.get(u.id) ?? { user: u, eps: new Map() };
      const e = row.eps.get(s.endpointId) ?? { requests: 0, ok: 0, denied: 0 };
      e.requests += 1;
      if (ok(s.status)) e.ok += 1;
      if (denied(s.status)) e.denied += 1;
      row.eps.set(s.endpointId, e);
      byUser.set(u.id, row);
    }
  }
  const endpointIds = new Set([...byUser.values()].flatMap((r) => [...r.eps.keys()]));
  const keep = new Set([...endpointIds].slice(0, LIMITS.idEndpoints));
  return {
    mode: 'id',
    center: { value },
    users: [...byUser.values()]
      .map((r) => ({ user: r.user, endpoints: [...r.eps.entries()].filter(([id]) => keep.has(id)).map(([id, c]) => ({ endpoint: eps.get(id)!, ...c })) }))
      .sort((a, b) => Number(a.user.id === ANONYMOUS) - Number(b.user.id === ANONYMOUS) || a.user.label.localeCompare(b.user.label)),
    more: { endpoints: Math.max(0, endpointIds.size - keep.size) },
  };
}

@Injectable()
export class InvestigateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
    private readonly identities: IdentitiesService,
    private readonly graph: GraphService,
  ) {}

  async get(programId: string, q: { user?: string; id?: string }) {
    await this.programs.get(programId);
    if (!q.user === !q.id) throw new BadRequestException('give one of user (a test user id) or id (an object ID)');
    const [all, sightings, rows] = await Promise.all([
      this.identities.list(programId),
      this.identities.sightings(programId),
      this.prisma.endpoint.findMany({ where: { programId }, select: { id: true, method: true, host: true, pathTemplate: true } }),
    ]);
    const eps = new Map(rows.map((e) => [e.id, e]));
    if (q.id) {
      const value = q.id.trim().slice(0, 200);
      if (value.length < 3) throw new BadRequestException('id must be at least 3 characters');
      return investigateId(value, all, sightings, eps);
    }
    const user = all.find((i) => i.id === q.user);
    if (!user) throw new NotFoundException('Test user not found');
    // Who handed out each token: the "issues" links carry the fingerprints.
    const rel: Relations | null = await this.graph.relations(programId).catch(() => null);
    const issuers = new Map<string, string>();
    for (const e of rel?.edges ?? []) if (e.kind === 'issues') for (const fp of e.evidence) if (!issuers.has(fp)) issuers.set(fp, e.source);
    return investigateUser(user, all, sightings, eps, issuers);
  }
}

@Controller('programs/:programId/investigate')
export class InvestigateController {
  constructor(private readonly svc: InvestigateService) {}

  @Get()
  get(@Param('programId') programId: string, @Query('user') user?: string, @Query('id') id?: string) {
    return this.svc.get(programId, { ...(user && { user }), ...(id && { id }) });
  }
}

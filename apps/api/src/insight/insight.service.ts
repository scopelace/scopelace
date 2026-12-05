import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { changesState, isStaticAsset, type HarEntry, isObjectRoute, templatePath, ATTENTION_RANK, type Attention, compareRequests, compareShapes, credentialsOf, requestParamsOf, shapeOf } from '@scopelace/core';
import { GraphService } from '../graph/graph.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';
import { ANONYMOUS, IdentitiesService } from './identities.service';

export const REVIEW_STATUSES = ['untested', 'testing', 'tested', 'skip'] as const;
const SEVERITY_RANK: Record<string, number> = { critical: 5, high: 4, medium: 3, low: 2, info: 1 };
const SENSITIVE = /(admin|export|import|internal|debug|user|account|profile|payment|order|invoice|billing|token|reset|password|upload|file|role|permission|member|invite|transfer|wallet|refund|coupon|settings)/i;
const FP = /^[0-9a-f]{8}$/;

function leadEndpointKey(location: string): string | null {
  try {
    const u = new URL(location);
    return `${u.host}|${templatePath(u.pathname)}`;
  } catch {
    return null;
  }
}

@Injectable()
export class InsightService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
    private readonly graph: GraphService,
    private readonly identities: IdentitiesService,
  ) {}

  /**
   * Everything the graphs colour endpoints by, in one call: worst confirmed
   * severity, open hypotheses, leads on the endpoint, review status, which
   * identities reached it, and a test-next score with its reasons.
   */
  async endpoints(programId: string) {
    await this.programs.get(programId);
    const [endpoints, hyps, leads, reviews, relations, matrix] = await Promise.all([
      this.prisma.endpoint.findMany({ where: { programId } }),
      this.prisma.hypothesis.findMany({ where: { programId }, select: { endpointId: true, status: true, severity: true } }),
      this.prisma.lead.findMany({ where: { programId, status: { in: ['open', 'reviewing'] } }, select: { location: true } }),
      this.prisma.endpointReview.findMany({ where: { programId } }),
      this.graph.relations(programId),
      this.identities.matrix(programId),
    ]);
    const leadCount = new Map<string, number>();
    for (const l of leads) {
      const k = leadEndpointKey(l.location);
      if (k) leadCount.set(k, (leadCount.get(k) ?? 0) + 1);
    }
    const review = new Map(reviews.map((r) => [r.endpointId, r]));
    const links = new Map<string, { issues: number; shares: number; same: number }>();
    for (const e of relations.edges) {
      for (const id of [e.source, e.target]) {
        const l = links.get(id) ?? { issues: 0, shares: 0, same: 0 };
        if (e.kind === 'issues') l.issues += 1;
        else if (e.kind === 'shares-id') l.shares += 1;
        else l.same += 1;
        links.set(id, l);
      }
    }
    const matrixRow = new Map(matrix.rows.map((r) => [r.endpoint.id, r]));
    const known = new Set(matrix.identities.map((i) => i.id));

    return endpoints.map((e) => {
      const mine = hyps.filter((h) => h.endpointId === e.id);
      const confirmed = mine.filter((h) => h.status === 'confirmed');
      const worst = confirmed.reduce<string | null>((w, h) => (h.severity && (!w || SEVERITY_RANK[h.severity]! > SEVERITY_RANK[w]!) ? h.severity : w), null);
      const unverified = mine.filter((h) => h.status === 'unverified').length;
      const l = links.get(e.id) ?? { issues: 0, shares: 0, same: 0 };
      const m = matrixRow.get(e.id);
      const roles = Object.entries(m?.cells ?? {})
        .filter(([k]) => known.has(k) || k === ANONYMOUS)
        .map(([k, c]) => ({ id: k, count: c.count, ok: c.ok, denied: c.denied }));
      const r = review.get(e.id);
      const params = (e.queryParams as string[]).length + (e.bodyParams as string[]).length;
      const reasons: [number, string][] = [];
      const gql = e.pathTemplate.includes('#');
      if (isObjectRoute(e.pathTemplate, [...(e.queryParams as string[]), ...(e.bodyParams as string[])])) reasons.push([3, gql ? 'takes an object ID' : 'object ID in the path']);
      if (changesState(e.method, e.pathTemplate)) reasons.push([2, gql ? 'GraphQL mutation' : `${e.method} changes state`]);
      if (gql && e.pathTemplate.endsWith('.introspection')) reasons.push([2, 'introspection is enabled']);
      if (l.shares) reasons.push([Math.min(3, 1 + l.shares), `shares IDs with ${l.shares} endpoint${l.shares === 1 ? '' : 's'}`]);
      if (l.issues) reasons.push([1, 'part of a credential flow']);
      if (SENSITIVE.test(e.pathTemplate)) reasons.push([2, 'sensitive name']);
      if (params) reasons.push([Math.min(3, params), `${params} parameter${params === 1 ? '' : 's'}`]);
      for (const f of m?.flags ?? []) {
        if (f === 'shared-object') reasons.push([3, 'several users reach the same object route']);
        if (f === 'one-user-only') reasons.push([2, 'only one test user called it so far']);
        if (f === 'anonymous-ok') reasons.push([3, 'answers without credentials too']);
        if (f === 'denied-for-some') reasons.push([1, 'allowed for some users, denied for others']);
      }
      if (unverified) reasons.push([Math.min(3, unverified), `${unverified} hypothes${unverified === 1 ? 'is' : 'es'} to verify`]);
      const leadsHere = leadCount.get(`${e.host}|${e.pathTemplate}`) ?? 0;
      if (leadsHere) reasons.push([1, `${leadsHere} open lead${leadsHere === 1 ? '' : 's'}`]);
      reasons.sort((a, b) => b[0] - a[0]);
      return {
        id: e.id,
        method: e.method,
        host: e.host,
        pathTemplate: e.pathTemplate,
        // Scripts, images, styles: nothing to test unless something was noted on them.
        staticAsset: isStaticAsset({ method: e.method, pathTemplate: e.pathTemplate, queryParams: e.queryParams as string[], bodyParams: e.bodyParams as string[] }) && !mine.length && !leadsHere,
        hitCount: e.hitCount,
        firstSeenAt: e.firstSeenAt,
        worstSeverity: worst,
        confirmed: confirmed.length,
        unverified,
        leads: leadsHere,
        review: (r?.status ?? 'untested') as (typeof REVIEW_STATUSES)[number],
        reviewNote: r?.note ?? null,
        claimedBy: r?.claimedBy ?? null,
        reviewedBy: r?.reviewedBy ?? null,
        claimedAt: r?.claimedBy ? (r.claimedAt?.toISOString() ?? null) : null,
        roles,
        flags: m?.flags ?? [],
        links: l,
        score: reasons.reduce((a, [n]) => a + n, 0),
        reasons: reasons.map(([, t]) => t),
      };
    });
  }

  /** The endpoints most worth testing next: highest score first, tested and skipped ones last. */
  async testNext(programId: string) {
    const all = await this.endpoints(programId);
    const open = all.filter((e) => (e.review === 'untested' && !e.staticAsset) || e.review === 'testing').sort((a, b) => (b.review === 'testing' ? 1 : 0) - (a.review === 'testing' ? 1 : 0) || b.score - a.score);
    const done = all.filter((e) => e.review === 'tested' || e.review === 'skip');
    const staticAssets = all.filter((e) => e.review === 'untested' && e.staticAsset).length;
    return { queue: open, done, staticAssets, progress: { tested: done.length, total: all.length - staticAssets } };
  }

  async setReview(programId: string, endpointId: string, body: Record<string, unknown>, who: string | null = null) {
    const ep = await this.prisma.endpoint.findFirst({ where: { id: endpointId, programId }, select: { id: true } });
    if (!ep) throw new NotFoundException('Endpoint not found');
    const status = body.status as string;
    if (!(REVIEW_STATUSES as readonly string[]).includes(status)) throw new BadRequestException(`status must be one of ${REVIEW_STATUSES.join(', ')}`);
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 1000) || null : undefined;
    return this.prisma.endpointReview.upsert({
      where: { endpointId },
      create: { programId, endpointId, status, note: note ?? null, reviewedBy: who },
      update: { status, reviewedBy: who, ...(note !== undefined && { note }) },
    });
  }

  /**
   * One status for many endpoints. `onlyUntested` leaves endpoints already
   * tested, skipped or being tested as they are (for "skip the rest of this
   * folder"). Endpoints of other programs are ignored, never touched.
   */
  async setReviewMany(programId: string, body: Record<string, unknown>, who: string | null = null) {
    const ids = body.endpointIds;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 5000 || !ids.every((x) => typeof x === 'string')) throw new BadRequestException('endpointIds must be a list of 1 to 5000 endpoint ids');
    const status = body.status as string;
    if (!(REVIEW_STATUSES as readonly string[]).includes(status)) throw new BadRequestException(`status must be one of ${REVIEW_STATUSES.join(', ')}`);
    const onlyUntested = body.onlyUntested === true;
    const eps = await this.prisma.endpoint.findMany({ where: { programId, id: { in: ids as string[] } }, select: { id: true } });
    const current = new Map((await this.prisma.endpointReview.findMany({ where: { programId, endpointId: { in: eps.map((e) => e.id) } }, select: { endpointId: true, status: true } })).map((r) => [r.endpointId, r.status]));
    const change = eps.filter((e) => !onlyUntested || (current.get(e.id) ?? 'untested') === 'untested').map((e) => e.id);
    await this.prisma.$transaction(change.map((endpointId) => this.prisma.endpointReview.upsert({ where: { endpointId }, create: { programId, endpointId, status, reviewedBy: who }, update: { status, reviewedBy: who } })));
    return { changed: change.length, unchanged: eps.length - change.length, notFound: ids.length - eps.length };
  }

  /**
   * Claim an endpoint ("I am testing this") or release it. A claim marks an
   * untested endpoint as being tested; the newest claim or release wins when
   * teammates' files are merged.
   */
  async claim(programId: string, endpointId: string, on: unknown, who: string | null) {
    const ep = await this.prisma.endpoint.findFirst({ where: { id: endpointId, programId }, select: { id: true } });
    if (!ep) throw new NotFoundException('Endpoint not found');
    if (typeof on !== 'boolean') throw new BadRequestException('on must be true or false');
    if (on && !who) throw new BadRequestException('Set your name in Settings → Team folder first');
    const prev = await this.prisma.endpointReview.findUnique({ where: { endpointId } });
    const status = on && (!prev || prev.status === 'untested') ? 'testing' : (prev?.status ?? 'untested');
    const now = new Date();
    const row = await this.prisma.endpointReview.upsert({
      where: { endpointId },
      create: { programId, endpointId, status, claimedBy: on ? who : null, claimedAt: now },
      update: { status, claimedBy: on ? who : null, claimedAt: now },
    });
    return { endpointId, status: row.status, claimedBy: row.claimedBy, claimedAt: row.claimedAt };
  }

  /**
   * The exchanges behind one link: requests on each side that carry the
   * fingerprint or ID, where it appears, and when. Values stay masked.
   */
  async linkEvidence(programId: string, q: { source?: string; target?: string; evidence?: string }) {
    await this.programs.get(programId);
    const source = q.source ?? '';
    const target = q.target ?? '';
    const tokens = (q.evidence ?? '').split(',').map((s) => s.trim()).filter((s) => s.length >= 3 && s.length <= 80).slice(0, 5);
    if (!source || !target || tokens.length === 0) throw new BadRequestException('source, target and evidence are required');
    const eps = await this.prisma.endpoint.findMany({ where: { programId, id: { in: [source, target] } }, select: { id: true, method: true, host: true, pathTemplate: true } });
    if (eps.length !== (source === target ? 1 : 2)) throw new NotFoundException('Endpoint not found');
    const needles = tokens.map((t) => (FP.test(t) ? `:${t}]` : t));
    const side = async (endpointId: string) => {
      const rows = await this.prisma.exchange.findMany({
        where: { programId, endpointId },
        orderBy: { startedAt: 'asc' },
        take: 400,
        select: { id: true, method: true, path: true, status: true, startedAt: true, entry: true },
      });
      const out: { id: string; method: string; path: string; status: number; startedAt: Date; where: string[]; evidence: string }[] = [];
      for (const r of rows) {
        const e = r.entry as unknown as HarEntry;
        const parts: [string, string][] = [
          ['request URL', e.request.url],
          ['request headers', e.request.headers.map((h) => `${h.name}: ${h.value}`).join('\n')],
          ['request body', e.request.postData?.text ?? ''],
          ['response headers', e.response.headers.map((h) => `${h.name}: ${h.value}`).join('\n')],
          ['response body', e.response.content.text ?? ''],
        ];
        const found = needles.findIndex((n) => parts.some(([, t]) => t.includes(n)));
        if (found === -1) continue;
        out.push({ id: r.id, method: r.method, path: r.path, status: r.status, startedAt: r.startedAt, where: parts.filter(([, t]) => t.includes(needles[found]!)).map(([w]) => w), evidence: tokens[found]! });
        if (out.length >= 8) break;
      }
      return out;
    };
    const [a, b] = await Promise.all([side(source), side(target)]);
    const byId = new Map(eps.map((e) => [e.id, e]));
    return { source: { endpoint: byId.get(source)!, exchanges: a }, target: { endpoint: byId.get(target)!, exchanges: b } };
  }

  /** One search box over the program: endpoints, traffic, findings, leads, documented routes. */
  async search(programId: string, raw: string) {
    await this.programs.get(programId);
    const q = raw.trim().slice(0, 120);
    if (q.length < 2) return { endpoints: [], exchanges: [], findings: [], leads: [], declared: [] };
    const [endpoints, exchanges, findings, leads, declared] = await Promise.all([
      this.prisma.endpoint.findMany({ where: { programId, OR: [{ pathTemplate: { contains: q } }, { host: { contains: q } }] }, take: 12, select: { id: true, method: true, host: true, pathTemplate: true, hitCount: true } }),
      this.prisma.exchange.findMany({ where: { programId, path: { contains: q } }, take: 8, orderBy: { startedAt: 'desc' }, select: { id: true, method: true, host: true, path: true, status: true, endpointId: true } }),
      this.prisma.hypothesis.findMany({ where: { programId, OR: [{ title: { contains: q } }, { rationale: { contains: q } }, { cwe: { contains: q } }] }, take: 10, select: { id: true, title: true, status: true, severity: true, endpointId: true } }),
      this.prisma.lead.findMany({ where: { programId, OR: [{ title: { contains: q } }, { location: { contains: q } }, { ruleId: { contains: q } }] }, take: 10, select: { id: true, title: true, kind: true, severity: true, location: true, tool: true } }),
      this.prisma.declaredEndpoint.findMany({ where: { programId, OR: [{ pathTemplate: { contains: q } }, { summary: { contains: q } }] }, take: 8, select: { id: true, method: true, host: true, pathTemplate: true, source: true } }),
    ]);
    return { endpoints, exchanges, findings, leads, declared };
  }

  /**
   * Change watch: per endpoint and test user, the latest answer before `since`
   * compared with the latest one after it. By default `since` is when the
   * newest import's traffic starts, so it shows what that import changed.
   */
  async changes(programId: string, sinceRaw?: string) {
    await this.programs.get(programId);
    const runs = await this.prisma.importRun.findMany({ where: { programId, keptEntries: { gt: 0 } }, orderBy: { startedAt: 'desc' }, take: 20, select: { id: true, fileName: true, adapter: true, startedAt: true } });
    const starts = await Promise.all(runs.map(async (r) => ({ ...r, firstCapture: (await this.prisma.exchange.aggregate({ where: { importRunId: r.id }, _min: { startedAt: true } }))._min.startedAt })));
    let since: Date | null = null;
    if (sinceRaw) {
      since = new Date(sinceRaw);
      if (Number.isNaN(since.getTime())) throw new BadRequestException('since must be a date and time (ISO 8601)');
    } else since = starts[0]?.firstCapture ?? null;
    const imports = starts.map((r) => ({ id: r.id, fileName: r.fileName, adapter: r.adapter, importedAt: r.startedAt, firstCapture: r.firstCapture }));
    if (!since) return { since: null, imports, changes: [], newEndpoints: [], notSeen: [] };

    const ids = await this.prisma.identity.findMany({ where: { programId }, select: { label: true, fingerprints: true } });
    const owner = new Map<string, string>();
    for (const i of ids) for (const fp of i.fingerprints as string[]) owner.set(fp, i.label);
    const who = (e: HarEntry) => credentialsOf(e).find((c) => c.use === 'sent')?.fingerprint ?? 'anonymous';
    const label = (k: string) => (k === 'anonymous' ? 'no credentials' : (owner.get(k) ?? `credential ${k}`));

    const after = await this.prisma.exchange.findMany({ where: { programId, startedAt: { gte: since } }, orderBy: { startedAt: 'desc' }, take: 5000, select: { id: true, endpointId: true, startedAt: true, entry: true } });
    const latestAfter = new Map<string, (typeof after)[number]>();
    for (const x of after) {
      const k = `${x.endpointId} ${who(x.entry as unknown as HarEntry)}`;
      if (!latestAfter.has(k)) latestAfter.set(k, x);
    }
    const endpointIds = [...new Set(after.map((x) => x.endpointId))];
    const before = await this.prisma.exchange.findMany({ where: { programId, endpointId: { in: endpointIds }, startedAt: { lt: since } }, orderBy: { startedAt: 'desc' }, take: 5000, select: { id: true, endpointId: true, startedAt: true, entry: true } });
    const latestBefore = new Map<string, (typeof before)[number]>();
    for (const x of before) {
      const k = `${x.endpointId} ${who(x.entry as unknown as HarEntry)}`;
      if (!latestBefore.has(k)) latestBefore.set(k, x);
    }
    const eps = new Map((await this.prisma.endpoint.findMany({ where: { programId, id: { in: endpointIds } }, select: { id: true, method: true, host: true, pathTemplate: true, firstSeenAt: true } })).map((e) => [e.id, e]));
    const changes = [];
    for (const [k, a] of latestAfter) {
      const b = latestBefore.get(k);
      if (!b) continue;
      const be = b.entry as unknown as HarEntry;
      const ae = a.entry as unknown as HarEntry;
      const list = [...compareShapes(shapeOf(be), shapeOf(ae)), ...compareRequests(requestParamsOf(be), requestParamsOf(ae))];
      if (!list.length) continue;
      const ep = eps.get(a.endpointId)!;
      changes.push({
        endpoint: { id: ep.id, method: ep.method, host: ep.host, pathTemplate: ep.pathTemplate },
        user: label(k.slice(k.indexOf(' ') + 1)),
        before: { exchangeId: b.id, at: b.startedAt },
        after: { exchangeId: a.id, at: a.startedAt },
        attention: list.reduce((m, c) => (ATTENTION_RANK[c.attention] > ATTENTION_RANK[m] ? c.attention : m), 'low' as Attention),
        changes: list,
      });
    }
    changes.sort((x, y) => ATTENTION_RANK[y.attention] - ATTENTION_RANK[x.attention] || x.endpoint.pathTemplate.localeCompare(y.endpoint.pathTemplate));
    const newEndpoints = [...eps.values()].filter((e) => e.firstSeenAt >= since!).map((e) => ({ id: e.id, method: e.method, host: e.host, pathTemplate: e.pathTemplate }));
    // Endpoints on the same hosts that answered before but not since: removed, renamed, or just not browsed this time.
    const hosts = [...new Set([...eps.values()].map((e) => e.host))];
    const notSeen = hosts.length
      ? (await this.prisma.endpoint.findMany({ where: { programId, host: { in: hosts }, lastSeenAt: { lt: since } }, orderBy: { lastSeenAt: 'desc' }, take: 100, select: { id: true, method: true, host: true, pathTemplate: true, lastSeenAt: true } }))
      : [];
    return { since, imports, changes, newEndpoints, notSeen };
  }

}

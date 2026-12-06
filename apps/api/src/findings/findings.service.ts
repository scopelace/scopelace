import { programSegment } from '../common/program-segment';
import { assigneeOf } from '../qa/test-cases';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { classifyFinding, compareEvidence, requestChanges, credentialsOf, EVIDENCE_ROLES, PAIR_TEXT, userPairs, type EvidenceRole, FINDING_CLASSES, type FindingClass, type HarEntry, type Redactor, scoreCvss, proofComparison, proofSvg, type ProofComparison, stepEvidence, storyVerdict, latestRetest, retestVerdict, type DefectState } from '@scopelace/core';
import type { Prisma } from '../generated/prisma/client';
import { AuditService } from '../audit/audit.service';
import { REDACTOR } from '../common/redactor.provider';
import { APP_CONFIG, type AppConfig } from '../config';
import { GraphService } from '../graph/graph.service';
import { PrismaService } from '../prisma/prisma.service';

const MAX_ATTACHMENT = 10 * 1024 * 1024;
const MAX_PER_FINDING = 20;
/** Requests linked as proof of concept, per finding. */
const MAX_STORIES = 30;
const MAX_COMMENTS = 200;
const MAX_STORY_STEPS = 12;
const MAX_EVIDENCE = 6;
/** Newest requests per endpoint the users-compared view reads. */
const MAX_PAIR_ROWS = 2000;
const MAX_REPEATS = 10;
const MAX_REPEAT_GROUPS = 30;
const REPEAT_SELECT = { id: true, endpointId: true, method: true, url: true, status: true, startedAt: true, entry: true, importRunId: true, importRun: { select: { adapter: true } } } as const;
type RepeatRow = { id: string; endpointId: string; method: string; url: string; status: number; startedAt: Date; entry: unknown; importRunId: string; importRun: { adapter: string } };
const MAX_TIMELINE_SCAN = 20_000;
const MAX_TIMELINE = 1000;
/** A pause longer than this starts a new session on the timeline. */
const SESSION_GAP_MS = 10 * 60 * 1000;
const CWE = /^CWE-\d{1,5}$/;

/** The file type from its first bytes; the browser-supplied type is ignored. */
export function sniff(buf: Buffer): string | null {
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (/^GIF8[79]a/.test(buf.subarray(0, 6).toString('latin1'))) return 'image/gif';
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  const head = buf.subarray(0, 8192);
  if (!head.includes(0) && Buffer.from(head.toString('utf8'), 'utf8').equals(head)) return 'text/plain';
  return null;
}

/** Endpoint shape with the resource and IDs abstracted: /api/orders/{id} and /api/invoices/{id} share "/api/*\/{}". */
function shape(pathTemplate: string): string {
  const segs = pathTemplate.split('/');
  let swapped = false;
  return segs
    .map((s) => {
      if (s.startsWith('{')) return '{}';
      if (!swapped && s && s !== 'api' && !/^v\d+$/.test(s)) {
        swapped = true;
        return '*';
      }
      return s;
    })
    .join('/');
}

@Injectable()
export class FindingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly graph: GraphService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(REDACTOR) private readonly redactor: Redactor,
  ) {}

  private dir(programId: string) {
    return join(this.config.dataDir, 'attachments', programSegment(programId));
  }

  private async finding(programId: string, id: string) {
    const h = await this.prisma.hypothesis.findFirst({ where: { id, programId } });
    if (!h) throw new NotFoundException('Finding not found');
    return h;
  }

  /**
   * Board stages that are not decisions: start checking an idea (or put it
   * back), and mark a confirmed finding as reported (or not). Confirming and
   * refuting stay with the decision, which needs a note.
   */
  async setStage(programId: string, id: string, body: Record<string, unknown>) {
    const h = await this.finding(programId, id);
    const stage = body.stage;
    let data: { checkingAt?: Date | null; reportedAt?: Date | null };
    if (stage === 'idea' || stage === 'checking') {
      if (h.status !== 'unverified') throw new BadRequestException('Only unverified findings can be ideas or being checked');
      data = { checkingAt: stage === 'checking' ? (h.checkingAt ?? new Date()) : null };
    } else if (stage === 'confirmed' || stage === 'reported') {
      if (h.status !== 'confirmed') throw new BadRequestException('Confirm the finding first (with a note on how you reproduced it)');
      data = { reportedAt: stage === 'reported' ? (h.reportedAt ?? new Date()) : null };
    } else {
      throw new BadRequestException('stage must be idea, checking, confirmed or reported');
    }
    const row = await this.prisma.hypothesis.update({ where: { id }, data });
    await this.audit.record({ action: `finding.stage-${stage}`, targetType: 'hypothesis', targetId: id, detail: { programId } });
    return row;
  }

  /** CVSS vector, CWE, and the expected and actual result, settable on any finding; the score is computed here, never trusted from the client. */
  /** Assigns several findings or defects at once (the ones a filter shows): {ids, assignee}; null leaves them to anyone. */
  async assignMany(programId: string, body: Record<string, unknown>) {
    const ids = Array.isArray(body.ids) ? [...new Set((body.ids as unknown[]).filter((x): x is string => typeof x === 'string'))] : [];
    if (!ids.length) throw new BadRequestException('Send {"ids": [...], "assignee": "name" | null}');
    if (ids.length > 2000) throw new BadRequestException('At most 2000 findings at once');
    if (body.assignee === undefined) throw new BadRequestException('assignee: a team name, or null for anyone');
    const assignee = assigneeOf(body.assignee);
    const { count } = await this.prisma.hypothesis.updateMany({ where: { programId, id: { in: ids } }, data: { assignee, assignedAt: new Date() } });
    await this.audit.record({ action: 'finding.assigned', targetType: 'program', targetId: programId, detail: { findings: count, assignee } });
    return { updated: count, assignee };
  }

  async setDetails(programId: string, id: string, body: Record<string, unknown>) {
    const h = await this.finding(programId, id);
    const data: { cvss?: string | null; cvssScore?: number | null; cwe?: string | null; plausible?: boolean; expected?: string | null; actual?: string | null; assignee?: string | null; assignedAt?: Date } = {};
    if (body.assignee !== undefined) Object.assign(data, { assignee: assigneeOf(body.assignee), assignedAt: new Date() });
    for (const k of ['expected', 'actual'] as const) {
      if (body[k] === undefined) continue;
      if (body[k] !== null && typeof body[k] !== 'string') throw new BadRequestException(`${k} must be text`);
      const t = ((body[k] as string | null) ?? '').trim();
      if (t.length > 4000) throw new BadRequestException(`${k} is too long (4000 characters at most)`);
      data[k] = t || null;
    }
    if (body.plausible !== undefined) {
      if (typeof body.plausible !== 'boolean') throw new BadRequestException('plausible must be true or false');
      // A confirmed finding is demonstrated or confirmed by hand; a refuted one is not a risk.
      if (body.plausible && h.status !== 'unverified') throw new BadRequestException('Only an unverified idea can be listed as a plausible risk');
      data.plausible = body.plausible;
    }
    if (body.cvss !== undefined) {
      if (body.cvss === null || body.cvss === '') Object.assign(data, { cvss: null, cvssScore: null });
      else {
        const s = typeof body.cvss === 'string' ? scoreCvss(body.cvss) : null;
        if (!s) throw new BadRequestException('cvss must be a complete CVSS v3.1 base vector, e.g. CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N');
        Object.assign(data, { cvss: s.vector, cvssScore: s.score });
      }
    }
    if (body.cwe !== undefined) {
      const c = typeof body.cwe === 'string' ? body.cwe.trim().toUpperCase() : '';
      if (c && !CWE.test(c)) throw new BadRequestException('cwe must look like CWE-639');
      data.cwe = c || null;
    }
    const row = await this.prisma.hypothesis.update({ where: { id }, data });
    await this.audit.record({ action: 'finding.details', targetType: 'hypothesis', targetId: id, detail: { programId, cvss: row.cvssScore, cwe: row.cwe, plausible: row.plausible, ...(body.assignee !== undefined && { assignee: row.assignee }) } });
    return row;
  }

  /** Findings grouped by class, with counts per status, for the Findings page and the report. */
  async classes(programId: string) {
    const rows = await this.prisma.hypothesis.findMany({ where: { programId }, select: { id: true, title: true, rationale: true, cwe: true, status: true } });
    const out: Record<string, { label: string; ids: string[]; unverified: number; confirmed: number; refuted: number }> = {};
    const byId: Record<string, FindingClass> = {};
    for (const r of rows) {
      const c = classifyFinding(r);
      byId[r.id] = c;
      const g = (out[c] ??= { label: FINDING_CLASSES[c].label, ids: [], unverified: 0, confirmed: 0, refuted: 0 });
      g.ids.push(r.id);
      if (r.status === 'confirmed' || r.status === 'refuted' || r.status === 'unverified') g[r.status] += 1;
    }
    return { classes: out, byId, cwe: Object.fromEntries(Object.entries(FINDING_CLASSES).map(([k, v]) => [k, v.cwe])) };
  }

  /**
   * Where else the same weakness may live, so it is checked everywhere:
   * endpoints with the same shape on another resource or host, the same
   * route with another method, endpoints that share object IDs with this
   * one, and, for access-control findings, every other endpoint that selects
   * an object by an ID in its path. Shared credentials alone link nearly
   * every endpoint through the login, so they are not a reason. Each entry
   * says whether it has been tested; ones with a finding of the same class
   * are marked so they are not checked twice.
   */
  async variants(programId: string, id: string) {
    const h = await this.finding(programId, id);
    const cls = classifyFinding(h);
    const [eps, relations, hyps, reviews] = await Promise.all([
      this.prisma.endpoint.findMany({ where: { programId }, select: { id: true, method: true, host: true, pathTemplate: true, hitCount: true } }),
      this.graph.relations(programId),
      this.prisma.hypothesis.findMany({ where: { programId }, select: { endpointId: true, title: true, rationale: true, cwe: true } }),
      this.prisma.endpointReview.findMany({ where: { programId }, select: { endpointId: true, status: true } }),
    ]);
    const reviewOf = new Map(reviews.map((r) => [r.endpointId, r.status]));
    const self = eps.find((e) => e.id === h.endpointId);
    if (!self) return { class: cls, variants: [] };
    const sameClass = new Set(hyps.filter((x) => classifyFinding(x) === cls).map((x) => x.endpointId));
    const reasons = new Map<string, string[]>();
    const add = (eid: string, why: string) => {
      if (eid === self.id) return;
      const r = reasons.get(eid) ?? [];
      if (!r.includes(why)) r.push(why);
      reasons.set(eid, r);
    };
    const myShape = shape(self.pathTemplate);
    for (const e of eps) {
      if (e.pathTemplate === self.pathTemplate && e.host !== self.host) add(e.id, 'same route on another host');
      else if (e.method === self.method && shape(e.pathTemplate) === myShape && e.pathTemplate !== self.pathTemplate) add(e.id, 'same shape, other resource');
      else if (e.host === self.host && e.pathTemplate === self.pathTemplate && e.method !== self.method) add(e.id, `same route, ${e.method}`);
    }
    for (const r of relations.edges) {
      if (r.kind !== 'shares-id') continue;
      const other = r.source === self.id ? r.target : r.target === self.id ? r.source : null;
      if (other) add(other, 'shares object IDs');
    }
    // An access-control weakness on one ID-taking endpoint is worth checking on the others.
    if (cls === 'access-control') for (const e of eps) if (/\{[^}]+\}/.test(e.pathTemplate) && e.host === self.host) add(e.id, 'also selects an object by ID');
    const byId = new Map(eps.map((e) => [e.id, e]));
    return {
      class: cls,
      variants: [...reasons.entries()]
        .map(([eid, why]) => ({ endpoint: byId.get(eid)!, reasons: why, alreadyHasClass: sameClass.has(eid), review: reviewOf.get(eid) ?? 'untested' }))
        .filter((v) => v.endpoint)
        // Not yet tested first, then the strongest matches.
        .sort((a, b) => Number(a.alreadyHasClass) - Number(b.alreadyHasClass) || Number(a.review === 'tested' || a.review === 'skip') - Number(b.review === 'tested' || b.review === 'skip') || b.reasons.length - a.reasons.length)
        .slice(0, 30),
    };
  }

  async attachments(programId: string, hypothesisId: string) {
    await this.finding(programId, hypothesisId);
    return this.prisma.attachment.findMany({ where: { programId, hypothesisId }, orderBy: { createdAt: 'asc' } });
  }

  async attach(programId: string, hypothesisId: string, file: Express.Multer.File) {
    await this.finding(programId, hypothesisId);
    if (file.size > MAX_ATTACHMENT) throw new BadRequestException('Attachments are limited to 10 MB');
    if ((await this.prisma.attachment.count({ where: { hypothesisId } })) >= MAX_PER_FINDING) throw new BadRequestException(`At most ${MAX_PER_FINDING} attachments per finding`);
    const mime = sniff(file.buffer);
    if (!mime) throw new BadRequestException('Only PNG, JPEG, WebP, GIF, PDF or plain-text files can be attached');
    const name = (file.originalname || 'attachment').replace(/[^\w.\- ]+/g, '_').slice(0, 120);
    const sha256 = createHash('sha256').update(file.buffer).digest('hex');
    const row = await this.prisma.attachment.create({ data: { programId, hypothesisId, name, mime, bytes: file.size, sha256 } });
    await mkdir(this.dir(programId), { recursive: true, mode: 0o700 });
    await writeFile(join(this.dir(programId), row.id), file.buffer, { mode: 0o600 });
    await this.audit.record({ action: 'finding.attachment-added', targetType: 'hypothesis', targetId: hypothesisId, detail: { programId, mime, bytes: file.size, sha256 } });
    return row;
  }

  async read(programId: string, id: string) {
    const row = await this.prisma.attachment.findFirst({ where: { id, programId } });
    if (!row) throw new NotFoundException('Attachment not found');
    return { row, data: await readFile(join(this.dir(programId), row.id)) };
  }

  async readRaw(programId: string, id: string): Promise<Buffer | null> {
    return readFile(join(this.dir(programId), id)).catch(() => null);
  }

  async writeRaw(programId: string, id: string, data: Buffer) {
    await mkdir(this.dir(programId), { recursive: true, mode: 0o700 });
    await writeFile(join(this.dir(programId), id), data, { mode: 0o600 });
  }

  /** Which named test user sent this request, from the fingerprints of the credentials it carried. */
  async identityLabeller(programId: string) {
    const ids = await this.prisma.identity.findMany({ where: { programId }, select: { label: true, fingerprints: true } });
    const owner = new Map<string, string>();
    for (const i of ids) for (const fp of i.fingerprints as string[]) owner.set(fp, i.label);
    return (entry: HarEntry): string | null => {
      for (const c of credentialsOf(entry).filter((x) => x.use === 'sent')) {
        const label = owner.get(c.fingerprint);
        if (label) return label;
      }
      return null;
    };
  }

  /** Captured requests linked to a finding as proof of concept, oldest first. */
  async evidence(programId: string, hypothesisId: string) {
    await this.finding(programId, hypothesisId);
    const rows = await this.prisma.findingEvidence.findMany({
      where: { programId, hypothesisId },
      orderBy: { createdAt: 'asc' },
      include: { exchange: { select: { id: true, method: true, url: true, status: true, startedAt: true, entry: true } } },
    });
    const who = await this.identityLabeller(programId);
    return rows.map((r) => ({
      id: r.id,
      role: r.role as EvidenceRole,
      caption: r.caption,
      createdAt: r.createdAt,
      exchange: { id: r.exchange.id, method: r.exchange.method, url: r.exchange.url, status: r.exchange.status, startedAt: r.exchange.startedAt },
      identity: who(r.exchange.entry as unknown as HarEntry),
    }));
  }

  /**
   * The proof view: the finding's baseline and proof side by side (the first
   * of each role, as linked). null until both are linked.
   */
  async proof(programId: string, hypothesisId: string): Promise<{ title: string; comparison: ProofComparison } | null> {
    const h = await this.finding(programId, hypothesisId);
    const rows = await this.prisma.findingEvidence.findMany({
      where: { programId, hypothesisId },
      orderBy: { createdAt: 'asc' },
      include: { exchange: { select: { entry: true } } },
    });
    const base = rows.find((r) => r.role === 'baseline');
    const proof = rows.find((r) => r.role === 'proof');
    if (!base || !proof) return null;
    const who = await this.identityLabeller(programId);
    const input = (r: typeof base) => {
      const entry = r.exchange.entry as unknown as HarEntry;
      return { identity: who(entry), caption: r.caption, entry };
    };
    return { title: h.title, comparison: proofComparison(input(base), input(proof)) };
  }

  async proofSvg(programId: string, hypothesisId: string): Promise<string> {
    const p = await this.proof(programId, hypothesisId);
    if (!p) throw new NotFoundException('Link a baseline and a proof request first');
    return proofSvg(p.comparison, p.title);
  }

  async addEvidence(programId: string, hypothesisId: string, body: Record<string, unknown>) {
    await this.finding(programId, hypothesisId);
    const exchangeId = typeof body.exchangeId === 'string' ? body.exchangeId : '';
    const role = body.role;
    if (!EVIDENCE_ROLES.includes(role as EvidenceRole)) throw new BadRequestException(`role must be one of ${EVIDENCE_ROLES.join(', ')}`);
    const caption = typeof body.caption === 'string' && body.caption.trim() ? body.caption.trim().slice(0, 300) : null;
    const x = await this.prisma.exchange.findFirst({ where: { id: exchangeId, programId }, select: { id: true } });
    if (!x) throw new NotFoundException('Request not found in this program');
    if ((await this.prisma.findingEvidence.count({ where: { hypothesisId } })) >= MAX_EVIDENCE) throw new BadRequestException(`At most ${MAX_EVIDENCE} requests per finding`);
    const row = await this.prisma.findingEvidence.upsert({
      where: { hypothesisId_exchangeId: { hypothesisId, exchangeId } },
      create: { programId, hypothesisId, exchangeId, role: role as EvidenceRole, caption },
      update: { role: role as EvidenceRole, caption },
    });
    await this.audit.record({ action: 'finding.evidence-added', targetType: 'hypothesis', targetId: hypothesisId, detail: { programId, exchangeId, role: role as string } });
    return row;
  }

  async removeEvidence(programId: string, id: string) {
    const row = await this.prisma.findingEvidence.findFirst({ where: { id, programId } });
    if (!row) throw new NotFoundException('Evidence not found');
    await this.prisma.findingEvidence.delete({ where: { id } });
    await this.audit.record({ action: 'finding.evidence-removed', targetType: 'hypothesis', targetId: row.hypothesisId, detail: { programId, exchangeId: row.exchangeId } });
    return { ok: true };
  }

  /** The same request target captured from different named test users, paired with the first user's. */
  async userPairs(programId: string, endpointId: string) {
    const ep = await this.prisma.endpoint.findFirst({ where: { id: endpointId, programId }, select: { id: true } });
    if (!ep) throw new NotFoundException('Endpoint not found');
    const rows = await this.prisma.exchange.findMany({
      where: { programId, endpointId },
      orderBy: { startedAt: 'desc' },
      take: MAX_PAIR_ROWS,
      select: { id: true, method: true, url: true, status: true, startedAt: true, entry: true },
    });
    const who = await this.identityLabeller(programId);
    const input = rows.flatMap((r) => {
      const entry = r.entry as unknown as HarEntry;
      const identity = who(entry);
      if (!identity) return [];
      let target = r.url;
      try {
        const u = new URL(r.url);
        target = `${u.pathname}${u.search}`;
      } catch {
        // keep the URL
      }
      return [{ id: r.id, method: r.method, target, identity, status: r.status, at: r.startedAt, body: entry.response.content.text ?? '' }];
    });
    return userPairs(input).map((p) => ({ ...p, text: PAIR_TEXT[p.kind] }));
  }

  /**
   * Requests on this endpoint sent more than once to the same target (for
   * example resent from Caido Replay): the first one, then each repeat with
   * where it came from, who sent it and what differs from the first.
   */
  async repeats(programId: string, endpointId: string) {
    const ep = await this.prisma.endpoint.findFirst({ where: { id: endpointId, programId }, select: { id: true } });
    if (!ep) throw new NotFoundException('Endpoint not found');
    const rows = await this.prisma.exchange.findMany({
      where: { programId, endpointId },
      orderBy: { startedAt: 'asc' },
      take: MAX_PAIR_ROWS,
      select: REPEAT_SELECT,
    });
    return this.groupRepeats(programId, rows);
  }

  /**
   * Requests that came back changed or resent, across the program: per
   * endpoint, the first request is the baseline, and every later one that
   * is an exact resend, or arrived in a later import (a Caido sync, a Burp
   * or ZAP file) is listed with what was changed in the request and whether
   * the answer moved. Groups where an edit changed the answer come first.
   * `source` keeps only groups with a later request from that import kind.
   */
  async allRepeats(programId: string, source?: string) {
    if (!(await this.prisma.program.findUnique({ where: { id: programId }, select: { id: true } }))) throw new NotFoundException('Program not found');
    const rows = (
      await this.prisma.exchange.findMany({ where: { programId }, orderBy: { startedAt: 'desc' }, take: MAX_PAIR_ROWS, select: REPEAT_SELECT })
    ).reverse();
    const who = await this.identityLabeller(programId);
    const target = (url: string) => {
      try {
        const u = new URL(url);
        return `${u.pathname}${u.search}`;
      } catch {
        return url;
      }
    };
    const byEndpoint = new Map<string, RepeatRow[]>();
    for (const r of rows) {
      const k = `${r.endpointId} ${r.method}`;
      byEndpoint.set(k, [...(byEndpoint.get(k) ?? []), r]);
    }
    const out = [];
    for (const g of byEndpoint.values()) {
      if (g.length < 2) continue;
      const first = g[0]!;
      const fe = first.entry as unknown as HarEntry;
      const later = g.slice(1).filter((r) => r.importRunId !== first.importRunId || target(r.url) === target(first.url));
      if (later.length === 0) continue;
      const repeats = later.slice(-MAX_REPEATS).map((r) => {
        const e = r.entry as unknown as HarEntry;
        const size = e.response.content.text?.length ?? 0;
        return {
          id: r.id,
          at: r.startedAt,
          status: r.status,
          size,
          identity: who(e),
          source: r.importRun.adapter,
          target: target(r.url),
          changes: requestChanges(fe, e),
          answerChanged: r.status !== first.status || size !== (fe.response.content.text?.length ?? 0),
          differs: compareEvidence(fe, e),
        };
      });
      if (source && !repeats.some((r) => r.source === source)) continue;
      const hostOf = (() => { try { return new URL(first.url).host; } catch { return ''; } })();
      out.push({
        target: `${first.method} ${target(first.url)}`,
        endpointId: first.endpointId,
        host: hostOf,
        first: { id: first.id, at: first.startedAt, status: first.status, size: fe.response.content.text?.length ?? 0, identity: who(fe), source: first.importRun.adapter },
        repeats,
        interesting: repeats.some((r) => r.answerChanged && r.changes.length > 0),
      });
    }
    return out
      .sort((a, b) => Number(b.interesting) - Number(a.interesting) || b.repeats.at(-1)!.at.getTime() - a.repeats.at(-1)!.at.getTime())
      .slice(0, 100);
  }

  private async groupRepeats(programId: string, rows: RepeatRow[]) {
    const who = await this.identityLabeller(programId);
    const groups = new Map<string, RepeatRow[]>();
    for (const r of rows) {
      let target = r.url;
      try {
        const u = new URL(r.url);
        target = `${u.pathname}${u.search}`;
      } catch {
        // keep the URL
      }
      const k = `${r.endpointId} ${r.method} ${target}`;
      groups.set(k, [...(groups.get(k) ?? []), r]);
    }
    const item = (r: RepeatRow) => {
      const e = r.entry as unknown as HarEntry;
      return { id: r.id, at: r.startedAt, status: r.status, size: e.response.content.text?.length ?? 0, identity: who(e), source: r.importRun.adapter };
    };
    return [...groups.values()]
      .filter((g) => g.length > 1)
      .map((g) => {
        const first = g[0]!;
        return {
          target: `${first.method} ${(() => { try { const u = new URL(first.url); return `${u.pathname}${u.search}`; } catch { return first.url; } })()}`,
          endpointId: first.endpointId,
          host: (() => { try { return new URL(first.url).host; } catch { return ''; } })(),
          first: item(first),
          repeats: g.slice(1).slice(-MAX_REPEATS).map((r) => ({ ...item(r), differs: compareEvidence(first.entry as unknown as HarEntry, r.entry as unknown as HarEntry) })),
        };
      })
      .sort((a, b) => b.repeats.at(-1)!.at.getTime() - a.repeats.at(-1)!.at.getTime())
      .slice(0, MAX_REPEAT_GROUPS);
  }

  /**
   * What one test user did, in order: their requests (newest sessions last),
   * split where they paused for more than ten minutes, with the credentials
   * a response issued. "anonymous" means requests with no named credential.
   */
  async timeline(programId: string, identity: string) {
    if (!(await this.prisma.program.findUnique({ where: { id: programId }, select: { id: true } }))) throw new NotFoundException('Program not found');
    const rows = await this.prisma.exchange.findMany({
      where: { programId },
      orderBy: { startedAt: 'asc' },
      take: MAX_TIMELINE_SCAN,
      select: { id: true, endpointId: true, method: true, url: true, status: true, startedAt: true, entry: true },
    });
    const who = await this.identityLabeller(programId);
    const mine = rows.filter((r) => (who(r.entry as unknown as HarEntry) ?? 'anonymous') === identity).slice(-MAX_TIMELINE);
    const out: { session: number; id: string; endpointId: string; at: Date; method: string; path: string; status: number; issued: string[] }[] = [];
    let session = 0;
    let last: Date | null = null;
    for (const r of mine) {
      if (last && r.startedAt.getTime() - last.getTime() > SESSION_GAP_MS) session++;
      last = r.startedAt;
      let path = r.url;
      try {
        const u = new URL(r.url);
        path = `${u.pathname}${u.search}`;
      } catch {
        // keep the URL
      }
      const issued = credentialsOf(r.entry as unknown as HarEntry).filter((c) => c.use === 'issued').map((c) => `${c.kind}:${c.fingerprint}`);
      out.push({ session, id: r.id, endpointId: r.endpointId, at: r.startedAt, method: r.method, path, status: r.status, issued });
    }
    return out;
  }

  /** An unverified finding from one pair, with both requests linked as baseline and proof. You still confirm it by hand. */
  async findingFromPair(programId: string, endpointId: string, body: Record<string, unknown>) {
    const pair = (await this.userPairs(programId, endpointId)).find((p) => p.baseline.id === body.baselineId && p.other.id === body.proofId);
    if (!pair) throw new BadRequestException('That pair is not among this endpoint\'s users compared');
    const h = await this.prisma.hypothesis.create({
      data: {
        programId,
        endpointId,
        source: 'module',
        model: 'users-compared',
        title: `${pair.other.identity} ${pair.kind === 'same-response' ? 'got the same response as' : 'was also allowed on'} ${pair.baseline.identity}'s ${pair.target}`.slice(0, 200),
        rationale: pair.text,
        confidence: pair.kind === 'same-response' ? 0.6 : 0.35,
        verifySteps: [
          `Check that the object in ${pair.target} belongs to ${pair.baseline.identity} (created or listed by them).`,
          `Compare the two responses (endpoint → Requests → tick both → Compare).`,
          `Repeat the request as ${pair.other.identity} in your proxy to make sure it is reproducible, then confirm or refute.`,
        ],
      },
    });
    await this.prisma.findingEvidence.createMany({
      data: [
        { programId, hypothesisId: h.id, exchangeId: pair.baseline.id, role: 'baseline', caption: `${pair.baseline.identity}, the first user on this object` },
        { programId, hypothesisId: h.id, exchangeId: pair.other.id, role: 'proof', caption: `${pair.other.identity} on the same object` },
      ],
    });
    await this.audit.record({ action: 'finding.from-users-compared', targetType: 'hypothesis', targetId: h.id, detail: { programId, endpointId, kind: pair.kind } });
    return h;
  }

  /** The program's work journal, newest first; with endpointId, only notes about that endpoint. */
  async journal(programId: string, endpointId?: string) {
    return this.prisma.journalEntry.findMany({
      where: { programId, ...(endpointId && { endpointId }) },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
  }

  /** A note: what you tried, what you saw, what to do next. Masked like everything else. */
  async addNote(programId: string, body: Record<string, unknown>) {
    if (!(await this.prisma.program.findUnique({ where: { id: programId }, select: { id: true } }))) throw new NotFoundException('Program not found');
    const text = typeof body.text === 'string' ? body.text.trim().slice(0, 4000) : '';
    if (!text) throw new BadRequestException('Write the note');
    const endpointId = typeof body.endpointId === 'string' && body.endpointId ? body.endpointId : null;
    if (endpointId && !(await this.prisma.endpoint.findFirst({ where: { id: endpointId, programId }, select: { id: true } }))) throw new NotFoundException('Endpoint not found');
    return this.prisma.journalEntry.create({ data: { programId, endpointId, text: this.redactor.text(text) } });
  }

  async removeNote(programId: string, id: string) {
    const row = await this.prisma.journalEntry.findFirst({ where: { id, programId } });
    if (!row) throw new NotFoundException('Note not found');
    await this.prisma.journalEntry.delete({ where: { id } });
    return { ok: true };
  }

  async detach(programId: string, id: string) {
    const row = await this.prisma.attachment.findFirst({ where: { id, programId } });
    if (!row) throw new NotFoundException('Attachment not found');
    await this.prisma.attachment.delete({ where: { id } });
    await rm(join(this.dir(programId), row.id), { force: true });
    await this.audit.record({ action: 'finding.attachment-removed', targetType: 'hypothesis', targetId: row.hypothesisId, detail: { programId } });
    return { ok: true };
  }

  /* ---- Impact stories: findings the researcher put in order; labelled by evidence, never proposed ---- */

  private async programExists(programId: string) {
    if (!(await this.prisma.program.findUnique({ where: { id: programId }, select: { id: true } }))) throw new NotFoundException('Program not found');
  }

  private parseStory(body: Record<string, unknown>) {
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (title.length < 3 || title.length > 120) throw new BadRequestException('title: 3 to 120 characters');
    const summary = typeof body.summary === 'string' && body.summary.trim() ? this.redactor.text(body.summary.trim().slice(0, 2000)) : null;
    if (!Array.isArray(body.steps) || body.steps.length < 1 || body.steps.length > MAX_STORY_STEPS) throw new BadRequestException(`steps: 1 to ${MAX_STORY_STEPS} findings in order`);
    const steps = (body.steps as unknown[]).map((x) => {
      const o = (x ?? {}) as Record<string, unknown>;
      if (typeof o.hypothesisId !== 'string' || !o.hypothesisId) throw new BadRequestException('Each step needs a hypothesisId');
      const note = typeof o.note === 'string' ? this.redactor.text(o.note.trim().slice(0, 500)) : '';
      return { hypothesisId: o.hypothesisId, note };
    });
    if (new Set(steps.map((x) => x.hypothesisId)).size !== steps.length) throw new BadRequestException('A finding can appear only once in a story');
    return { title: this.redactor.text(title), summary, steps };
  }

  private async checkStorySteps(programId: string, steps: { hypothesisId: string }[]) {
    const hs = await this.prisma.hypothesis.findMany({ where: { programId, id: { in: steps.map((x) => x.hypothesisId) } }, select: { id: true, status: true } });
    if (hs.length !== steps.length) throw new NotFoundException('Every step must be a finding of this program');
    if (hs.some((h) => h.status === 'refuted')) throw new BadRequestException('A refuted finding cannot be a step');
  }

  async stories(programId: string) {
    await this.programExists(programId);
    const rows = await this.prisma.impactStory.findMany({ where: { programId }, orderBy: { createdAt: 'asc' } });
    const ids = [...new Set(rows.flatMap((r) => (r.steps as { hypothesisId: string }[]).map((x) => x.hypothesisId)))];
    const hs = await this.prisma.hypothesis.findMany({
      where: { programId, id: { in: ids } },
      select: { id: true, title: true, status: true, endpoint: { select: { method: true, host: true, pathTemplate: true } }, evidence: { where: { role: 'proof' }, select: { id: true } } },
    });
    const byId = new Map(hs.map((h) => [h.id, h]));
    return rows.map((r) => {
      const steps = (r.steps as { hypothesisId: string; note: string }[]).flatMap((x, i) => {
        const h = byId.get(x.hypothesisId);
        const evidence = h ? stepEvidence(h.status, h.evidence.length > 0) : null;
        if (!h || !evidence) return []; // deleted or refuted since: dropped from the story
        return [{ n: i + 1, hypothesisId: h.id, title: h.title, endpoint: `${h.endpoint.method} ${h.endpoint.host}${h.endpoint.pathTemplate}`, evidence, note: x.note }];
      }).map((x, i) => ({ ...x, n: i + 1 }));
      return { id: r.id, title: r.title, summary: r.summary, author: r.author, createdAt: r.createdAt, updatedAt: r.updatedAt, steps, verdict: storyVerdict(steps.map((x) => x.evidence)) };
    });
  }

  async saveStory(programId: string, id: string | null, body: Record<string, unknown>) {
    await this.programExists(programId);
    const data = this.parseStory(body ?? {});
    await this.checkStorySteps(programId, data.steps);
    if (id) {
      const prev = await this.prisma.impactStory.findFirst({ where: { id, programId }, select: { id: true } });
      if (!prev) throw new NotFoundException('Story not found');
      await this.prisma.impactStory.update({ where: { id }, data });
    } else {
      if ((await this.prisma.impactStory.count({ where: { programId } })) >= MAX_STORIES) throw new BadRequestException(`At most ${MAX_STORIES} stories per program`);
      id = (await this.prisma.impactStory.create({ data: { programId, ...data } })).id;
    }
    await this.audit.record({ action: 'story.saved', targetType: 'program', targetId: programId, detail: { id, steps: data.steps.length } });
    return (await this.stories(programId)).find((x) => x.id === id)!;
  }

  async removeStory(programId: string, id: string) {
    const prev = await this.prisma.impactStory.findFirst({ where: { id, programId }, select: { id: true } });
    if (!prev) throw new NotFoundException('Story not found');
    await this.prisma.impactStory.delete({ where: { id } });
    await this.audit.record({ action: 'story.removed', targetType: 'program', targetId: programId, detail: { id } });
    return { ok: true };
  }


  /**
   * Retest: for each confirmed finding with a captured proof, the newest later
   * capture of the same request with the same credential, judged against the
   * proof. ScopeLace sends nothing; the request comes back from your proxy.
   */
  async retest(programId: string) {
    await this.programExists(programId);
    const hs = await this.prisma.hypothesis.findMany({
      where: { programId, status: 'confirmed' },
      orderBy: { decidedAt: 'asc' },
      include: { endpoint: { select: { method: true, host: true, pathTemplate: true } }, evidence: { include: { exchange: { select: { id: true, endpointId: true, startedAt: true, entry: true } } } } },
    });
    const out = [];
    for (const h of hs) {
      const base = { findingId: h.id, title: h.title, severity: h.severity, endpoint: `${h.endpoint.method} ${h.endpoint.host}${h.endpoint.pathTemplate}` };
      const proof = h.evidence.find((e) => e.role === 'proof');
      if (!proof) {
        out.push({ ...base, verdict: 'no-proof' as const, reason: 'No captured proof request is linked, so there is nothing to compare a retest with.', retestedAt: null, exchangeId: null });
        continue;
      }
      const baseline = h.evidence.find((e) => e.role === 'baseline');
      const later = await this.prisma.exchange.findMany({
        where: { programId, endpointId: proof.exchange.endpointId, startedAt: { gt: proof.exchange.startedAt } },
        orderBy: { startedAt: 'desc' },
        take: 500,
        select: { id: true, entry: true },
      });
      const proofEntry = proof.exchange.entry as unknown as HarEntry;
      const byEntry = new Map(later.map((x) => [x.entry as unknown as HarEntry, x.id]));
      const hit = latestRetest(proofEntry, [...byEntry.keys()]);
      const r = retestVerdict(proofEntry, baseline ? (baseline.exchange.entry as unknown as HarEntry) : null, hit);
      out.push({ ...base, verdict: r.verdict, reason: r.reason, retestedAt: hit?.startedDateTime ?? null, exchangeId: hit ? (byEntry.get(hit) ?? null) : null });
    }
    const counts = { fixed: 0, open: 0, changed: 0, 'not-retested': 0, 'no-proof': 0 } as Record<string, number>;
    for (const x of out) counts[x.verdict] = (counts[x.verdict] ?? 0) + 1;
    return { findings: out, counts };
  }


  /**
   * The defect lifecycle after confirmation: fixed by dev (in a build),
   * verified by a retest, or reopened with what happens now. Each step is
   * also written as a comment, so the finding keeps its history.
   */
  async setDefect(programId: string, id: string, body: Record<string, unknown>, me: string | null) {
    const h = await this.finding(programId, id);
    if (h.status !== 'confirmed') throw new BadRequestException('Only a confirmed defect can be marked fixed, verified or reopened');
    const text = (k: string, max: number) => {
      const v = body[k];
      if (v === undefined || v === null || v === '') return null;
      if (typeof v !== 'string') throw new BadRequestException(`${k} must be text`);
      return this.redactor.text(v.trim().slice(0, max)) || null;
    };
    const build = text('build', 120);
    const note = text('note', 2000);
    const now = new Date();
    const state = (h.defectState ?? 'open') as DefectState;
    let data: Prisma.HypothesisUpdateInput;
    let line: string;
    switch (body.action) {
      case 'fixed':
        if (state === 'verified') throw new BadRequestException('Already verified fixed; reopen it first');
        data = { defectState: 'fixed', fixedIn: build, fixedAt: now };
        line = `Marked fixed${build ? ` in ${build}` : ''}: ready for retest.`;
        break;
      case 'verify':
        if (state === 'verified') throw new BadRequestException('Already verified');
        data = { defectState: 'verified', verifiedIn: build, verifiedAt: now };
        line = `Retest passed${build ? ` on ${build}` : ''}: verified fixed.`;
        break;
      case 'reopen': {
        const actual = text('actual', 4000);
        if (state === 'open') throw new BadRequestException('It is still open: reopen a defect that was marked fixed or verified');
        data = { defectState: 'reopened', reopenCount: { increment: 1 }, verifiedAt: null, verifiedIn: null, ...(actual && { actual }) };
        line = `Reopened${build ? ` on ${build}` : ''}${actual ? `: ${actual}` : ''}.`;
        break;
      }
      default:
        throw new BadRequestException('action must be fixed, verify or reopen');
    }
    const row = await this.prisma.hypothesis.update({ where: { id }, data });
    await this.prisma.findingComment.create({ data: { programId, hypothesisId: id, author: me, text: `${line}${note ? ` ${note}` : ''}` } });
    await this.audit.record({ action: `defect.${String(body.action)}`, targetType: 'hypothesis', targetId: id, detail: { programId, build, from: state, to: row.defectState } });
    return row;
  }

  /**
   * Defects waiting for a retest (marked fixed), then reopened and open
   * ones, each with its steps, expected and actual result, the captured
   * proof to send again from your proxy, and what the last retest showed.
   */
  async retestQueue(programId: string) {
    const auto = new Map((await this.retest(programId)).findings.map((f) => [f.findingId, f]));
    const hs = await this.prisma.hypothesis.findMany({
      where: { programId, status: 'confirmed' },
      orderBy: [{ fixedAt: 'asc' }, { decidedAt: 'asc' }],
      include: { endpoint: { select: { id: true, method: true, host: true, pathTemplate: true } }, evidence: { where: { role: 'proof' }, select: { exchangeId: true }, take: 1 }, testCases: { select: { id: true, number: true, title: true } } },
    });
    const ORDER = ['fixed', 'reopened', 'open', 'verified'];
    const r = (x: string | null) => (x ? this.redactor.text(x) : x);
    const rows = hs.map((h) => {
      const a = auto.get(h.id);
      return {
        id: h.id, title: r(h.title)!, severity: h.severity, state: (h.defectState ?? 'open') as DefectState,
        endpoint: { id: h.endpoint.id, label: r(`${h.endpoint.method} ${h.endpoint.host}${h.endpoint.pathTemplate}`)! },
        steps: (Array.isArray(h.verifySteps) ? (h.verifySteps as unknown[]) : []).map((x) => r(String(x))!),
        expected: r(h.expected), actual: r(h.actual),
        fixedIn: h.fixedIn, fixedAt: h.fixedAt, verifiedIn: h.verifiedIn, verifiedAt: h.verifiedAt, reopenCount: h.reopenCount,
        proofExchangeId: h.evidence[0]?.exchangeId ?? null,
        retest: a ? { verdict: a.verdict, reason: a.reason, at: a.retestedAt, exchangeId: a.exchangeId } : null,
        cases: h.testCases.map((c) => ({ id: c.id, number: c.number, title: r(c.title)! })),
      };
    }).sort((x, y) => ORDER.indexOf(x.state) - ORDER.indexOf(y.state));
    const counts = { fixed: 0, reopened: 0, open: 0, verified: 0 } as Record<DefectState, number>;
    for (const x of rows) counts[x.state] += 1;
    return { rows, counts };
  }

  /* ---- Comments on findings: the team's discussion, with authors ---- */

  async comments(programId: string, hypothesisId: string) {
    await this.finding(programId, hypothesisId);
    return this.prisma.findingComment.findMany({ where: { programId, hypothesisId }, orderBy: { createdAt: 'asc' } });
  }

  /** Every comment of the program with its finding, newest first (the Notes page). */
  async allComments(programId: string) {
    await this.programExists(programId);
    const rows = await this.prisma.findingComment.findMany({ where: { programId }, orderBy: { createdAt: 'desc' }, take: 500, include: { hypothesis: { select: { id: true, title: true, status: true } } } });
    return rows.map((c) => ({ id: c.id, author: c.author, text: c.text, createdAt: c.createdAt, finding: c.hypothesis }));
  }

  async addComment(programId: string, hypothesisId: string, text: unknown, author: string | null) {
    await this.finding(programId, hypothesisId);
    if (typeof text !== 'string' || !text.trim()) throw new BadRequestException('text: the comment');
    if ((await this.prisma.findingComment.count({ where: { hypothesisId } })) >= MAX_COMMENTS) throw new BadRequestException(`At most ${MAX_COMMENTS} comments per finding`);
    return this.prisma.findingComment.create({ data: { programId, hypothesisId, author, text: this.redactor.text(text.trim().slice(0, 4000)) } });
  }

  /** Only your own comments (or ones from before a team name was set) can be removed here. */
  async removeComment(programId: string, id: string, me: string | null) {
    const c = await this.prisma.findingComment.findFirst({ where: { id, programId } });
    if (!c) throw new NotFoundException('Comment not found');
    if (c.author && c.author !== me) throw new BadRequestException(`This is ${c.author}'s comment`);
    await this.prisma.findingComment.delete({ where: { id } });
    return { ok: true };
  }

}

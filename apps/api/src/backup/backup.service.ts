import { sessionValuesFile } from '../open-in/session-values';
import { testAccountsFile } from '../open-in/test-accounts';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, scrypt } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gunzipSync, gzipSync } from 'node:zlib';
import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { parseProgram, type Redactor } from '@scopelace/core';
import { REDACTOR } from '../common/redactor.provider';
import { AuditService } from '../audit/audit.service';
import { APP_CONFIG, type AppConfig } from '../config';
import { FindingsService } from '../findings/findings.service';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';
import { VERSION } from '../version';

/*
 * Encrypted program backups. File layout:
 *   "SLBK1" | salt (16) | iv (12) | GCM tag (16) | AES-256-GCM(gzip(JSON))
 * The key is scrypt(passphrase, salt). Without the passphrase the file is
 * unreadable; a wrong passphrase or a changed byte fails the GCM check.
 */

const MAGIC = Buffer.from('SLBK1');
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const derive = promisify(scrypt) as (pw: string, salt: Buffer, len: number, opts: typeof SCRYPT) => Promise<Buffer>;
const MIN_PASSPHRASE = 12;

export async function encryptBackup(json: unknown, passphrase: string): Promise<Buffer> {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await derive(passphrase, salt, 32, SCRYPT);
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(MAGIC);
  const body = Buffer.concat([c.update(gzipSync(Buffer.from(JSON.stringify(json)))), c.final()]);
  return Buffer.concat([MAGIC, salt, iv, c.getAuthTag(), body]);
}

export async function decryptBackup(buf: Buffer, passphrase: string): Promise<unknown> {
  const magic = buf.subarray(0, 5);
  if (buf.length < 50 || !magic.equals(MAGIC)) throw new BadRequestException('This is not a ScopeLace backup file');
  const salt = buf.subarray(5, 21);
  const iv = buf.subarray(21, 33);
  const tag = buf.subarray(33, 49);
  const key = await derive(passphrase, salt, 32, SCRYPT);
  try {
    const d = createDecipheriv('aes-256-gcm', key, iv);
    d.setAAD(magic);
    d.setAuthTag(tag);
    return JSON.parse(gunzipSync(Buffer.concat([d.update(buf.subarray(49)), d.final()])).toString('utf8'));
  } catch {
    throw new BadRequestException('Wrong passphrase, or the file was changed');
  }
}

type Row = Record<string, unknown>;
const isBackup = (doc: BackupDoc | undefined): doc is BackupDoc => !!doc && doc.format === 'scopelace-backup' && doc.version === 1;

export interface BackupDoc {
  format: 'scopelace-backup';
  version: 1;
  app: string;
  /** Who made the file, when it was exported to share with a teammate. */
  author?: string;
  createdAt: string;
  program: Row;
  tables: Record<string, Row[]>;
  files: Record<string, string>;
}

/** Tables copied, in the order they can be recreated. Jobs, operations, notifications and sync state are left out. */
const TABLES = ['importRun', 'endpoint', 'exchange', 'declaredEndpoint', 'hypothesis', 'lead', 'coverageItem', 'identity', 'endpointReview', 'attachment', 'findingEvidence', 'journalEntry', 'impactStory', 'findingComment', 'watchRule', 'submission', 'goal', 'goalLink', 'contractReview', 'checkMute', 'testCase', 'testRun', 'releaseGate', 'roleCheck'] as const;
type Table = (typeof TABLES)[number];
const NULLABLE_JSON: Partial<Record<Table, string[]>> = { declaredEndpoint: ['contract'], hypothesis: ['grounding'], testRun: ['defects', 'gate'] };

@Injectable()
export class BackupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
    private readonly audit: AuditService,
    private readonly findings: FindingsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(REDACTOR) private readonly redactor: Redactor,
  ) {}

  /**
   * What a backup or shared file of this program holds, before it leaves the
   * computer: rows per kind, the attached files (stored as they were added,
   * not redacted), and any text where the redactor would still mask
   * something now (a secret that got through, for example typed into a note
   * before a pattern existed). Values are never shown, only where.
   */
  async preview(programId: string) {
    const { doc } = await this.snapshot(programId);
    const counts = Object.fromEntries(Object.entries(doc.tables).map(([k, v]) => [k, v.length]));
    const attachments = (doc.tables.attachment ?? []).map((a) => ({ name: String(a.name ?? ''), mime: String(a.mime ?? ''), bytes: Number(a.bytes ?? 0) || Math.floor(((doc.files[a.id as string] ?? '').length * 3) / 4) }));
    const residual: { table: string; field: string; kinds: string[] }[] = [];
    let budget = 30 * 1024 * 1024;
    const scan = (table: string, field: string, value: unknown) => {
      if (residual.length >= 20 || budget <= 0) return;
      const text = typeof value === 'string' ? value : value && typeof value === 'object' ? JSON.stringify(value) : null;
      if (!text) return;
      budget -= text.length;
      const masked = this.redactor.text(text);
      if (masked === text) return;
      const kinds = [...new Set([...masked.matchAll(/\[REDACTED:([a-z-]+)(?::[0-9a-f]{8})?\]/g)].map((m) => m[1]!))].filter((k) => !text.includes(`[REDACTED:${k}`));
      if (kinds.length) residual.push({ table, field, kinds });
    };
    const SKIP = new Set(['id', 'programId', 'endpointId', 'hypothesisId', 'exchangeId', 'importRunId', 'dedupeKey', 'fileSha256', 'createdAt', 'updatedAt', 'startedAt', 'decidedAt', 'firstSeenAt', 'lastSeenAt']);
    for (const [table, rows] of Object.entries(doc.tables)) for (const r of rows) for (const [field, v] of Object.entries(r)) if (!SKIP.has(field)) scan(table, field, v);
    return { counts, attachments, residual, complete: budget > 0 };
  }

  private passphrase(p: unknown): string {
    if (typeof p !== 'string' || p.length < MIN_PASSPHRASE) throw new BadRequestException(`The backup passphrase must be at least ${MIN_PASSPHRASE} characters`);
    return p;
  }

  /** Checks a team or share handle: letters, digits, spaces, . _ - @. */
  handle(author: unknown): string | undefined {
    const handle = typeof author === 'string' && author.trim() ? author.trim().slice(0, 40) : undefined;
    if (handle && !/^[\w .@-]{1,40}$/.test(handle)) throw new BadRequestException('Your handle: letters, digits, spaces, . _ - @');
    return handle;
  }

  /**
   * Everything a backup holds, unencrypted, plus a hash of its content (not
   * of when it was made), so the team folder writes a new file only when the
   * work changed.
   */
  async snapshot(programId: string, handle?: string): Promise<{ doc: BackupDoc; hash: string }> {
    await this.programs.get(programId);
    const program = (await this.prisma.program.findUnique({ where: { id: programId } })) as Row;
    const where = { where: { programId }, orderBy: { id: 'asc' } };
    const tables: Record<string, Row[]> = {};
    for (const t of TABLES) {
      // Each delegate has findMany; the union of their types is too wide to call directly.
      tables[t] = (await (this.prisma[t] as unknown as { findMany: (a: unknown) => Promise<Row[]> }).findMany(t === 'coverageItem' ? { where: { programId }, orderBy: { itemId: 'asc' } } : t === 'endpointReview' ? { where: { programId }, orderBy: { endpointId: 'asc' } } : t === 'releaseGate' ? { where: { programId } } : where)).map((r) => ({ ...r }));
    }
    // Payouts and submission states are yours: a file for a teammate leaves them out.
    if (handle) delete tables.submission;
    const files: Record<string, string> = {};
    for (const a of tables.attachment ?? []) {
      const data = await this.findings.readRaw(programId, a.id as string);
      if (data) files[a.id as string] = data.toString('base64');
    }
    const hash = createHash('sha256').update(JSON.stringify({ program, tables, files, handle: handle ?? null })).digest('hex');
    const doc: BackupDoc = { format: 'scopelace-backup', version: 1, app: VERSION, createdAt: new Date().toISOString(), ...(handle && { author: handle }), program, tables, files };
    return { doc, hash };
  }

  async encrypt(doc: BackupDoc, passphrase: unknown): Promise<Buffer> {
    return encryptBackup(doc, this.passphrase(passphrase));
  }

  async backup(programId: string, passphrase: unknown, author?: unknown): Promise<{ file: Buffer; name: string }> {
    const pw = this.passphrase(passphrase);
    const handle = this.handle(author);
    const { doc } = await this.snapshot(programId, handle);
    const file = await encryptBackup(doc, pw);
    await this.audit.record({ action: 'program.backup', targetType: 'program', targetId: programId, detail: { bytes: file.length, rows: Object.fromEntries(Object.entries(doc.tables).map(([k, v]) => [k, v.length])) } });
    return { file, name: `${programId}${handle ? `-${handle.replace(/[^\w-]+/g, '_')}` : ''}-${doc.createdAt.slice(0, 10)}.slbackup` };
  }

  /**
   * Recreates a program from a backup, with fresh row IDs so it can sit next
   * to the original. `newId` renames it; an existing program ID is refused.
   */
  async restore(buf: Buffer, passphrase: unknown, newId?: unknown) {
    const pw = this.passphrase(passphrase);
    const doc = (await decryptBackup(buf, pw)) as BackupDoc;
    if (!isBackup(doc)) throw new BadRequestException('Unsupported backup version');
    const scope = parseProgram(doc.program.scope);
    const id = typeof newId === 'string' && newId ? newId : scope.id;
    if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(id)) throw new BadRequestException('Program id must be lowercase letters, digits and dashes');
    if (await this.prisma.program.findUnique({ where: { id } })) throw new ConflictException(`Program "${id}" already exists; restore it under another id`);
    const ids = new Map<string, string>();
    const remap = (v: unknown) => {
      if (typeof v !== 'string') return v;
      if (!ids.has(v)) ids.set(v, `r${randomUUID().replace(/-/g, '').slice(0, 24)}`);
      return ids.get(v)!;
    };
    const FK = ['importRunId', 'endpointId', 'hypothesisId', 'exchangeId', 'goalId'];
    const fix = (t: Table, r: Row): Row => {
      const out: Row = { ...r, programId: id };
      if (t !== 'coverageItem' && t !== 'endpointReview') out.id = remap(r.id);
      for (const k of FK) if (k in r && r[k] !== null) out[k] = remap(r[k]);
      if (t === 'hypothesis') out.aiJobId = null;
      // A story points at findings inside its steps.
      if (t === 'impactStory') out.steps = ((r.steps as { hypothesisId: string; note: string }[]) ?? []).map((x) => ({ ...x, hypothesisId: remap(x.hypothesisId) }));
      // A test run names its endpoints inside its saved results.
      if (t === 'testRun') {
        out.results = ((r.results as Row[]) ?? []).map((x) => ({ ...x, endpointId: x.endpointId ? remap(x.endpointId) : null }));
        // A run's case rows carry the case id in endpointId.
        out.cases = r.cases ? (r.cases as Row[]).map((x) => ({ ...x, endpointId: x.endpointId ? remap(x.endpointId) : null })) : Prisma.DbNull;
      }
      if (t === 'releaseGate') delete out.id;
      for (const k of NULLABLE_JSON[t] ?? []) if (r[k] === null) out[k] = Prisma.DbNull;
      return out;
    };
    // A copy restored next to its original gets a name of its own, so the program menu does not list two of the same.
    const original = String(doc.program.name ?? scope.name);
    const taken = await this.prisma.program.findFirst({ where: { name: original }, select: { id: true } });
    const name = taken ? `${original} (restored)` : original;
    const program: Row = { ...doc.program, name, scope: { ...(doc.program.scope as Row), id, name }, id };
    const counts: Record<string, number> = {};
    await this.prisma.$transaction(
      async (tx) => {
        await tx.program.create({ data: { id, name: program.name as string, scope: program.scope as Prisma.InputJsonValue, ...(program.answerKey ? { answerKey: program.answerKey as Prisma.InputJsonValue } : {}) } });
        for (const t of TABLES) {
          const rows = (doc.tables[t] ?? []).map((r) => fix(t, r));
          counts[t] = rows.length;
          const delegate = tx[t] as unknown as { createMany: (a: unknown) => Promise<unknown> };
          for (let i = 0; i < rows.length; i += 500) await delegate.createMany({ data: rows.slice(i, i + 500) });
        }
      },
      { timeout: 120_000 },
    );
    for (const [oldId, b64] of Object.entries(doc.files ?? {})) {
      const nid = ids.get(oldId);
      if (nid) await this.findings.writeRaw(id, nid, Buffer.from(b64, 'base64'));
    }
    await this.audit.record({ action: 'program.restored', targetType: 'program', targetId: id, detail: { from: scope.id, backupApp: doc.app, rows: counts } });
    return { id, rows: counts };
  }

  /**
   * Merges a teammate's file into this program: what is already here is kept
   * and not duplicated (requests by their de-duplication key, endpoints by
   * method/host/path, findings by endpoint and title, leads by key), new work
   * is added with their handle, coverage and review states only move forward.
   * Everything in the file was redacted on the teammate's side, and stays so.
   */
  async merge(programId: string, buf: Buffer, passphrase: unknown, anyProgram: unknown) {
    const pw = this.passphrase(passphrase);
    await this.programs.get(programId);
    const doc = (await decryptBackup(buf, pw)) as BackupDoc;
    if (!isBackup(doc)) throw new BadRequestException('Unsupported file version');
    const from = String(doc.program?.id ?? '');
    if (from !== programId && anyProgram !== true && anyProgram !== 'true') {
      throw new BadRequestException(`This file is from program "${from}". Merge it into "${programId}" anyway only if both cover the same target.`);
    }
    const author = (doc.author ?? 'teammate').slice(0, 40);
    const T = (t: Table) => doc.tables[t] ?? [];
    const fresh = () => `m${randomUUID().replace(/-/g, '').slice(0, 24)}`;
    const counts: Record<string, { added: number; kept: number; updated?: number }> = {};
    const add = (t: string, added: boolean) => {
      counts[t] ??= { added: 0, kept: 0 };
      counts[t][added ? 'added' : 'kept'] += 1;
    };
    /** A row both sides have, brought up to date from the file. */
    const updated = (t: string) => {
      counts[t] ??= { added: 0, kept: 0 };
      counts[t].updated = (counts[t].updated ?? 0) + 1;
    };
    const union = (a: unknown, b: unknown) => [...new Set([...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])])];
    const map = { run: new Map<string, string>(), ep: new Map<string, string>(), ex: new Map<string, string>(), hyp: new Map<string, string>(), att: new Map<string, string>() };
    const newHyp = new Set<string>();

    const newRules: string[] = [];
    await this.prisma.$transaction(
      async (tx) => {
        // Endpoints already here gain hits only for the requests this merge adds (merging the same file again changes nothing).
        const keptEndpoints = new Set<string>();
        for (const r of T('endpoint')) {
          const key = { programId, method: r.method as string, host: r.host as string, pathTemplate: r.pathTemplate as string };
          const prev = await tx.endpoint.findUnique({ where: { programId_method_host_pathTemplate: key } });
          if (prev) {
            map.ep.set(r.id as string, prev.id);
            keptEndpoints.add(prev.id);
            await tx.endpoint.update({
              where: { id: prev.id },
              data: {
                firstSeenAt: new Date(r.firstSeenAt as string) < prev.firstSeenAt ? new Date(r.firstSeenAt as string) : prev.firstSeenAt,
                lastSeenAt: new Date(r.lastSeenAt as string) > prev.lastSeenAt ? new Date(r.lastSeenAt as string) : prev.lastSeenAt,
                statuses: union(prev.statuses, r.statuses) as Prisma.InputJsonValue,
                queryParams: union(prev.queryParams, r.queryParams) as Prisma.InputJsonValue,
                bodyParams: union(prev.bodyParams, r.bodyParams) as Prisma.InputJsonValue,
              },
            });
            add('endpoint', false);
          } else {
            const id = fresh();
            map.ep.set(r.id as string, id);
            await tx.endpoint.create({ data: { ...(r as Prisma.EndpointUncheckedCreateInput), id, programId } });
            add('endpoint', true);
          }
        }
        const have = new Map((await tx.exchange.findMany({ where: { programId }, select: { id: true, dedupeKey: true } })).map((x) => [x.dedupeKey, x.id]));
        const exRows: Row[] = [];
        for (const r of T('exchange')) {
          const existing = have.get(r.dedupeKey as string);
          if (existing) {
            map.ex.set(r.id as string, existing);
            add('exchange', false);
            continue;
          }
          const id = fresh();
          map.ex.set(r.id as string, id);
          exRows.push({ ...r, id, programId, endpointId: map.ep.get(r.endpointId as string), importRunId: r.importRunId });
          add('exchange', true);
        }
        // Import runs come along only when at least one of their requests is new here.
        const neededRuns = new Set(exRows.map((x) => x.importRunId as string));
        for (const r of T('importRun')) {
          if (!neededRuns.has(r.id as string)) continue;
          const id = fresh();
          map.run.set(r.id as string, id);
          await tx.importRun.create({ data: { ...(r as Prisma.ImportRunUncheckedCreateInput), id, programId, fileName: `${String(r.fileName ?? '').slice(0, 200)} (from ${author})`, refused: (r.refused ?? Prisma.DbNull) as Prisma.InputJsonValue } });
          add('importRun', true);
        }
        for (const x of exRows) x.importRunId = map.run.get(x.importRunId as string);
        for (let i = 0; i < exRows.length; i += 500) await tx.exchange.createMany({ data: exRows.slice(i, i + 500) as Prisma.ExchangeCreateManyInput[] });
        const newHits = new Map<string, number>();
        for (const x of exRows) if (keptEndpoints.has(x.endpointId as string)) newHits.set(x.endpointId as string, (newHits.get(x.endpointId as string) ?? 0) + 1);
        for (const [id, n] of newHits) await tx.endpoint.update({ where: { id }, data: { hitCount: { increment: n } } });
        const declared = new Set((await tx.declaredEndpoint.findMany({ where: { programId }, select: { host: true, key: true } })).map((d) => `${d.host} ${d.key}`));
        for (const r of T('declaredEndpoint')) {
          const k = `${r.host as string} ${r.key as string}`;
          if (declared.has(k)) { add('declaredEndpoint', false); continue; }
          declared.add(k);
          await tx.declaredEndpoint.create({ data: { ...(r as Prisma.DeclaredEndpointUncheckedCreateInput), id: fresh(), programId, contract: r.contract === null || r.contract === undefined ? Prisma.DbNull : (r.contract as Prisma.InputJsonValue) } });
          add('declaredEndpoint', true);
        }
        for (const r of T('hypothesis')) {
          const endpointId = map.ep.get(r.endpointId as string);
          if (!endpointId) continue;
          const prev = await tx.hypothesis.findFirst({ where: { programId, endpointId, title: r.title as string }, select: { id: true, assignedAt: true } });
          if (prev) {
            map.hyp.set(r.id as string, prev.id);
            // Both have it: a newer assignment in the file wins.
            const assigned = r.assignedAt ? new Date(r.assignedAt as string) : null;
            if (assigned && (!prev.assignedAt || assigned > prev.assignedAt)) {
              await tx.hypothesis.update({ where: { id: prev.id }, data: { assignee: (r.assignee as string | null) ?? null, assignedAt: assigned } });
              updated('hypothesis');
            } else add('hypothesis', false);
            continue;
          }
          const id = fresh();
          map.hyp.set(r.id as string, id);
          newHyp.add(id);
          await tx.hypothesis.create({ data: { ...(r as Prisma.HypothesisUncheckedCreateInput), id, programId, endpointId, aiJobId: null, author: (r.author as string | null) ?? author, grounding: r.grounding === null || r.grounding === undefined ? Prisma.DbNull : (r.grounding as Prisma.InputJsonValue) } });
          add('hypothesis', true);
        }
        const leadKeys = new Set((await tx.lead.findMany({ where: { programId }, select: { dedupeKey: true } })).map((l) => l.dedupeKey));
        for (const r of T('lead')) {
          if (leadKeys.has(r.dedupeKey as string)) { add('lead', false); continue; }
          leadKeys.add(r.dedupeKey as string);
          await tx.lead.create({ data: { ...(r as Prisma.LeadUncheckedCreateInput), id: fresh(), programId } });
          add('lead', true);
        }
        const rank: Record<string, number> = { todo: 0, doing: 1, na: 2, done: 2, untested: 0, testing: 1, skip: 1, tested: 2 };
        for (const r of T('coverageItem')) {
          const prev = await tx.coverageItem.findUnique({ where: { programId_itemId: { programId, itemId: r.itemId as string } } });
          if (prev && (rank[prev.status] ?? 0) >= (rank[r.status as string] ?? 0)) { add('coverageItem', false); continue; }
          await tx.coverageItem.upsert({ where: { programId_itemId: { programId, itemId: r.itemId as string } }, create: { programId, itemId: r.itemId as string, status: r.status as string, note: (r.note as string | null) ?? null }, update: { status: r.status as string, ...(r.note ? { note: r.note as string } : {}) } });
          add('coverageItem', true);
        }
        for (const r of T('identity')) {
          const prev = await tx.identity.findUnique({ where: { programId_label: { programId, label: r.label as string } } });
          if (prev) {
            await tx.identity.update({ where: { id: prev.id }, data: { fingerprints: union(prev.fingerprints, r.fingerprints) as Prisma.InputJsonValue } });
            add('identity', false);
          } else {
            await tx.identity.create({ data: { ...(r as Prisma.IdentityUncheckedCreateInput), id: fresh(), programId } });
            add('identity', true);
          }
        }
        for (const r of T('endpointReview')) {
          const endpointId = map.ep.get(r.endpointId as string);
          if (!endpointId) continue;
          const prev = await tx.endpointReview.findUnique({ where: { endpointId } });
          // Status only moves forward; a claim or release follows the newest one.
          const statusForward = !prev || (rank[prev.status] ?? 0) < (rank[r.status as string] ?? 0);
          const theirClaimAt = r.claimedAt ? new Date(r.claimedAt as string) : null;
          const claimNewer = theirClaimAt !== null && (!prev?.claimedAt || theirClaimAt > prev.claimedAt);
          if (!statusForward && !claimNewer) { add('endpointReview', false); continue; }
          const claim = claimNewer ? { claimedBy: (r.claimedBy as string | null) ?? null, claimedAt: theirClaimAt } : {};
          await tx.endpointReview.upsert({
            where: { endpointId },
            // Who set it travels with the status; files from before team names say who sent them.
            create: { programId, endpointId, status: r.status as string, note: (r.note as string | null) ?? null, reviewedBy: (r.reviewedBy as string | null) ?? author, ...claim },
            update: { ...(statusForward && { status: r.status as string, reviewedBy: (r.reviewedBy as string | null) ?? author }), ...claim },
          });
          add('endpointReview', true);
        }
        // Coverage by role: one result per endpoint, role and environment; the newer one wins.
        for (const r of T('roleCheck')) {
          const endpointId = map.ep.get(r.endpointId as string);
          if (!endpointId) continue;
          const key = { endpointId, role: r.role as string, environment: (r.environment as string) ?? '' };
          const prev = await tx.roleCheck.findUnique({ where: { endpointId_role_environment: key } });
          const theirs = new Date(r.updatedAt as string);
          if (prev && prev.updatedAt >= theirs) { add('roleCheck', false); continue; }
          const data = { status: r.status as string, note: (r.note as string | null) ?? null, recordedBy: (r.recordedBy as string | null) ?? author ?? null, updatedAt: theirs };
          await tx.roleCheck.upsert({ where: { endpointId_role_environment: key }, create: { id: fresh(), programId, ...key, ...data }, update: data });
          add('roleCheck', true);
        }
        for (const r of T('attachment')) {
          const hypothesisId = map.hyp.get(r.hypothesisId as string);
          if (!hypothesisId || !newHyp.has(hypothesisId)) continue;
          const id = fresh();
          map.att.set(r.id as string, id);
          await tx.attachment.create({ data: { ...(r as Prisma.AttachmentUncheckedCreateInput), id, programId, hypothesisId } });
          add('attachment', true);
        }
        for (const r of T('findingEvidence')) {
          const hypothesisId = map.hyp.get(r.hypothesisId as string);
          const exchangeId = map.ex.get(r.exchangeId as string);
          if (!hypothesisId || !exchangeId || !newHyp.has(hypothesisId)) continue;
          await tx.findingEvidence.create({ data: { ...(r as Prisma.FindingEvidenceUncheckedCreateInput), id: fresh(), programId, hypothesisId, exchangeId } });
          add('findingEvidence', true);
        }
        for (const r of T('journalEntry')) {
          const endpointId = r.endpointId ? (map.ep.get(r.endpointId as string) ?? null) : null;
          if (await tx.journalEntry.findFirst({ where: { programId, text: r.text as string, createdAt: new Date(r.createdAt as string) }, select: { id: true } })) { add('journalEntry', false); continue; }
          await tx.journalEntry.create({ data: { id: fresh(), programId, endpointId, text: r.text as string, createdAt: new Date(r.createdAt as string), author: (r.author as string | null) ?? author } });
          add('journalEntry', true);
        }
        // Watch rules: a rule of the same name already here (yours, a pack's or a global one) is kept as it is.
        const ruleNames = new Set((await tx.watchRule.findMany({ where: { OR: [{ programId }, { programId: null }] }, select: { name: true } })).map((x) => x.name));
        for (const r of T('watchRule')) {
          if (ruleNames.has(r.name as string)) { add('watchRule', false); continue; }
          ruleNames.add(r.name as string);
          const ruleId = fresh();
          newRules.push(ruleId);
          await tx.watchRule.create({ data: { id: ruleId, programId, name: r.name as string, description: (r.description as string | null) ?? null, severity: (r.severity as string) ?? 'low', enabled: r.enabled !== false, definition: r.definition as Prisma.InputJsonValue, source: (r.source as string) ?? 'manual', prompt: (r.prompt as string | null) ?? null, author: (r.author as string | null) ?? author } });
          add('watchRule', true);
        }
        for (const r of T('findingComment')) {
          const hypothesisId = map.hyp.get(r.hypothesisId as string);
          if (!hypothesisId) continue;
          const createdAt = new Date(r.createdAt as string);
          const who = (r.author as string | null) ?? author;
          // Same finding, text and time is the same comment, whatever name it carries (one written before a team name was set has none).
          if (await tx.findingComment.findFirst({ where: { hypothesisId, text: r.text as string, createdAt }, select: { id: true } })) { add('findingComment', false); continue; }
          await tx.findingComment.create({ data: { id: fresh(), programId, hypothesisId, author: who, text: r.text as string, createdAt } });
          add('findingComment', true);
        }
        // Goals: the same title is the same goal; links follow the endpoints and findings mapped above.
        const goalIds = new Map<string, string>();
        for (const r of T('goal')) {
          const prev = await tx.goal.findFirst({ where: { programId, title: r.title as string }, select: { id: true } });
          if (prev) { goalIds.set(r.id as string, prev.id); add('goal', false); continue; }
          const id = fresh();
          await tx.goal.create({ data: { id, programId, title: r.title as string, why: (r.why as string | null) ?? null, status: (r.status as string) ?? 'open', author: (r.author as string | null) ?? author, createdAt: new Date(r.createdAt as string) } });
          goalIds.set(r.id as string, id);
          add('goal', true);
        }
        for (const r of T('goalLink')) {
          const goalId = goalIds.get(r.goalId as string);
          const endpointId = r.endpointId ? (map.ep.get(r.endpointId as string) ?? null) : null;
          const hypothesisId = r.hypothesisId ? (map.hyp.get(r.hypothesisId as string) ?? null) : null;
          if (!goalId || (!endpointId && !hypothesisId)) continue;
          if (await tx.goalLink.findFirst({ where: { goalId, endpointId, hypothesisId }, select: { id: true } })) { add('goalLink', false); continue; }
          await tx.goalLink.create({ data: { id: fresh(), programId, goalId, endpointId, hypothesisId } });
          add('goalLink', true);
        }
        // Contract decisions: keyed by operation, field and problem; an existing decision is kept.
        for (const r of T('contractReview')) {
          const key = { programId, opKey: r.opKey as string, at: r.at as string, problem: r.problem as string };
          if (await tx.contractReview.findFirst({ where: key, select: { id: true } })) { add('contractReview', false); continue; }
          await tx.contractReview.create({ data: { id: fresh(), ...key, state: r.state as string, note: (r.note as string | null) ?? null, author: (r.author as string | null) ?? author } });
          add('contractReview', true);
        }
        // Hidden checks: keyed by kind, host and check; an existing one is kept.
        for (const r of T('checkMute')) {
          const key = { programId, kind: r.kind as string, host: (r.host as string) ?? '', checkKey: (r.checkKey as string) ?? '' };
          if (await tx.checkMute.findFirst({ where: key, select: { id: true } })) { add('checkMute', false); continue; }
          await tx.checkMute.create({ data: { id: fresh(), ...key, reason: r.reason as string, note: (r.note as string | null) ?? null, author: (r.author as string | null) ?? author } });
          add('checkMute', true);
        }
        // Test cases: the same endpoint and title is the same case; new ones are numbered after ours.
        // On a case we both have, the newer result and the newer assignment win, so a tester's file
        // brings their results back to whoever planned the work, and a manager's file brings the plan.
        const caseIds = new Map<string, string>();
        let caseNo = ((await tx.testCase.aggregate({ where: { programId }, _max: { number: true } }))._max.number ?? 0);
        const when = (v: unknown) => (v ? new Date(v as string) : null);
        for (const r of T('testCase')) {
          const prev = await tx.testCase.findUnique({ where: { programId_key: { programId, key: r.key as string } }, select: { id: true, testedAt: true, assignedAt: true, hypothesisId: true } });
          if (prev) {
            caseIds.set(r.id as string, prev.id);
            const data: Prisma.TestCaseUncheckedUpdateInput = {};
            const tested = when(r.testedAt);
            if (tested && (!prev.testedAt || tested > prev.testedAt)) {
              Object.assign(data, { result: (r.result as string) ?? 'not-run', actual: (r.actual as string | null) ?? null, resultNote: (r.resultNote as string | null) ?? null, testedBy: (r.testedBy as string | null) ?? author, testedAt: tested });
              const hyp = r.hypothesisId ? map.hyp.get(r.hypothesisId as string) : undefined;
              if (hyp && !prev.hypothesisId) data.hypothesisId = hyp;
            }
            const assigned = when(r.assignedAt);
            if (assigned && (!prev.assignedAt || assigned > prev.assignedAt)) Object.assign(data, { assignee: (r.assignee as string | null) ?? null, assignedAt: assigned });
            if (Object.keys(data).length) { await tx.testCase.update({ where: { id: prev.id }, data }); updated('testCase'); } else add('testCase', false);
            continue;
          }
          const id = fresh();
          caseIds.set(r.id as string, id);
          caseNo += 1;
          await tx.testCase.create({
            data: {
              id, programId, key: r.key as string, number: caseNo, title: r.title as string, preconditions: (r.preconditions as string | null) ?? null, steps: (r.steps as Prisma.InputJsonValue) ?? [], expected: (r.expected as string | null) ?? null,
              tags: (r.tags as string) ?? '', endpointId: r.endpointId ? (map.ep.get(r.endpointId as string) ?? null) : null, externalId: (r.externalId as string | null) ?? null,
              result: (r.result as string) ?? 'not-run', actual: (r.actual as string | null) ?? null, resultNote: (r.resultNote as string | null) ?? null, testedBy: (r.testedBy as string | null) ?? null, testedAt: r.testedAt ? new Date(r.testedAt as string) : null,
              assignee: (r.assignee as string | null) ?? null, assignedAt: when(r.assignedAt),
              hypothesisId: r.hypothesisId ? (map.hyp.get(r.hypothesisId as string) ?? null) : null, author: (r.author as string | null) ?? author,
            },
          });
          add('testCase', true);
        }
        // Gate rules: ours are kept when we have them.
        for (const r of T('releaseGate')) {
          if (await tx.releaseGate.findUnique({ where: { programId }, select: { programId: true } })) { add('releaseGate', false); continue; }
          await tx.releaseGate.create({ data: { programId, rules: r.rules as Prisma.InputJsonValue } });
          add('releaseGate', true);
        }
        // Test runs: the same name saved at the same moment is the same run.
        for (const r of T('testRun')) {
          const key = { programId, name: r.name as string, createdAt: new Date(r.createdAt as string) };
          if (await tx.testRun.findFirst({ where: key, select: { id: true } })) { add('testRun', false); continue; }
          const results = ((r.results as Row[]) ?? []).map((x) => ({ ...x, endpointId: x.endpointId ? (map.ep.get(x.endpointId as string) ?? null) : null }));
          const cases = r.cases ? (r.cases as Row[]).map((x) => ({ ...x, endpointId: x.endpointId ? (caseIds.get(x.endpointId as string) ?? null) : null })) : null;
          const json = (v: unknown) => (v === null || v === undefined ? Prisma.DbNull : (v as Prisma.InputJsonValue));
          await tx.testRun.create({
            data: {
              id: fresh(), ...key, note: (r.note as string | null) ?? null, results: results as Prisma.InputJsonValue, author: (r.author as string | null) ?? author,
              suite: (r.suite as string | null) ?? null, cases: json(cases), defects: json(r.defects), gate: json(r.gate),
              decision: (r.decision as string | null) ?? null, signedBy: (r.signedBy as string | null) ?? null, signedAt: r.signedAt ? new Date(r.signedAt as string) : null, signNote: (r.signNote as string | null) ?? null,
            },
          });
          add('testRun', true);
        }
        for (const r of T('impactStory')) {
          const steps = ((r.steps as { hypothesisId: string; note: string }[]) ?? []).flatMap((x) => {
            const hypothesisId = map.hyp.get(x.hypothesisId);
            return hypothesisId ? [{ ...x, hypothesisId }] : [];
          });
          if (!steps.length || (await tx.impactStory.findFirst({ where: { programId, title: r.title as string }, select: { id: true } }))) { add('impactStory', false); continue; }
          await tx.impactStory.create({ data: { id: fresh(), programId, title: r.title as string, summary: (r.summary as string | null) ?? null, steps, author: (r.author as string | null) ?? author, createdAt: new Date(r.createdAt as string) } });
          add('impactStory', true);
        }
      },
      { timeout: 180_000 },
    );
    for (const [oldId, b64] of Object.entries(doc.files ?? {})) {
      const nid = map.att.get(oldId);
      if (nid) await this.findings.writeRaw(programId, nid, Buffer.from(b64, 'base64'));
    }
    await this.audit.record({ action: 'program.merged', targetType: 'program', targetId: programId, detail: { from, author, counts } });
    return { programId, author, from, counts, newRules };
  }

  /** Who contributed to this program: this install, and each teammate whose file was merged. */
  async contributors(programId: string) {
    await this.programs.get(programId);
    const [h, j, runs] = await Promise.all([
      this.prisma.hypothesis.groupBy({ by: ['author'], where: { programId }, _count: { _all: true } }),
      this.prisma.journalEntry.groupBy({ by: ['author'], where: { programId }, _count: { _all: true } }),
      this.prisma.auditEvent.findMany({ where: { action: 'program.merged', targetId: programId }, orderBy: { at: 'desc' }, take: 50 }).catch(() => []),
    ]);
    const people = new Map<string, { findings: number; notes: number }>();
    for (const g of h) people.set(g.author ?? '', { findings: g._count._all, notes: 0 });
    for (const g of j) people.set(g.author ?? '', { findings: people.get(g.author ?? '')?.findings ?? 0, notes: g._count._all });
    return {
      people: [...people.entries()].map(([handle, c]) => ({ handle: handle || null, ...c })).sort((a, b) => (a.handle === null ? -1 : b.handle === null ? 1 : a.handle.localeCompare(b.handle))),
      merges: runs.map((r) => ({ at: (r as { at: Date }).at, detail: (r as { detail: unknown }).detail })),
    };
  }

  /** Deletes a program and everything in it. The caller must type the program id; run a backup first. */
  async remove(programId: string, confirm: unknown) {
    await this.programs.get(programId);
    if (confirm !== programId) throw new BadRequestException('Type the program id to confirm');
    await this.prisma.program.delete({ where: { id: programId } });
    await rm(join(this.config.dataDir, 'attachments', programId), { recursive: true, force: true });
    await rm(testAccountsFile(this.config.dataDir, programId), { force: true });
    await rm(sessionValuesFile(this.config.dataDir, programId), { force: true });
    await this.audit.record({ action: 'program.deleted', targetType: 'program', targetId: programId });
    return { ok: true };
  }
}

import { createHash, randomBytes } from 'node:crypto';
import { BadRequestException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { ImportsService } from '../imports/imports.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';

const hash = (t: string) => createHash('sha256').update(t).digest('hex');
const MAX_TOKENS = 10;

/**
 * Ingest keys let the browser extension send what you browse in scope to one
 * program. The key is shown once and stored as a hash; everything sent goes
 * through the same import as a file: scope check, redaction, deduplication.
 */
/** Tools allowed to name themselves in X-ScopeLace-Source when pushing live traffic. */
export const INGEST_SOURCES = ['browser', 'burp', 'burp-repeater', 'caido-send', 'burp-send', 'zap-send', 'zap', 'zap-manual'] as const;

@Injectable()
export class IngestService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
    private readonly imports: ImportsService,
    private readonly audit: AuditService,
  ) {}

  async list(programId: string) {
    await this.programs.get(programId);
    return this.prisma.ingestToken.findMany({ where: { programId }, orderBy: { createdAt: 'desc' }, select: { id: true, label: true, prefix: true, kind: true, uses: true, lastUsedAt: true, createdAt: true } });
  }

  async create(programId: string, label: unknown, kind: unknown = 'ingest') {
    await this.programs.get(programId);
    if (kind !== 'ingest' && kind !== 'automation') throw new BadRequestException('kind must be "ingest" or "automation"');
    const name = typeof label === 'string' && label.trim() ? label.trim().slice(0, 60) : kind === 'automation' ? 'Command line' : 'Browser extension';
    if ((await this.prisma.ingestToken.count({ where: { programId } })) >= MAX_TOKENS) throw new BadRequestException(`At most ${MAX_TOKENS} keys per program; revoke an old one`);
    const token = `${kind === 'automation' ? 'slk' : 'sli'}_${randomBytes(24).toString('base64url')}`;
    const row = await this.prisma.ingestToken.create({ data: { programId, label: name, tokenHash: hash(token), prefix: token.slice(0, 10), kind } });
    await this.audit.record({ action: 'ingest.key-created', targetType: 'program', targetId: programId, detail: { label: name, prefix: row.prefix, kind } });
    return { id: row.id, label: row.label, prefix: row.prefix, kind: row.kind, token };
  }

  async revoke(programId: string, id: string) {
    const row = await this.prisma.ingestToken.findFirst({ where: { id, programId } });
    if (!row) throw new NotFoundException('Key not found');
    await this.prisma.ingestToken.delete({ where: { id } });
    await this.audit.record({ action: 'ingest.key-revoked', targetType: 'program', targetId: programId, detail: { prefix: row.prefix } });
    return { ok: true };
  }

  /** The ingest key's row (program and use counts); 401 for a wrong or missing key. */
  async keyRow(authorization: string | undefined) {
    const token = /^Bearer (sli_[A-Za-z0-9_-]{20,})$/.exec(authorization ?? '')?.[1];
    if (!token) throw new UnauthorizedException('Send the ingest key as "Authorization: Bearer sli_…"');
    const row = await this.prisma.ingestToken.findUnique({ where: { tokenHash: hash(token) } });
    // A command-line key cannot push captures as an extension, and the other way round.
    if (!row || row.kind !== 'ingest') throw new UnauthorizedException('Unknown or revoked ingest key');
    return row;
  }

  /** The command-line tool's key row; 401 for a wrong, revoked or extension key. */
  async automationRow(authorization: string | undefined) {
    const token = /^Bearer (slk_[A-Za-z0-9_-]{20,})$/.exec(authorization ?? '')?.[1];
    if (!token) throw new UnauthorizedException('Send the command-line key as "Authorization: Bearer slk_…" (Settings → Command line)');
    const row = await this.prisma.ingestToken.findUnique({ where: { tokenHash: hash(token) } });
    if (!row || row.kind !== 'automation') throw new UnauthorizedException('Unknown or revoked command-line key');
    await this.prisma.ingestToken.update({ where: { id: row.id }, data: { uses: { increment: 1 }, lastUsedAt: new Date() } });
    return row;
  }

  /**
   * The key's program scope as the extension's host patterns, so it records
   * only what the program allows without typing hosts twice. ScopeLace still
   * checks every request on arrival.
   */
  async scope(authorization: string | undefined) {
    const row = await this.keyRow(authorization);
    const p = await this.programs.scopeOf(row.programId);
    const patterns = (kind: 'include' | 'exclude') =>
      p.rules
        .filter((r) => r.kind === kind)
        .flatMap((r) => (r.ports?.length ? r.ports.map((port) => `${r.host}:${port}`) : [r.host]).flatMap((h) => (r.paths?.length ? r.paths.map((path) => `${h}${path}`) : [h])));
    return {
      programId: p.id,
      name: p.name,
      killSwitch: p.killSwitch,
      include: patterns('include'),
      exclude: patterns('exclude'),
      capture: p.capture ?? { skip: [] },
      requiredHeaders: p.testing?.requiredHeaders ?? [],
    };
  }

  /** A batch of HAR entries from the extension, authorised by its key alone. */
  async ingest(authorization: string | undefined, body: unknown, sourceHeader?: string) {
    const row = await this.keyRow(authorization);
    if (!Buffer.isBuffer(body) || body.length === 0) throw new BadRequestException('Send a HAR document with Content-Type application/x-har+json');
    // Which tool pushed it: the browser extension, the Burp extension or the ZAP script (Repeater/Replay resends carry their tool).
    const origin = INGEST_SOURCES.find((x) => x === (sourceHeader ?? '').toLowerCase().trim()) ?? 'browser';
    const name = `${origin}-${new Date().toISOString().replace(/[:.]/g, '-')}.har`;
    const s = await this.imports.importFile(row.programId, { originalname: name, buffer: body }, false, origin);
    await this.prisma.ingestToken.update({ where: { id: row.id }, data: { uses: { increment: 1 }, lastUsedAt: new Date() } });
    // Requests picked by hand in a tool: name their Analysis screens, so it can link there.
    const analyze = s.endpointIds?.map((id) => `/p/${row.programId}/analyze/${id}`);
    return { programId: row.programId, kept: s.kept, duplicates: s.duplicates, refused: s.refused.total, filtered: s.filtered?.total ?? 0, ...(analyze && { analyze }) };
  }
}

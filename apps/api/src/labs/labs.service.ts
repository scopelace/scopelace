import { readFile } from 'node:fs/promises';
import { isAbsolute, join, normalize } from 'node:path';
import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AnswerKey } from '@scopelace/core';
import { AuditService } from '../audit/audit.service';
import { APP_CONFIG, type AppConfig } from '../config';
import type { Prisma } from '../generated/prisma/client';
import { ImportsService } from '../imports/imports.service';
import { IdentitiesService } from '../insight/identities.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';

interface LabUser {
  label: string;
  role: string;
  file: string;
}
interface LabEntry {
  id: string;
  title: string;
  theme: string;
  port: number;
  scope: string;
  answerKey: string;
  users: LabUser[];
  extra?: string[];
}

/**
 * Pre-recorded labs: one click creates a program, imports each user's
 * recorded session and names the user by the credential that appeared, so
 * someone can see ScopeLace working without installing a browser or
 * recording anything. Only files listed in the bundled manifest are read.
 */
@Injectable()
export class LabsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
    private readonly imports: ImportsService,
    private readonly identities: IdentitiesService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private path(rel: string): string {
    const clean = normalize(rel);
    if (isAbsolute(clean) || clean.startsWith('..')) throw new BadRequestException('Bad path in the lab manifest');
    return join(this.config.repoRoot, clean);
  }

  private async manifest(): Promise<LabEntry[]> {
    try {
      const m = JSON.parse(await readFile(this.path('examples/lab-captures/labs.json'), 'utf8')) as { labs: LabEntry[] };
      return m.labs;
    } catch {
      return [];
    }
  }

  static programId(lab: string) {
    return `${lab}-demo`;
  }

  async list() {
    const labs = await this.manifest();
    const ids = labs.map((l) => LabsService.programId(l.id));
    const existing = new Set((await this.prisma.program.findMany({ where: { id: { in: ids } }, select: { id: true } })).map((p) => p.id));
    return labs.map((l) => ({
      id: l.id,
      title: l.title,
      theme: l.theme,
      port: l.port,
      users: l.users.map((u) => ({ label: u.label, role: u.role })),
      programId: LabsService.programId(l.id),
      loaded: existing.has(LabsService.programId(l.id)),
    }));
  }

  async load(id: string) {
    const lab = (await this.manifest()).find((l) => l.id === id);
    if (!lab) throw new NotFoundException('No such lab');
    const programId = LabsService.programId(lab.id);
    if (await this.prisma.program.findUnique({ where: { id: programId } })) throw new ConflictException(`"${programId}" is already loaded; delete it in Settings to load it again`);

    const scope = JSON.parse(await readFile(this.path(lab.scope), 'utf8')) as Record<string, unknown>;
    await this.programs.create({ ...scope, id: programId, name: `${lab.title} (pre-recorded)` });

    const seen = new Set<string>();
    const users: { label: string; requests: number; fingerprints: number }[] = [];
    for (const u of lab.users) {
      const buffer = await readFile(this.path(join('examples/lab-captures', u.file)));
      const summary = await this.imports.importFile(programId, { originalname: u.file.split('/').pop()!, buffer }, false);
      // The credential that first appears with this user's session is theirs.
      const mine = (await this.identities.credentials(programId)).map((c) => c.fingerprint).filter((f) => !seen.has(f));
      mine.forEach((f) => seen.add(f));
      await this.identities.create(programId, { label: u.label, fingerprints: mine });
      users.push({ label: u.label, requests: summary.kept, fingerprints: mine.length });
    }
    for (const f of lab.extra ?? []) {
      const buffer = await readFile(this.path(join('examples/lab-captures', f)));
      await this.imports.importFile(programId, { originalname: f.split('/').pop()!, buffer }, false);
    }
    // The answer key is stored now; the Scorecard keeps it hidden until you reveal it.
    const key = AnswerKey.parse(JSON.parse(await readFile(this.path(lab.answerKey), 'utf8')));
    await this.prisma.program.update({ where: { id: programId }, data: { answerKey: key as unknown as Prisma.InputJsonValue } });
    await this.audit.record({ action: 'lab.loaded', targetType: 'program', targetId: programId, detail: { lab: lab.id, users: users.length } });
    return { programId, users };
  }
}

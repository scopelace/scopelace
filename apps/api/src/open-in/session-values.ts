import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException, Body, Controller, Delete, Get, Inject, Injectable, Param, Put, Req } from '@nestjs/common';
import { type HarEntry, requestSecrets } from '@scopelace/core';
import type { Request } from 'express';
import { requireStepUp } from '../auth/step-up';
import { AuditService } from '../audit/audit.service';
import { loadFingerprintKey } from '../common/redactor.provider';
import { readSecretFile, writeSecretFile } from '../common/secret-file';
import { APP_CONFIG, type AppConfig } from '../config';
import { ProgramsService } from '../programs/programs.service';

/*
 * Per program, on unless switched off: keep the real values of what was masked
 * in captured requests, so your own request views show them and an edited copy
 * opens in your proxy ready to send. They live in a file only you can read (not
 * encrypted), never in the database: so reports, exports, backups, shared and
 * team files, searches and the AI only ever see the masked values.
 */

const MAX_VALUES = 5_000;
/** What the file holds once the person switched keeping off; no file means on. */
const OFF = 'off';

export function sessionValuesFile(dataDir: string, programId: string): string {
  return join(dataDir, 'session-values', `${createHash('sha256').update(programId).digest('hex').slice(0, 32)}.json`);
}

@Injectable()
export class SessionValuesStore {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly programs: ProgramsService,
    private readonly audit: AuditService,
  ) {}

  private file(programId: string) {
    mkdirSync(join(this.config.dataDir, 'session-values'), { recursive: true, mode: 0o700 });
    return sessionValuesFile(this.config.dataDir, programId);
  }

  /** Marker and value pairs, oldest first; undefined when the program does not keep them. */
  private read(programId: string): [string, string][] | undefined {
    const text = readSecretFile(this.file(programId));
    if (text === undefined) return [];
    if (text === OFF) return undefined;
    try {
      const list = JSON.parse(text) as [string, string][];
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  private write(programId: string, list: [string, string][]) {
    writeSecretFile(this.file(programId), JSON.stringify(list.slice(-MAX_VALUES)));
  }

  enabled(programId: string): boolean {
    return this.read(programId) !== undefined;
  }

  values(programId: string): Map<string, string> {
    return new Map(this.read(programId) ?? []);
  }

  /** Called with the in-scope requests of an import, as they were before masking. */
  keep(programId: string, entries: HarEntry[]) {
    const old = this.read(programId);
    if (!old || !entries.length) return;
    const all = new Map(old);
    const key = loadFingerprintKey(this.config.dataDir);
    for (const e of entries) {
      for (const [marker, value] of requestSecrets(key, e)) {
        all.delete(marker);
        all.set(marker, value);
      }
    }
    this.write(programId, [...all]);
  }

  async view(programId: string) {
    await this.programs.scopeOf(programId);
    const list = this.read(programId);
    return { enabled: list !== undefined, kept: list?.length ?? 0 };
  }

  /** Switching off removes the kept values. */
  async set(programId: string, on: unknown) {
    if (typeof on !== 'boolean') throw new BadRequestException('Send {"enabled": true} or {"enabled": false}');
    await this.programs.scopeOf(programId);
    // Switching off overwrites what was kept.
    if (!on) writeSecretFile(this.file(programId), OFF);
    else if (!this.enabled(programId)) this.write(programId, []);
    await this.audit.record({ action: on ? 'session-values.on' : 'session-values.off', targetType: 'program', targetId: programId });
    return this.view(programId);
  }

  async clear(programId: string) {
    await this.programs.scopeOf(programId);
    if (this.enabled(programId)) this.write(programId, []);
    await this.audit.record({ action: 'session-values.cleared', targetType: 'program', targetId: programId });
    return this.view(programId);
  }
}

@Controller('programs/:programId/session-values')
export class SessionValuesController {
  constructor(private readonly store: SessionValuesStore) {}

  @Get()
  get(@Param('programId') programId: string) {
    return this.store.view(programId);
  }

  @Put()
  put(@Param('programId') programId: string, @Body() body: { enabled?: unknown }, @Req() req: Request) {
    if (body?.enabled === true) requireStepUp(req, 'keep real session values for your proxy');
    return this.store.set(programId, body?.enabled);
  }

  @Delete()
  clear(@Param('programId') programId: string) {
    return this.store.clear(programId);
  }
}

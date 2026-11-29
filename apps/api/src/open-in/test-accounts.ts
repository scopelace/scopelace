import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException, Body, Controller, Delete, Get, Inject, Injectable, NotFoundException, Param, Put } from '@nestjs/common';
import { type AccountHeader, describeValue, parseAccount } from '@scopelace/core';
import { APP_CONFIG, type AppConfig } from '../config';
import { readSecretFile, removeSecretFile, writeSecretFile } from '../common/secret-file';
import { AuditService } from '../audit/audit.service';
import { ProgramsService } from '../programs/programs.service';

/*
 * The sessions of your own test accounts, per program. They live in a file
 * in the data directory readable by you only (like the Caido and ZAP
 * tokens), never in the database: so they are not in backups, shares, team
 * files, exports or the audit log. ScopeLace shows their shape (JWT, 3
 * cookies), never the value; the values only go into a request you open in
 * your proxy.
 */

/** Where a program's test accounts live (removed with the program). */
export function testAccountsFile(dataDir: string, programId: string): string {
  return join(dataDir, 'test-accounts', `${createHash('sha256').update(programId).digest('hex').slice(0, 32)}.json`);
}

export interface TestAccount {
  id: string;
  name: string;
  isDefault: boolean;
  headers: AccountHeader[];
  updatedAt: string;
}

@Injectable()
export class TestAccountsStore {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly programs: ProgramsService,
    private readonly audit: AuditService,
  ) {}

  private file(programId: string) {
    mkdirSync(join(this.config.dataDir, 'test-accounts'), { recursive: true, mode: 0o700 });
    return testAccountsFile(this.config.dataDir, programId);
  }

  all(programId: string): TestAccount[] {
    const text = readSecretFile(this.file(programId));
    if (!text) return [];
    try {
      const list = JSON.parse(text) as TestAccount[];
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  private save(programId: string, list: TestAccount[]) {
    if (!list.length) removeSecretFile(this.file(programId));
    else writeSecretFile(this.file(programId), JSON.stringify(list));
  }

  /** The account a request opens with when you pick none: the default, else the only one. */
  fallback(programId: string): TestAccount | undefined {
    const list = this.all(programId);
    return list.find((a) => a.isDefault) ?? (list.length === 1 ? list[0] : undefined);
  }

  get(programId: string, id: string): TestAccount {
    const a = this.all(programId).find((x) => x.id === id);
    if (!a) throw new NotFoundException('No such test account in this program');
    return a;
  }

  /** What the dashboard may see: names and shapes. */
  view(programId: string) {
    return this.all(programId).map((a) => ({ id: a.id, name: a.name, isDefault: a.isDefault, updatedAt: a.updatedAt, headers: a.headers.map((h) => ({ name: h.name, shape: describeValue(h.value) })) }));
  }

  async put(programId: string, body: { id?: unknown; name?: unknown; session?: unknown; isDefault?: unknown }) {
    await this.programs.scopeOf(programId);
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 40) : '';
    if (!name) throw new BadRequestException('name: who this account is (alice, admin, viewer)');
    const list = this.all(programId);
    const existing = typeof body.id === 'string' ? list.find((a) => a.id === body.id) : undefined;
    if (typeof body.id === 'string' && !existing) throw new NotFoundException('No such test account in this program');
    let headers = existing?.headers ?? [];
    if (typeof body.session === 'string' && body.session.trim()) {
      if (body.session.length > 64_000) throw new BadRequestException('session: paste the request headers, not a whole response');
      headers = parseAccount(body.session);
      if (!headers.length) throw new BadRequestException('No session found: paste a request copied from your proxy, or its Cookie / Authorization lines');
    }
    if (!headers.length) throw new BadRequestException('session: paste a request copied from your proxy, or its Cookie / Authorization lines');
    if (list.some((a) => a.name.toLowerCase() === name.toLowerCase() && a.id !== existing?.id)) throw new BadRequestException(`There is already an account named ${name}`);
    const isDefault = body.isDefault === true || (!existing && !list.length);
    const next: TestAccount = { id: existing?.id ?? randomUUID(), name, isDefault, headers, updatedAt: new Date().toISOString() };
    const out = [...list.filter((a) => a.id !== next.id).map((a) => (isDefault ? { ...a, isDefault: false } : a)), next];
    this.save(programId, out);
    // The name and header names only: never a value.
    await this.audit.record({ action: existing ? 'test-account.update' : 'test-account.add', targetType: 'program', targetId: programId, detail: { name, headers: headers.map((h) => h.name) } });
    return this.view(programId).find((a) => a.id === next.id);
  }

  async remove(programId: string, id: string) {
    const list = this.all(programId);
    const gone = list.find((a) => a.id === id);
    if (!gone) throw new NotFoundException('No such test account in this program');
    this.save(programId, list.filter((a) => a.id !== id));
    await this.audit.record({ action: 'test-account.remove', targetType: 'program', targetId: programId, detail: { name: gone.name } });
    return { removed: id };
  }
}

@Controller('programs/:programId/test-accounts')
export class TestAccountsController {
  constructor(private readonly store: TestAccountsStore) {}

  @Get()
  list(@Param('programId') programId: string) {
    return this.store.view(programId);
  }

  @Put()
  put(@Param('programId') programId: string, @Body() body: Record<string, unknown>) {
    return this.store.put(programId, body ?? {});
  }

  @Delete(':id')
  remove(@Param('programId') programId: string, @Param('id') id: string) {
    return this.store.remove(programId, id);
  }
}

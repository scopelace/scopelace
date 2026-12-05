import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { BadRequestException, Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { BackupService } from '../backup/backup.service';
import { programSegment } from '../common/program-segment';
import { readSecretFile, removeSecretFile, writeSecretFile } from '../common/secret-file';
import { APP_CONFIG, type AppConfig } from '../config';
import { ProgramsService } from '../programs/programs.service';
import { RulesService } from '../rules/rules.service';

/*
 * Team folder: a folder the team shares by its own means (Syncthing,
 * Dropbox, a network share, a private Git repository). Each member's
 * ScopeLace writes their work there as an encrypted file named after their
 * handle, whenever it changed, and merges the teammates' files without
 * duplicates. ScopeLace itself never listens beyond this computer.
 */

interface MergedFile { sha: string; at: string; added: number; error?: string }
interface TeamConfig {
  folder: string;
  handle: string;
  passphrase: string;
  lastHash?: string;
  lastExportAt?: string;
  lastError?: string;
  merged: Record<string, MergedFile>;
}

const fileFor = (handle: string) => `${handle.replace(/[^\w.@-]+/g, '_')}.slbackup`;
const inside = (child: string, parent: string) => {
  const r = relative(parent, child);
  return r === '' || (!r.startsWith('..') && !isAbsolute(r));
};

@Injectable()
export class TeamFolderService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('TeamFolder');
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = new Set<string>();

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly backups: BackupService,
    private readonly programs: ProgramsService,
    private readonly audit: AuditService,
    private readonly rules: RulesService,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.tick(), this.config.teamPollMs);
    this.timer.unref?.();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private dir() {
    return join(this.config.dataDir, 'team');
  }

  private configFile(programId: string) {
    return join(this.dir(), `${programSegment(programId)}.json`);
  }

  private read(programId: string): TeamConfig | null {
    const raw = readSecretFile(this.configFile(programId));
    if (!raw) return null;
    try {
      return JSON.parse(raw) as TeamConfig;
    } catch {
      return null;
    }
  }

  private write(programId: string, c: TeamConfig) {
    mkdirSync(this.dir(), { recursive: true, mode: 0o700 });
    writeSecretFile(this.configFile(programId), JSON.stringify(c));
  }

  /** The folder must exist, be a real directory, and never be (or hold) ScopeLace's data folder. */
  private checkFolder(folder: unknown): string {
    if (typeof folder !== 'string' || !folder.trim()) throw new BadRequestException('folder: the shared folder\'s full path');
    const f = folder.trim();
    if (!isAbsolute(f)) throw new BadRequestException('folder: use the full path (starting with / or a drive letter)');
    if (!existsSync(f) || !lstatSync(f).isDirectory()) throw new BadRequestException('folder: no such folder');
    const real = realpathSync(f);
    const data = existsSync(this.config.dataDir) ? realpathSync(this.config.dataDir) : this.config.dataDir;
    if (inside(real, data) || inside(data, real)) throw new BadRequestException('folder: the team folder cannot be inside ScopeLace\'s data folder, nor contain it');
    return real;
  }

  state(programId: string) {
    const c = this.read(programId);
    if (!c) return { configured: false as const };
    return {
      configured: true as const,
      folder: c.folder,
      handle: c.handle,
      file: join(c.folder, programId, fileFor(c.handle)),
      lastExportAt: c.lastExportAt ?? null,
      lastError: c.lastError ?? null,
      teammates: Object.entries(c.merged).map(([name, m]) => ({ name, at: m.at, added: m.added, error: m.error ?? null })),
    };
  }

  async configure(programId: string, body: { folder?: unknown; handle?: unknown; passphrase?: unknown }) {
    await this.programs.get(programId);
    const folder = this.checkFolder(body?.folder);
    const handle = this.backups.handle(body?.handle);
    if (!handle) throw new BadRequestException('handle: the name your teammates see on your work');
    if (typeof body?.passphrase !== 'string' || body.passphrase.length < 12) throw new BadRequestException('passphrase: the team passphrase, at least 12 characters (the same for everyone)');
    this.write(programId, { folder, handle, passphrase: body.passphrase, merged: {} });
    await this.audit.record({ action: 'team.folder-set', targetType: 'program', targetId: programId, detail: { folder, handle } });
    await this.sync(programId);
    return this.state(programId);
  }

  async stop(programId: string) {
    removeSecretFile(this.configFile(programId));
    await this.audit.record({ action: 'team.folder-stopped', targetType: 'program', targetId: programId });
    return { configured: false as const };
  }

  private async tick() {
    if (!existsSync(this.dir())) return;
    for (const f of readdirSync(this.dir()).filter((n) => n.endsWith('.json'))) {
      await this.sync(f.slice(0, -5)).catch((e) => this.log.warn(`${f}: ${(e as Error).message}`));
    }
  }

  /** Writes this member's file when the work changed, then merges every teammate's new or changed file. */
  async sync(programId: string) {
    const c = this.read(programId);
    if (!c || this.running.has(programId)) return this.state(programId);
    this.running.add(programId);
    try {
      const scope = await this.programs.scopeOf(programId);
      // The kill switch stops everything, sharing included.
      if (scope.killSwitch) return this.state(programId);
      const dir = join(c.folder, programSegment(programId));
      mkdirSync(dir, { recursive: true });
      const mine = fileFor(c.handle);
      // Theirs first, so my file carries what I merged.
      for (const name of readdirSync(dir).filter((n) => n.endsWith('.slbackup') && n !== mine)) {
        const path = join(dir, name);
        const st = lstatSync(path);
        // A link could point anywhere on this computer: only plain files are read.
        if (!st.isFile() || st.size > this.config.maxUploadBytes) {
          c.merged[name] = { sha: '', at: new Date().toISOString(), added: 0, error: st.isFile() ? 'Too large' : 'Not a plain file: skipped' };
          continue;
        }
        const buf = readFileSync(path);
        const sha = createHash('sha256').update(buf).digest('hex');
        if (c.merged[name]?.sha === sha) continue;
        try {
          const r = await this.backups.merge(programId, buf, c.passphrase, false);
          const added = Object.values(r.counts as Record<string, { added: number }>).reduce((a, x) => a + x.added, 0);
          for (const ruleId of r.newRules) await this.rules.run(programId, ruleId).catch(() => undefined);
          c.merged[name] = { sha, at: new Date().toISOString(), added };
        } catch (e) {
          c.merged[name] = { sha, at: new Date().toISOString(), added: 0, error: (e as Error).message };
        }
      }
      const { doc, hash } = await this.backups.snapshot(programId, c.handle);
      if (hash !== c.lastHash) {
        const file = await this.backups.encrypt(doc, c.passphrase);
        const target = join(dir, mine);
        if (existsSync(target) && !lstatSync(target).isFile()) throw new Error(`${mine} in the team folder is not a plain file`);
        const tmp = `${target}.${process.pid}.tmp`;
        writeFileSync(tmp, file, { mode: 0o600 });
        renameSync(tmp, target);
        c.lastHash = hash;
        c.lastExportAt = new Date().toISOString();
        await this.audit.record({ action: 'team.exported', targetType: 'program', targetId: programId, detail: { bytes: file.length } });
      }
      delete c.lastError;
    } catch (e) {
      c.lastError = (e as Error).message;
    } finally {
      this.write(programId, c);
      this.running.delete(programId);
    }
    return this.state(programId);
  }
}


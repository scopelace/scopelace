import { programSegment } from '../common/program-segment';
import { looksLikeJunit, looksLikeNewman } from '@scopelace/core';
import { TestCasesService } from '../qa/test-cases';
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { basename, extname, join, relative, sep } from 'node:path';
import { BadRequestException, Inject, Injectable, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { AuditService } from '../audit/audit.service';
import { APP_CONFIG, type AppConfig } from '../config';
import { EventsService } from '../events/events.service';
import { isEmptyResult } from '../imports/empty-result';
import { ImportsService } from '../imports/imports.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';

/** File types the drop folder picks up; anything else is left where it is and listed as not read. */
// .js: ScoutSuite writes its results as a JavaScript file; it is only read as text, never run.
const ACCEPTED = new Set(['.har', '.json', '.jsonl', '.ndjson', '.xml', '.yaml', '.yml', '.txt', '.csv', '.jtl', '.sarif', '.nessus', '.js']);

/** A file is read only once it has not changed for this long (the tool has finished writing). */
const SETTLE_MS = 3_000;
const MAX_FILES_PER_SCAN = 50;
/** How long a file that looks unfinished is left to its tool before it is read anyway. */
const UNFINISHED_WAIT_MS = 10 * 60_000;

/**
 * A file its tool is still writing, though it has not changed for a while:
 * empty for less than a minute (Nikto and others create the file first and
 * fill it at the end), nmap XML without its closing tag (written as the scan
 * goes, with long pauses), or JSON that stops in the middle.
 */
export function looksUnfinished(buffer: Buffer, ageMs: number): boolean {
  if (buffer.length === 0) return ageMs < 60_000;
  if (buffer.length > 50_000_000) return false;
  const text = buffer.toString('utf8');
  const t = text.trim();
  if (/<nmaprun\b/.test(text.slice(0, 3000)) && !text.includes('</nmaprun>')) return true;
  if (t.startsWith('[') || (t.startsWith('{') && !t.includes('\n{'))) {
    try {
      JSON.parse(t);
      return false;
    } catch {
      // Several arrays one after another (dalfox appends) are finished files too.
      return !/\]\s*\[/.test(t) && !/[\]}]\s*$/.test(t);
    }
  }
  return false;
}

/**
 * The drop folder: tools in a VM (or anywhere) write result files into
 * <inbox>/<programId>/, and ScopeLace imports them through the normal
 * pipeline (scope check, redaction, dedupe).
 *
 * The folder may be shared with a VM, so everything in it is untrusted:
 * - only regular files directly in the program folder; links, folders and
 *   devices are refused, and the opened file must still be inside the folder;
 * - opened without following links, size checked on the open handle;
 * - each file is imported once (SHA-256), then moved to done/ or failed/;
 * - nothing is read while the program's kill switch is on.
 */
@Injectable()
export class InboxService implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer?: NodeJS.Timeout;
  private busy = false;
  /** Size and time of each waiting file at the last timed scan: a file is read once they stop changing. */
  private lastSeen = new Map<string, string>();

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly imports: ImportsService,
    private readonly programs: ProgramsService,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly cases: TestCasesService,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.tick(), this.config.inboxPollMs);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  folderOf(programId: string): string {
    // Program ids are validated slugs ([a-z0-9-]), so this cannot leave the inbox.
    return join(this.config.inboxDir, programSegment(programId));
  }

  async state(programId: string) {
    await this.programs.get(programId);
    const [s, recent] = await Promise.all([
      this.prisma.inboxState.findUnique({ where: { programId } }),
      this.prisma.inboxFile.findMany({ where: { programId }, orderBy: { createdAt: 'desc' }, take: 20 }),
    ]);
    return {
      folder: this.folderOf(programId),
      watch: s?.watch ?? true,
      imported: s?.imported ?? 0,
      failed: s?.failed ?? 0,
      lastScanAt: s?.lastScanAt ?? null,
      lastError: s?.lastError ?? null,
      recent: recent.map((f) => ({ id: f.id, name: f.name, bytes: f.bytes, status: f.status, adapter: f.adapter, detail: f.detail, createdAt: f.createdAt })),
      notRead: this.notRead(programId),
    };
  }

  /** Files in the folder the drop folder will not read, with why, so nothing waits there unexplained. */
  private notRead(programId: string): { name: string; reason: string }[] {
    let names: string[];
    try {
      names = readdirSync(this.folderOf(programId));
    } catch {
      return [];
    }
    const out: { name: string; reason: string }[] = [];
    for (const name of names.sort()) {
      if (name.startsWith('.') || name === 'done' || name === 'failed') continue;
      const ext = extname(name).toLowerCase();
      if (!ACCEPTED.has(ext)) out.push({ name: name.slice(0, 200), reason: `${ext ? `${ext} files are` : 'A file without an extension is'} not read here. Save the tool's output as ${[...ACCEPTED].join(' ')}` });
      if (out.length >= 20) break;
    }
    return out;
  }

  async setWatch(programId: string, on: unknown) {
    if (typeof on !== 'boolean') throw new BadRequestException('Send {"on": true} or {"on": false}');
    await this.programs.get(programId);
    if (on) this.ensureFolders(programId);
    await this.prisma.inboxState.upsert({ where: { programId }, create: { programId, watch: on }, update: { watch: on } });
    await this.audit.record({ action: on ? 'inbox.watch-on' : 'inbox.watch-off', targetType: 'program', targetId: programId, detail: { folder: this.folderOf(programId) } });
    return this.state(programId);
  }

  private ensureFolders(programId: string) {
    const dir = this.folderOf(programId);
    for (const d of [this.config.inboxDir, dir, join(dir, 'done'), join(dir, 'failed')]) mkdirSync(d, { recursive: true, mode: 0o700 });
  }

  /** Every program is watched unless its watching was turned off; new programs need no click. */
  async watchedPrograms(): Promise<string[]> {
    const rows = await this.prisma.program.findMany({ where: { OR: [{ inboxState: { is: null } }, { inboxState: { is: { watch: true } } }] }, select: { id: true } });
    return rows.map((r) => r.id);
  }

  private async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const watched = await this.watchedPrograms().catch(() => []);
      for (const id of watched) await this.scan(id, Date.now(), true).catch(() => undefined);
    } finally {
      this.busy = false;
    }
  }

  /** Imports every settled file in the program's folder. Returns what happened to each. */
  /**
   * stable: the timed scans also wait until a file looks the same (size and time) at two scans in a
   * row. A VM's shared folder can show a file that is still growing with an old time, so the age
   * alone is not enough there. "Scan now" reads files that are old enough at once.
   */
  async scan(programId: string, now = Date.now(), stable = false) {
    const scope = await this.programs.scopeOf(programId);
    if (scope.killSwitch) {
      await this.prisma.inboxState.upsert({ where: { programId }, create: { programId, lastError: 'Kill switch on: files wait in the folder' }, update: { lastError: 'Kill switch on: files wait in the folder', lastScanAt: new Date(now) } });
      return [];
    }
    this.ensureFolders(programId);
    // Programs watched by default have no state row yet; the counters below need one.
    await this.prisma.inboxState.upsert({ where: { programId }, create: { programId }, update: {} });
    const dir = this.folderOf(programId);
    const realDir = realpathSync(dir);
    const results: { name: string; status: string }[] = [];
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch (err) {
      await this.prisma.inboxState.update({ where: { programId }, data: { lastError: `Cannot read the folder: ${(err as Error).message}`, lastScanAt: new Date(now) } }).catch(() => undefined);
      return [];
    }
    for (const name of names.sort()) {
      if (results.length >= MAX_FILES_PER_SCAN) break;
      if (name.startsWith('.') || !ACCEPTED.has(extname(name).toLowerCase())) continue;
      const path = join(dir, name);
      let st;
      try {
        st = lstatSync(path);
      } catch {
        continue;
      }
      if (st.isSymbolicLink()) {
        results.push({ name, status: await this.reject(programId, path, name, 'Links are not followed; copy the file itself into the folder') });
        continue;
      }
      if (!st.isFile() || now - st.mtimeMs < SETTLE_MS) continue;
      if (stable) {
        const sig = `${st.size}:${st.mtimeMs}`;
        const before = this.lastSeen.get(path);
        this.lastSeen.set(path, sig);
        if (before !== sig) continue;
        this.lastSeen.delete(path);
      }
      const status = await this.take(programId, path, name, realDir, now - st.mtimeMs);
      if (status !== 'waiting') results.push({ name, status });
    }
    await this.prisma.inboxState.update({ where: { programId }, data: { lastScanAt: new Date(now), lastError: null } }).catch(() => undefined);
    return results;
  }

  private readSafely(path: string, realDir: string): Buffer {
    // Re-check where the path really points, then read through one handle opened without following links.
    const real = realpathSync(path);
    const rel = relative(realDir, real);
    if (rel.startsWith('..') || rel.includes(sep) || basename(real) !== rel) throw new Error('The file is not directly inside the program folder');
    const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const st = fstatSync(fd);
      if (!st.isFile()) throw new Error('Not a regular file');
      if (st.size > this.config.maxUploadBytes) throw new Error(`Larger than the ${this.config.maxUploadBytes}-byte limit`);
      const buf = Buffer.alloc(st.size);
      let off = 0;
      while (off < st.size) {
        const n = readSync(fd, buf, off, st.size - off, off);
        if (n === 0) break;
        off += n;
      }
      return buf.subarray(0, off);
    } finally {
      closeSync(fd);
    }
  }

  private move(path: string, programId: string, to: 'done' | 'failed', name: string): string {
    const target = join(this.folderOf(programId), to, `${new Date().toISOString().replace(/[:.]/g, '-')}-${name}`);
    renameSync(path, target);
    return target;
  }

  private async reject(programId: string, path: string, name: string, reason: string): Promise<string> {
    try {
      const target = this.move(path, programId, 'failed', name);
      writeFileSync(`${target}.reason.txt`, `${reason}\n`);
    } catch {
      // leave it; it will be reported again next scan
    }
    await this.prisma.inboxState.update({ where: { programId }, data: { failed: { increment: 1 } } }).catch(() => undefined);
    await this.audit.record({ action: 'inbox.rejected', targetType: 'program', targetId: programId, detail: { name: name.slice(0, 200), reason } });
    return 'rejected';
  }

  private async take(programId: string, path: string, name: string, realDir: string, ageMs = Number.POSITIVE_INFINITY): Promise<string> {
    let buffer: Buffer;
    try {
      buffer = this.readSafely(path, realDir);
    } catch (err) {
      return this.reject(programId, path, name, (err as Error).message);
    }
    // A tool still writing: left where it is (and read later), up to 10 minutes; then read as it is.
    if (ageMs < UNFINISHED_WAIT_MS && looksUnfinished(buffer, ageMs)) return 'waiting';
    const sha256 = createHash('sha256').update(buffer).digest('hex');
    if (isEmptyResult(buffer)) {
      // Every empty result has the same hash: keep one row, brought to the top with this file's name.
      const detail = { nothing: true, note: 'The tool ran and found nothing (or the target did not answer).' };
      await this.prisma.inboxFile.upsert({
        where: { programId_sha256: { programId, sha256 } },
        create: { programId, name: name.slice(0, 255), sha256, bytes: buffer.length, status: 'nothing', detail },
        update: { name: name.slice(0, 255), status: 'nothing', detail, createdAt: new Date() },
      });
      this.move(path, programId, 'done', name);
      return 'nothing';
    }
    const earlier = await this.prisma.inboxFile.findUnique({ where: { programId_sha256: { programId, sha256 } } });
    if (earlier && earlier.status !== 'failed') {
      // The same file again: say so on the earlier row instead of moving it away silently.
      const d = (earlier.detail ?? {}) as Record<string, unknown>;
      await this.prisma.inboxFile.update({ where: { id: earlier.id }, data: { createdAt: new Date(), detail: { ...d, seenAgain: (Number(d['seenAgain']) || 0) + 1, lastName: name.slice(0, 255) } } });
      this.move(path, programId, 'done', name);
      return 'duplicate';
    }
    // The same file failed before (an older reader, a half-written copy): try it again.
    if (earlier) await this.prisma.inboxFile.delete({ where: { id: earlier.id } });
    // CI results (JUnit XML, Newman JSON) update the test cases instead of the traffic.
    const text = buffer.length <= 20_000_000 ? buffer.toString('utf8') : '';
    if (text && (looksLikeJunit(text) || looksLikeNewman(text))) {
      try {
        const r = await this.cases.importResults(programId, { text }, 'drop folder');
        await this.prisma.$transaction([
          this.prisma.inboxFile.create({ data: { programId, name: name.slice(0, 255), sha256, bytes: buffer.length, status: 'imported', adapter: r.format, detail: { results: r.total, updated: r.updated, created: r.created, failed: r.failed } as Prisma.InputJsonValue } }),
          this.prisma.inboxState.update({ where: { programId }, data: { imported: { increment: 1 } } }),
        ]);
        this.move(path, programId, 'done', name);
        return 'imported';
      } catch (err) {
        const message = (err as Error).message.slice(0, 300);
        await this.prisma.inboxFile.create({ data: { programId, name: name.slice(0, 255), sha256, bytes: buffer.length, status: 'failed', detail: { error: message } } }).catch(() => undefined);
        return this.reject(programId, path, name, message);
      }
    }
    try {
      const summary = await this.imports.importFile(programId, { originalname: name, buffer }, false);
      // Read fine but gave nothing at all (Arjun with no hidden parameter, a crawl of an empty site): say so.
      const gaveNothing = summary.kept === 0 && summary.duplicates === 0 && summary.refused.total === 0 && !summary.findings?.added && !summary.leads?.total;
      await this.prisma.$transaction([
        this.prisma.inboxFile.create({
          data: {
            programId, name: name.slice(0, 255), sha256, bytes: buffer.length, status: gaveNothing ? 'nothing' : 'imported', adapter: summary.adapter,
            importRunId: summary.importRunId,
            detail: { kept: summary.kept, refused: summary.refused.total, duplicates: summary.duplicates, ...(summary.findings && { findings: summary.findings.added }) } as Prisma.InputJsonValue,
          },
        }),
        this.prisma.inboxState.update({ where: { programId }, data: { imported: { increment: 1 } } }),
      ]);
      this.move(path, programId, 'done', name);
      return 'imported';
    } catch (err) {
      const message = (err as Error).message.slice(0, 300);
      await this.prisma.inboxFile.create({ data: { programId, name: name.slice(0, 255), sha256, bytes: buffer.length, status: 'failed', detail: { error: message } } }).catch(() => undefined);
      this.events.emit('import.failed', programId, { fileName: name.slice(0, 255), error: message });
      return this.reject(programId, path, name, message);
    }
  }
}

import { createHash } from 'node:crypto';
import { Controller, Get, Injectable, Param, Post } from '@nestjs/common';
import { analyzeJs, bundleName, type DeclaredEndpoint, type HarEntry, hostInScope, isJavaScript, routeChanges, surfaceKey } from '@scopelace/core';
import { ImportsService } from '../imports/imports.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';

const SCAN = 2_000;
const MAX_FILES = 150;

/**
 * JavaScript files already captured, read for the API they mention. Paths
 * the traffic has not reached yet are the interesting part: hidden or
 * admin routes the UI never called while you browsed.
 */
@Injectable()
export class JsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
    private readonly imports: ImportsService,
  ) {}

  async files(programId: string) {
    const scope = await this.programs.scopeOf(programId);
    // Every captured script, not only the newest requests: older bundles name routes too.
    const [rows, eps] = await Promise.all([
      this.prisma.exchange.findMany({
        where: { programId, OR: [{ mimeType: { contains: 'javascript' } }, { mimeType: { contains: 'ecmascript' } }, { path: { endsWith: '.js' } }, { path: { endsWith: '.mjs' } }, { url: { contains: '.js?' } }] },
        orderBy: { startedAt: 'desc' },
        take: SCAN,
        select: { id: true, url: true, entry: true, startedAt: true },
      }),
      this.prisma.endpoint.findMany({ where: { programId }, select: { method: true, pathTemplate: true } }),
    ]);
    const seenPaths = new Set(eps.map((e) => surfaceKey('X', e.pathTemplate)));
    const seenFull = new Set(eps.map((e) => surfaceKey(e.method, e.pathTemplate)));
    // Versions of one bundle, newest first, one per distinct content.
    const bundles = new Map<string, { row: (typeof rows)[number]; text: string; sha: string }[]>();
    for (const r of rows) {
      const e = r.entry as unknown as HarEntry;
      const text = e.response.content.text;
      if (!text || !isJavaScript(r.url, e.response.content.mimeType)) continue;
      const name = bundleName(r.url);
      const sha = createHash('sha256').update(text).digest('hex');
      const list = bundles.get(name) ?? [];
      if (!list.some((v) => v.sha === sha)) list.push({ row: r, text, sha });
      bundles.set(name, list);
    }
    const files = [...bundles.entries()].slice(0, MAX_FILES).map(([name, versions]) => {
      const { row: r, text } = versions[0]!;
      const rep = analyzeJs(text);
      const endpoints = rep.endpoints.map((x) => ({
        ...x,
        inScope: x.host ? hostInScope(scope, x.host) : true,
        seen: seenFull.has(surfaceKey(x.method, x.path)) || seenPaths.has(surfaceKey('X', x.path)),
      }));
      const prev = versions[1];
      const changes = prev ? routeChanges(analyzeJs(prev.text).endpoints, rep.endpoints) : null;
      return {
        exchangeId: r.id,
        url: r.url,
        bundle: name,
        size: text.length,
        at: r.startedAt,
        endpoints,
        unseen: endpoints.filter((x) => !x.seen && x.inScope).length,
        hosts: rep.hosts.map((h) => ({ host: h, inScope: hostInScope(scope, h) })),
        secrets: rep.secrets,
        sourceMap: rep.sourceMap,
        keywords: rep.keywords,
        versions: versions.length,
        ...(changes && prev && { changes: { since: prev.row.startedAt, previousUrl: prev.row.url, added: changes.added, removed: changes.removed } }),
      };
    });
    return files.sort((a, b) => (b.changes?.added.length ?? 0) - (a.changes?.added.length ?? 0) || b.unseen - a.unseen || b.secrets.length - a.secrets.length);
  }

  /** Adds the in-scope paths no request has reached yet to the declared surface (source "js"), to compare with traffic. */
  async declare(programId: string) {
    const files = await this.files(programId);
    const items = new Map<string, DeclaredEndpoint>();
    for (const f of files) {
      for (const x of f.endpoints) {
        if (x.seen || !x.inScope) continue;
        const k = `${x.host ?? ''} ${x.method} ${x.path}`;
        if (!items.has(k)) items.set(k, { method: x.method, host: x.host, pathTemplate: x.path, source: 'js', summary: `Named in ${f.url.split('?')[0]!.slice(-120)}` });
      }
    }
    const list = [...items.values()];
    const scope = await this.programs.scopeOf(programId);
    const sha = createHash('sha256').update(list.map((i) => `${i.method} ${i.pathTemplate}`).join('\n')).digest('hex');
    return this.imports.importDeclared(programId, list, { adapter: 'js', fileName: 'JavaScript files', fileSha256: sha, fileBytes: 0 }, false, scope);
  }
}

@Controller('programs/:programId')
export class JsController {
  constructor(private readonly js: JsService) {}

  @Get('js-files')
  files(@Param('programId') programId: string) {
    return this.js.files(programId);
  }

  @Post('js-files/declare')
  declare(@Param('programId') programId: string) {
    return this.js.declare(programId);
  }
}

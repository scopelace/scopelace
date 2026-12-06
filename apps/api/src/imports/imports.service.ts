import { SessionValuesStore } from '../open-in/session-values';
import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import {
  checkScope,
  filteredAs,
  proxyErrorPage,
  hostInScope,
  endpointOf,
  endpointOfEntry,
  capWebSocket,
  paramNames,
  ReaderDefinition,
  readerMatches,
  runReader,
  surfaceKey,
  wsMessages,
  type DeclaredEndpoint,
  type HarEntry,
  type Program,
  type Redactor,
  type ToolFinding,
  type ToolLead,
} from '@scopelace/core';
import type { Prisma } from '../generated/prisma/client';
import { AuditService } from '../audit/audit.service';
import { REDACTOR } from '../common/redactor.provider';
import { APP_CONFIG, type AppConfig } from '../config';
import { isEmptyResult } from './empty-result';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';
import { ADAPTERS, detectAdapter } from './adapters/registry';
import type { TrafficAdapter } from './adapters/types';
import { EventsService } from '../events/events.service';

export interface ImportSummary {
  importRunId: string | null;
  dryRun: boolean;
  adapter: string;
  fileName: string;
  fileSha256: string;
  totalEntries: number;
  kept: number;
  duplicates: number;
  refused: { total: number; byReason: Record<string, number>; byHost: Record<string, number> };
  /** In-scope noise skipped by the program's capture filters (counted, not stored). */
  filtered?: { total: number; byKind: Record<string, number> };
  endpoints: { touched: number; new: number };
  /** Only for requests picked by hand in a tool: the endpoints they belong to, duplicates included. */
  endpointIds?: string[];
  /** Only for tool result files that carry findings (nuclei, ZAP). */
  findings?: { total: number; added: number; outOfScope: number; repeats: number; noEndpoint: number };
  /** Hosts, services, TLS, code, secrets, parameters, GraphQL operations. */
  leads?: { total: number; added: number; repeats: number; outOfScope: number; byKind: Record<string, number> };
}

interface Prepared {
  entry: HarEntry;
  dedupeKey: string;
  method: string;
  host: string;
  pathTemplate: string;
  path: string;
  startedAt: Date;
  requestBytes: number;
  responseBytes: number;
  query: string[];
  body: string[];
}

interface EndpointGroup {
  method: string;
  host: string;
  pathTemplate: string;
  first: Date;
  last: Date;
  hits: number;
  statuses: Set<number>;
  query: Set<string>;
  body: Set<string>;
}

const OVERSIZED = '[REDACTED:oversized-body]';
const MAX_PARAMS = 200;
const sha256 = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
const bump = (o: Record<string, number>, k: string) => (o[k] = (o[k] ?? 0) + 1);
const chunks = <T>(list: T[], size: number) =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const merge = (into: unknown, add: Iterable<string | number>) =>
  [...new Set([...((into as (string | number)[]) ?? []), ...add])].sort().slice(0, MAX_PARAMS);

/** Sources where the user chose each request in their own tool. */
const PICKED_BY_HAND = new Set(['caido-send', 'burp-send', 'zap-send']);

@Injectable()
export class ImportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
    private readonly audit: AuditService,
    @Inject(REDACTOR) private readonly redactor: Redactor,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly events: EventsService,
    private readonly sessionValues: SessionValuesStore,
  ) {}

  /** The first enabled custom reader whose recognition rules match this file, as an adapter. */
  private async customAdapter(text: string, fileName: string): Promise<TrafficAdapter | null> {
    const rows = await this.prisma.customReader.findMany({ where: { enabled: true }, orderBy: { name: 'asc' } });
    for (const r of rows) {
      const def = ReaderDefinition.safeParse(r.definition);
      if (!def.success || !readerMatches(def.data, text, fileName)) continue;
      return { kind: 'traffic', id: `custom:${def.data.id}`, label: def.data.name, detect: () => true, parse: (t) => runReader(def.data, t).entries, parseTool: (t) => runReader(def.data, t) };
    }
    return null;
  }

  /** Drop huge bodies before redaction, so redaction cost stays bounded. */
  private capBodies(e: HarEntry): HarEntry {
    const big = (t: string | undefined) => typeof t === 'string' && t.length > this.config.maxBodyBytes;
    const req = e.request.postData && big(e.request.postData.text)
      ? { ...e.request, postData: { ...e.request.postData, text: OVERSIZED } }
      : e.request;
    const res = big(e.response.content.text)
      ? { ...e.response, content: { ...e.response.content, text: OVERSIZED } }
      : e.response;
    return { ...e, request: req, response: res };
  }

  /** Keep stored rows small; marks the entry when anything was cut. */
  private truncate(e: HarEntry): HarEntry {
    const max = this.config.storedBodyChars;
    let cut = false;
    const trim = (t: string | undefined) => {
      if (typeof t !== 'string' || t.length <= max) return t;
      cut = true;
      return `${t.slice(0, max)}…[truncated]`;
    };
    const out: HarEntry = {
      ...e,
      request: e.request.postData ? { ...e.request, postData: { ...e.request.postData, text: trim(e.request.postData.text) } } : e.request,
      response: { ...e.response, content: { ...e.response.content, text: trim(e.response.content.text) } },
    };
    return cut ? { ...out, _scopelaceTruncated: true } : out;
  }

  private prepare(original: HarEntry): Prepared {
    const redacted = this.truncate(this.redactor.entry(capWebSocket(this.capBodies(original))));
    // GraphQL requests split per operation: POST /graphql#query.invoice.
    const ep = endpointOfEntry(redacted);
    const params = paramNames(redacted);
    return {
      entry: redacted,
      dedupeKey: sha256(
        JSON.stringify([
          redacted.request.method,
          redacted.request.url,
          original.startedDateTime,
          redacted.request.postData?.text ?? '',
        ]),
      ),
      ...ep,
      path: new URL(redacted.request.url).pathname,
      startedAt: new Date(original.startedDateTime),
      requestBytes: original.request.postData?.text?.length ?? 0,
      responseBytes: original.response.content.size ?? original.response.content.text?.length ?? 0,
      query: params.query,
      body: params.body,
    };
  }

  /**
   * Findings from tool result files (nuclei, ZAP) become UNVERIFIED hypotheses
   * on the endpoint they matched. Out-of-scope matches are counted, never
   * stored; repeats of the same rule on the same endpoint are skipped.
   */
  async recordToolFindings(programId: string, tool: string, findings: ToolFinding[], scope: Program, dryRun: boolean) {
    const out = { total: findings.length, added: 0, outOfScope: 0, repeats: 0, noEndpoint: 0 };
    if (findings.length === 0) return out;
    const now = new Date();
    let high = 0;
    for (const f of findings) {
      if (!checkScope(scope, f.url, { now }).inScope) {
        out.outOfScope++;
        continue;
      }
      const key = endpointOf(f.method, f.url);
      const endpoint = await this.prisma.endpoint.findUnique({
        where: { programId_method_host_pathTemplate: { programId, ...key } },
        select: { id: true },
      });
      if (!endpoint) {
        out.noEndpoint++;
        continue;
      }
      const model = `${tool}:${f.ruleId}`.slice(0, 200);
      if (await this.prisma.hypothesis.findFirst({ where: { endpointId: endpoint.id, source: 'tool', model }, select: { id: true } })) {
        out.repeats++;
        continue;
      }
      if (dryRun) {
        out.added++;
        continue;
      }
      await this.prisma.hypothesis.create({
        data: {
          programId,
          endpointId: endpoint.id,
          source: 'tool',
          model,
          severity: f.severity,
          title: this.redactor.text(f.title).slice(0, 200),
          rationale: this.redactor.text(f.description ?? `${tool} rule ${f.ruleId} matched this endpoint.`).slice(0, 2000),
          confidence: f.severity === 'info' ? 0.4 : 0.6,
          verifySteps: [
            ...f.evidence.map((e) => `Tool evidence: ${this.redactor.text(e)}`),
            'Reproduce it by hand on an in-scope request and confirm the behaviour.',
            `Rule out a false positive: ${tool} rules match patterns, not impact.`,
          ],
        },
      });
      out.added++;
      if (f.severity === 'high' || f.severity === 'critical') high++;
    }
    if (!dryRun && out.added > 0) {
      await this.audit.record({ action: 'import.tool-findings', targetType: 'program', targetId: programId, detail: { tool, ...out } });
      this.events.emit('tool.findings', programId, { tool, added: out.added, high });
    }
    return out;
  }

  /**
   * Leads from tool files: scope-checked when they name a host or URL (out of
   * scope: counted, never stored), redacted, secrets replaced by fingerprints,
   * and de-duplicated per program (a repeat bumps its "seen" count).
   */
  async recordLeads(programId: string, tool: string, leads: ToolLead[], scope: Program, dryRun: boolean) {
    const out = { total: leads.length, added: 0, repeats: 0, outOfScope: 0, byKind: {} as Record<string, number>, outOfScopeHosts: {} as Record<string, number> };
    if (leads.length === 0) return out;
    const now = new Date();
    let high = 0;
    for (const l of leads) {
      let host: string | null = null;
      if (l.target && 'url' in l.target) {
        if (!checkScope(scope, l.target.url, { now }).inScope) {
          out.outOfScope++;
          bump(out.outOfScopeHosts, new URL(l.target.url).host);
          continue;
        }
        host = new URL(l.target.url).host;
      } else if (l.target && 'host' in l.target) {
        // Any name of the machine may be the one in scope (nmap: "localhost" and 127.0.0.1); the port is judged too.
        const { port, aliases = [] } = l.target;
        const names = [l.target.host, ...aliases];
        const inScope = names.find((n) => hostInScope(scope, n, { now, ...(port !== undefined && { port }) }));
        if (!inScope) {
          out.outOfScope++;
          bump(out.outOfScopeHosts, (port !== undefined ? `${l.target.host}:${port}` : l.target.host).toLowerCase());
          continue;
        }
        host = inScope;
      }
      const fp = l.secret ? this.redactor.value(`secret-${l.ruleId.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30)}`, l.secret) : null;
      const evidence = [...(fp ? [`value: ${fp}`] : []), ...l.evidence.map((e) => this.redactor.text(e).slice(0, 300))].slice(0, 30);
      const dedupeKey = sha256([l.tool, l.kind, l.ruleId, l.location, fp ?? ''].join('\u0000'));
      const existing = await this.prisma.lead.findUnique({ where: { programId_dedupeKey: { programId, dedupeKey } }, select: { id: true } });
      if (existing) {
        out.repeats++;
        if (!dryRun) await this.prisma.lead.update({ where: { id: existing.id }, data: { seen: { increment: 1 } } });
        continue;
      }
      out.added++;
      bump(out.byKind, l.kind);
      if (l.severity === 'high' || l.severity === 'critical') high++;
      if (dryRun) continue;
      await this.prisma.lead.create({
        data: {
          programId,
          tool: l.tool,
          source: l.source ?? null,
          kind: l.kind,
          ruleId: l.ruleId.slice(0, 200),
          title: this.redactor.text(l.title).slice(0, 200),
          severity: l.severity,
          location: this.redactor.text(l.location).slice(0, 500),
          host,
          detail: l.detail ? this.redactor.text(l.detail).slice(0, 2000) : null,
          evidence,
          dedupeKey,
        },
      });
    }
    if (!dryRun && out.added > 0) {
      await this.audit.record({ action: 'import.leads', targetType: 'program', targetId: programId, detail: { tool, ...out } });
      this.events.emit('tool.leads', programId, { tool, added: out.added, high });
    }
    return out;
  }

  async importFile(
    programId: string,
    file: { originalname: string; buffer: Buffer },
    dryRun: boolean,
    /** Where live-pushed traffic came from (burp, zap, browser…), recorded instead of the file format. */
    origin?: string,
  ): Promise<ImportSummary> {
    const scope = await this.programs.scopeOf(programId);
    if (scope.killSwitch) {
      await this.audit.record({ action: 'import.refused', targetType: 'program', targetId: programId, detail: { reason: 'kill-switch' } });
      throw new ConflictException('The kill switch is on for this program; nothing can be imported');
    }

    if (!Buffer.isBuffer(file.buffer) || typeof file.originalname !== 'string') throw new BadRequestException('Send one file');
    const fileName = file.originalname.slice(0, 255);
    const fileSha256 = sha256(file.buffer);
    const text = file.buffer.toString('utf8').replace(/^\uFEFF/, '');
    if (isEmptyResult(file.buffer)) throw new BadRequestException('The file has no results: the tool ran and found nothing, or the target did not answer. Nothing to import.');
    // Readers the user defined come first: they exist for files the built-in ones do not know.
    const adapter = (await this.customAdapter(text, fileName)) ?? detectAdapter(text, fileName);
    if (!adapter) throw new UnsupportedMediaTypeException(`Not a format ScopeLace reads (${ADAPTERS.length} are: HAR, Burp, ZAP and tool results such as nuclei, ffuf, nmap, SARIF). Capture → Tool readers lists each one with the command that writes it, and lets you add a reader for another tool.`);
    const source = { adapter: origin ?? adapter.id, fileName, fileSha256, fileBytes: file.buffer.length };
    if (adapter.kind === 'declared') return this.importDeclared(programId, adapter.parse(text), source, dryRun, scope);
    if (adapter.parseTool) {
      const tool = adapter.parseTool(text);
      const summary = await this.importEntries(programId, tool.entries, source, dryRun, scope);
      const findings = await this.recordToolFindings(programId, tool.tool, tool.findings, scope, dryRun);
      const recorded = tool.leads ? await this.recordLeads(programId, tool.tool, tool.leads, scope, dryRun) : undefined;
      let leads: ImportSummary['leads'];
      if (recorded) {
        const { outOfScopeHosts, ...rest } = recorded;
        leads = rest;
        // Hosts named by refused leads join the run's refused-by-host counts (names only), so they
        // can be reviewed as scope suggestions like refused traffic.
        if (summary.importRunId && Object.keys(outOfScopeHosts).length) {
          const run = await this.prisma.importRun.findUnique({ where: { id: summary.importRunId }, select: { refused: true, refusedEntries: true } });
          const prev = (run?.refused ?? {}) as { byReason?: Record<string, number>; byHost?: Record<string, number> };
          const byHost = { ...(prev.byHost ?? {}) };
          for (const [h, n] of Object.entries(outOfScopeHosts)) byHost[h] = (byHost[h] ?? 0) + n;
          await this.prisma.importRun.update({ where: { id: summary.importRunId }, data: { refused: { byReason: { ...(prev.byReason ?? {}), 'lead-out-of-scope': rest.outOfScope }, byHost } } });
        }
      }
      return { ...summary, ...(tool.findings.length > 0 || !tool.leads ? { findings } : {}), ...(leads && { leads }) };
    }
    return this.importEntries(programId, adapter.parse(text), source, dryRun, scope);
  }

  /** Declared surface: scope-checked when the source names a host, then stored apart from traffic. */
  async importDeclared(
    programId: string,
    items: DeclaredEndpoint[],
    source: { adapter: string; fileName: string; fileSha256: string; fileBytes: number },
    dryRun: boolean,
    scope: Program,
  ): Promise<ImportSummary> {
    const now = new Date();
    const refused = { total: 0, byReason: {} as Record<string, number>, byHost: {} as Record<string, number> };
    const keep = new Map<string, DeclaredEndpoint & { key: string }>();
    for (const d of items) {
      if (d.host) {
        const decision = checkScope(scope, `https://${d.host}${d.pathTemplate.replace(/\{[^}]*\}|:[A-Za-z_]\w*/g, 'x')}`, { now });
        const decisionHttp = checkScope(scope, `http://${d.host}${d.pathTemplate.replace(/\{[^}]*\}|:[A-Za-z_]\w*/g, 'x')}`, { now });
        if (!decision.inScope && !decisionHttp.inScope) {
          refused.total++;
          bump(refused.byReason, decision.reason);
          bump(refused.byHost, d.host);
          continue;
        }
      }
      const key = surfaceKey(d.method, d.pathTemplate);
      keep.set(`${d.host ?? ''} ${key}`, { ...d, key });
    }
    const existing = await this.prisma.declaredEndpoint.findMany({ where: { programId }, select: { host: true, key: true } });
    const known = new Set(existing.map((e) => `${e.host} ${e.key}`));
    const fresh = [...keep.entries()].filter(([k]) => !known.has(k)).map(([, v]) => v);
    const summary: ImportSummary = {
      importRunId: null,
      dryRun,
      adapter: source.adapter,
      fileName: source.fileName,
      fileSha256: source.fileSha256,
      totalEntries: items.length,
      kept: fresh.length,
      duplicates: keep.size - fresh.length,
      refused,
      endpoints: { touched: keep.size, new: fresh.length },
    };
    if (dryRun) return summary;
    const runId = await this.prisma.$transaction(async (tx) => {
      const run = await tx.importRun.create({
        data: {
          programId, adapter: source.adapter, fileName: source.fileName, fileSha256: source.fileSha256, fileBytes: source.fileBytes,
          status: 'completed', totalEntries: items.length, keptEntries: fresh.length, duplicateEntries: summary.duplicates,
          refusedEntries: refused.total, refused: { byReason: refused.byReason, byHost: refused.byHost }, finishedAt: new Date(),
        },
      });
      if (fresh.length) {
        await tx.declaredEndpoint.createMany({
          data: fresh.map((d) => ({ programId, method: d.method, host: d.host ?? '', pathTemplate: d.pathTemplate, key: d.key, source: d.source, summary: d.summary ?? null, ...(d.contract && { contract: d.contract as unknown as Prisma.InputJsonValue }) })),
        });
      }
      // A newer version of the document refreshes the contract of operations already known.
      for (const [k, d] of keep) {
        if (known.has(k) && d.contract) await tx.declaredEndpoint.updateMany({ where: { programId, host: d.host ?? '', key: d.key }, data: { contract: d.contract as unknown as Prisma.InputJsonValue } });
      }
      await this.audit.record({ action: 'import.declared', targetType: 'import', targetId: run.id, detail: { programId, ...summary } }, tx);
      return run.id;
    });
    this.events.emit('import.completed', programId, { ...summary, importRunId: runId });
    return { ...summary, importRunId: runId };
  }

  /**
   * The one pipeline every source goes through (files, Caido, future
   * adapters): scope check, redaction, de-duplication, endpoint grouping,
   * one transaction with an import history row.
   */
  async importEntries(
    programId: string,
    entries: HarEntry[],
    source: { adapter: string; fileName: string; fileSha256: string; fileBytes: number },
    dryRun: boolean,
    knownScope?: Program,
  ): Promise<ImportSummary> {
    const scope = knownScope ?? (await this.programs.scopeOf(programId));
    if (scope.killSwitch) throw new ConflictException('The kill switch is on for this program; nothing can be imported');
    const { adapter: adapterId, fileName, fileSha256, fileBytes } = source;
    if (entries.length > this.config.maxEntries) {
      throw new PayloadTooLargeException(`The file has ${entries.length} entries; the limit is ${this.config.maxEntries}`);
    }

    const now = new Date();
    this.events.emit('import.started', programId, { fileName, total: entries.length, dryRun });
    const refused = { total: 0, byReason: {} as Record<string, number>, byHost: {} as Record<string, number> };
    const filtered = { total: 0, byKind: {} as Record<string, number> };
    const prepared: Prepared[] = [];
    /** The kept requests before masking, only when the program keeps session values for the proxy. */
    const unmasked: HarEntry[] = [];
    const keepValues = !dryRun && this.sessionValues.enabled(programId);
    for (const [i, e] of entries.entries()) {
      if (i > 0 && i % 200 === 0) {
        this.events.emit('import.progress', programId, { fileName, processed: i, total: entries.length });
        await new Promise((r) => setImmediate(r));
      }
      const d = checkScope(scope, e.request.url, { now });
      if (d.inScope) {
        // The proxy's own "502" page is not the application's answer (a tool sent through Caido, Burp or ZAP while the target was down).
        const proxy = proxyErrorPage(e);
        if (proxy) {
          filtered.total++;
          bump(filtered.byKind, 'proxy-error-page');
          continue;
        }
        const noise = filteredAs(e, scope.capture);
        if (noise) {
          filtered.total++;
          bump(filtered.byKind, noise);
          continue;
        }
        prepared.push(this.prepare(e));
        if (keepValues) unmasked.push(e);
        continue;
      }
      refused.total++;
      bump(refused.byReason, d.reason);
      let host = '(invalid url)';
      try {
        host = new URL(e.request.url).host;
      } catch {
        // keep placeholder
      }
      bump(refused.byHost, host);
    }

    // Skip what is already stored, and repeats inside this file.
    const existing = new Set<string>();
    for (const keys of chunks([...new Set(prepared.map((p) => p.dedupeKey))], 500)) {
      const rows = await this.prisma.exchange.findMany({
        where: { programId, dedupeKey: { in: keys } },
        select: { dedupeKey: true },
      });
      rows.forEach((r) => existing.add(r.dedupeKey));
    }
    const fresh: Prepared[] = [];
    for (const p of prepared) {
      if (existing.has(p.dedupeKey)) continue;
      existing.add(p.dedupeKey);
      fresh.push(p);
    }

    const groups = new Map<string, EndpointGroup>();
    for (const p of fresh) {
      const key = `${p.method} ${p.host} ${p.pathTemplate}`;
      const g = groups.get(key) ?? {
        method: p.method, host: p.host, pathTemplate: p.pathTemplate,
        first: p.startedAt, last: p.startedAt, hits: 0,
        statuses: new Set<number>(), query: new Set<string>(), body: new Set<string>(),
      };
      g.hits++;
      if (p.startedAt < g.first) g.first = p.startedAt;
      if (p.startedAt > g.last) g.last = p.startedAt;
      g.statuses.add(p.entry.response.status);
      p.query.forEach((q) => g.query.add(q));
      p.body.forEach((b) => g.body.add(b));
      groups.set(key, g);
    }
    const known = await this.prisma.endpoint.findMany({
      where: { programId },
      select: { method: true, host: true, pathTemplate: true },
    });
    const knownKeys = new Set(known.map((k) => `${k.method} ${k.host} ${k.pathTemplate}`));
    const newEndpoints = [...groups.keys()].filter((k) => !knownKeys.has(k)).length;

    const summary: ImportSummary = {
      importRunId: null,
      dryRun,
      adapter: adapterId,
      fileName,
      fileSha256,
      totalEntries: entries.length,
      kept: fresh.length,
      duplicates: prepared.length - fresh.length,
      refused,
      ...(filtered.total > 0 && { filtered }),
      endpoints: { touched: groups.size, new: newEndpoints },
    };

    if (dryRun) {
      await this.audit.record({ action: 'import.previewed', targetType: 'program', targetId: programId, detail: { ...summary } });
      this.events.emit('import.previewed', programId, { ...summary });
      return summary;
    }

    try {
      const runId = await this.prisma.$transaction(
        async (tx) => {
          const run = await tx.importRun.create({
            data: {
              programId, adapter: adapterId, fileName, fileSha256, fileBytes,
              status: 'completed', totalEntries: entries.length, keptEntries: fresh.length,
              duplicateEntries: summary.duplicates, refusedEntries: refused.total,
              refused: { byReason: refused.byReason, byHost: refused.byHost, ...(filtered.total > 0 && { filtered }) }, finishedAt: new Date(),
            },
          });
          const endpointIds = new Map<string, string>();
          for (const [key, g] of groups) {
            const where = { programId_method_host_pathTemplate: { programId, method: g.method, host: g.host, pathTemplate: g.pathTemplate } };
            const prev = await tx.endpoint.findUnique({ where });
            const row = prev
              ? await tx.endpoint.update({
                  where: { id: prev.id },
                  data: {
                    hitCount: { increment: g.hits },
                    firstSeenAt: g.first < prev.firstSeenAt ? g.first : prev.firstSeenAt,
                    lastSeenAt: g.last > prev.lastSeenAt ? g.last : prev.lastSeenAt,
                    statuses: merge(prev.statuses, g.statuses),
                    queryParams: merge(prev.queryParams, g.query),
                    bodyParams: merge(prev.bodyParams, g.body),
                  },
                })
              : await tx.endpoint.create({
                  data: {
                    programId, method: g.method, host: g.host, pathTemplate: g.pathTemplate,
                    firstSeenAt: g.first, lastSeenAt: g.last, hitCount: g.hits,
                    statuses: merge([], g.statuses), queryParams: merge([], g.query), bodyParams: merge([], g.body),
                  },
                });
            endpointIds.set(key, row.id);
          }
          for (const batch of chunks(fresh, 500)) {
            await tx.exchange.createMany({
              data: batch.map((p) => ({
                programId, importRunId: run.id,
                endpointId: endpointIds.get(`${p.method} ${p.host} ${p.pathTemplate}`)!,
                dedupeKey: p.dedupeKey, method: p.method, url: p.entry.request.url, host: p.host, path: p.path,
                status: p.entry.response.status, mimeType: p.entry.response.content.mimeType ?? null,
                startedAt: p.startedAt, durationMs: p.entry.time,
                requestBytes: p.requestBytes, responseBytes: p.responseBytes,
                wsMessages: wsMessages(p.entry).length,
                entry: p.entry as unknown as Prisma.InputJsonValue,
              })),
            });
          }
          await this.audit.record(
            { action: 'import.completed', targetType: 'import', targetId: run.id, detail: { programId, ...summary, importRunId: run.id } },
            tx,
          );
          return run.id;
        },
        { timeout: 120_000 },
      );
      this.sessionValues.keep(programId, unmasked);
      const done = { ...summary, importRunId: runId, ...(PICKED_BY_HAND.has(adapterId) && { endpointIds: await this.endpointsOf(programId, prepared.map((p) => p.dedupeKey)) }) };
      this.events.emit('import.completed', programId, { ...done });
      return done;
    } catch (err) {
      const message = err instanceof Error ? err.message.slice(0, 500) : 'unknown error';
      const run = await this.prisma.importRun.create({
        data: {
          programId, adapter: adapterId, fileName, fileSha256, fileBytes,
          status: 'failed', totalEntries: entries.length, refusedEntries: refused.total,
          refused: { byReason: refused.byReason, byHost: refused.byHost }, error: message, finishedAt: new Date(),
        },
      });
      await this.audit.record({ action: 'import.failed', targetType: 'import', targetId: run.id, detail: { programId, error: message } });
      this.events.emit('import.failed', programId, { fileName, error: message });
      throw err;
    }
  }

  /** The endpoints of stored requests, whether this import added them or they were there already. */
  private async endpointsOf(programId: string, dedupeKeys: string[]) {
    const rows = await this.prisma.exchange.findMany({ where: { programId, dedupeKey: { in: dedupeKeys.slice(0, 50) } }, select: { endpointId: true }, distinct: ['endpointId'] });
    return rows.flatMap((r) => r.endpointId ?? []);
  }

  history(programId: string) {
    return this.prisma.importRun.findMany({ where: { programId }, orderBy: { startedAt: 'desc' }, take: 100 });
  }
}

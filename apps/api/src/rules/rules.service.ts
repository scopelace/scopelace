import { BadRequestException, ConflictException, HttpException, Inject, Injectable, NotFoundException, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { evaluateRule, findChecks, focusOf, type HarEntry, parseRule, RULE_OPS, RULE_TARGETS, type RuleDefinition, RuleDefinition as RuleDefinitionSchema, RULE_PACKS, STARTER_RULES, suggestPacks, ZodError } from '@scopelace/core';
import type { Subscription } from 'rxjs';
import { ModelRouter } from '../ai/model-router';
import { ChecksService } from '../checks/checks.service';
import { AiService } from '../ai/ai.service';
import { AuditService } from '../audit/audit.service';
import { APP_CONFIG, type AppConfig } from '../config';
import { EventsService } from '../events/events.service';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';

const TEST_LIMIT = 3000;
const RUN_LIMIT = 20_000;
const SHOWN = 50;
/** Most endpoints queued for automatic analysis per import. */
const AUTO_BATCH = 25;

type Hit = { exchangeId: string | null; endpointId: string; method: string; path: string; status: number | null; reasons: string[] };

const issues = (e: unknown) => (e instanceof ZodError ? e.issues.map((i) => `${i.path.join('.') || 'rule'}: ${i.message}`).join('; ') : (e as Error).message);

const RULE_SYSTEM = [
  'You write watch rules for ScopeLace, a tool that inspects already-captured, redacted HTTP traffic.',
  'Answer with ONE JSON object and nothing else, shaped like:',
  '{"name": "short title", "description": "one sentence", "severity": "info|low|medium|high|critical",',
  ' "definition": {"on": "exchange" | "new-endpoint", "scope": {"methods": ["POST"], "path": "/api/**"},',
  '  "all": [conditions that must all hold], "any": [conditions of which one must hold]}}',
  `A condition is {"target": one of ${RULE_TARGETS.join(', ')}, "header": "header name (only for headers targets, optional)",`,
  ` "op": one of ${RULE_OPS.join(', ')}, "value": string | number | list, "caseSensitive": false}.`,
  'Rules: regex values are JavaScript regular expressions under 200 characters, without nested repetition like (a+)+ and without back-references.',
  'Secrets appear as [REDACTED:kind:fingerprint]; match on that marker, never on real secret values.',
  'Use scope.path globs (* within a segment, ** across segments). Prefer few, precise conditions. Omit "scope" keys you do not need.',
  'Never add anything that sends requests: the rule only reads stored traffic.',
].join('\n');

/**
 * Watch rules: run on every import, on demand, or as a dry test over stored
 * traffic. The local model can draft a rule from plain language or from a
 * finding; the draft is shown and tested before anything is saved, and a
 * rule is data, never code.
 */
@Injectable()
export class RulesService implements OnApplicationBootstrap, OnApplicationShutdown {
  private sub?: Subscription;

  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly router: ModelRouter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly ai: AiService,
    private readonly checks: ChecksService,
  ) {}

  /** The rule packs, and which of their rules this program already has. */
  /**
   * Every pack with its state for this program (how many of its rules are
   * installed and switched on, how often they matched) and whether the
   * traffic suggests it (a cookie, header or path typical of that stack).
   */
  async packs(programId: string) {
    const rows = await this.prisma.watchRule.findMany({
      where: { OR: [{ programId }, { programId: null }] },
      select: { name: true, enabled: true, source: true, _count: { select: { matches: { where: { programId } } } } },
    });
    const byName = new Map(rows.map((r) => [r.name, r]));
    const suggestions = new Map((await this.stackSuggestions(programId)).map((x) => [x.pack, x]));
    // A program set up for QA gets the QA checks suggested first, whatever the stack.
    const focus = focusOf(await this.programs.scopeOf(programId).catch(() => null));
    // A program set up for QA gets both QA packs suggested first, whatever the stack.
    for (const pack of ['qa-checks', 'qa-quality']) {
      if (focus !== 'security' && !suggestions.has(pack)) suggestions.set(pack, { pack, reasons: [focus === 'qa' ? 'This program is set up for QA' : 'This program covers QA too'], hits: 0 });
    }
    const order = (id: string) => (focus === 'qa' && id.startsWith('qa-') ? -1 : 0);
    return [...RULE_PACKS].sort((a, b) => order(a.id) - order(b.id)).map((p) => {
      const rules = p.rules.map((x) => {
        const row = byName.get(x.name);
        return { ref: x.ref, name: x.name, description: x.description, severity: x.severity, installed: Boolean(row), enabled: row?.enabled ?? false, matches: row?._count.matches ?? 0 };
      });
      const s = suggestions.get(p.id);
      return {
        id: p.id,
        name: p.name,
        source: p.source,
        installed: rules.filter((x) => x.installed).length,
        enabled: rules.filter((x) => x.enabled).length,
        matches: rules.reduce((a, x) => a + x.matches, 0),
        suggested: s ? { reasons: s.reasons, hits: s.hits } : null,
        rules,
      };
    });
  }

  /** Stack signals in the latest requests (cookies, headers, paths, the start of bodies). */
  private async stackSuggestions(programId: string) {
    const recent = await this.prisma.exchange.findMany({ where: { programId }, orderBy: { startedAt: 'desc' }, take: 400, select: { url: true, entry: true } });
    return suggestPacks(
      recent.map((x) => {
        const e = x.entry as unknown as HarEntry;
        let path = x.url;
        try {
          const u = new URL(x.url);
          path = `${u.pathname}${u.search}`;
        } catch {
          // keep the URL
        }
        return { path, requestHeaders: e.request.headers, responseHeaders: e.response.headers, bodyHead: e.response.content.text?.slice(0, 4096) };
      }),
    );
  }

  /** Switch every rule of an installed pack on or off for this program, in one go. */
  async setPackEnabled(programId: string, packId: string, enabled: unknown) {
    if (typeof enabled !== 'boolean') throw new BadRequestException('Send {"enabled": true|false}');
    const pack = RULE_PACKS.find((p) => p.id === packId);
    if (!pack) throw new NotFoundException('Unknown rule pack');
    const { count } = await this.prisma.watchRule.updateMany({ where: { programId, name: { in: pack.rules.map((x) => x.name) } }, data: { enabled } });
    await this.audit.record({ action: enabled ? 'rule.pack-on' : 'rule.pack-off', targetType: 'program', targetId: programId, detail: { pack: pack.id, rules: count } });
    return { pack: pack.id, changed: count, enabled };
  }

  /** Remove an installed pack's rules (and their matches) from this program. */
  async removePack(programId: string, packId: string) {
    const pack = RULE_PACKS.find((p) => p.id === packId);
    if (!pack) throw new NotFoundException('Unknown rule pack');
    const { count } = await this.prisma.watchRule.deleteMany({ where: { programId, name: { in: pack.rules.map((x) => x.name) } } });
    await this.audit.record({ action: 'rule.pack-removed', targetType: 'program', targetId: programId, detail: { pack: pack.id, rules: count } });
    return { pack: pack.id, removed: count };
  }

  /** Switch a pack on: its rules are added to this program (ones it already has are skipped) and run over stored traffic. */
  async installPack(programId: string, packId: string) {
    await this.programs.get(programId);
    const pack = RULE_PACKS.find((p) => p.id === packId);
    if (!pack) throw new NotFoundException('Unknown rule pack');
    const have = new Set((await this.prisma.watchRule.findMany({ where: { OR: [{ programId }, { programId: null }] }, select: { name: true } })).map((r) => r.name));
    let added = 0;
    for (const x of pack.rules) {
      if (have.has(x.name)) continue;
      const row = await this.prisma.watchRule.create({
        data: { programId, name: x.name, description: `${x.ref} · ${x.description}`, severity: x.severity, definition: x.definition as unknown as Prisma.InputJsonValue, source: `pack:${pack.id}` },
      });
      await this.run(programId, row.id);
      added++;
    }
    await this.audit.record({ action: 'rule.pack-installed', targetType: 'program', targetId: programId, detail: { pack: pack.id, added } });
    return { pack: pack.id, added };
  }

  onApplicationBootstrap() {
    this.sub = this.events.stream().subscribe((e) => {
      if (e.type === 'import.completed' && e.programId && typeof e.data?.['importRunId'] === 'string' && !e.data['dryRun']) {
        void this.onImport(e.programId, e.data['importRunId']).catch(() => undefined);
      }
    });
  }

  onApplicationShutdown() {
    this.sub?.unsubscribe();
  }

  starters() {
    return STARTER_RULES;
  }

  async list(programId: string) {
    await this.programs.get(programId);
    const rules = await this.prisma.watchRule.findMany({ where: { OR: [{ programId }, { programId: null }] }, orderBy: { createdAt: 'asc' } });
    const counts = await this.prisma.ruleMatch.groupBy({ by: ['ruleId', 'status'], where: { programId }, _count: { _all: true } });
    return rules.map((r) => {
      const mine = counts.filter((c) => c.ruleId === r.id);
      return { ...r, matches: { total: mine.reduce((a, c) => a + c._count._all, 0), new: mine.find((c) => c.status === 'new')?._count._all ?? 0 } };
    });
  }

  private clean(body: Record<string, unknown>) {
    try {
      return parseRule(body);
    } catch (e) {
      throw new BadRequestException(`The rule is not valid: ${issues(e)}`);
    }
  }

  /**
   * Your own rules as a pack file to share (a GitHub repository, a team
   * folder): name, description, severity and the definition. The built-in
   * packs are left out; everyone has them already.
   */
  async exportPack(programId: string) {
    await this.programs.get(programId);
    const rows = await this.prisma.watchRule.findMany({ where: { OR: [{ programId }, { programId: null }], source: { notIn: ['starter', 'pack'] } }, orderBy: { createdAt: 'asc' } });
    const packNames = new Set(RULE_PACKS.flatMap((p) => p.rules.map((r) => r.name)));
    const rules = rows.filter((r) => !packNames.has(r.name)).map((r) => ({ name: r.name, ...(r.description && { description: r.description }), severity: r.severity, definition: r.definition }));
    await this.audit.record({ action: 'rule.pack-exported', targetType: 'program', targetId: programId, detail: { rules: rules.length } });
    return { format: 'scopelace-rule-pack', version: 1, name: `Rules from ${programId}`, createdAt: new Date().toISOString(), rules };
  }

  /**
   * A pack file someone shared. Every rule passes the same checks as one you
   * write (shape, limits, patterns that could hang) and arrives switched off,
   * so nothing runs before you have read it. Names you already have are skipped.
   */
  async importPack(programId: string, body: unknown) {
    await this.programs.get(programId);
    const pack = (body ?? {}) as { format?: unknown; rules?: unknown };
    if (pack.format !== 'scopelace-rule-pack' || !Array.isArray(pack.rules)) throw new BadRequestException('Not a ScopeLace rule pack file (format "scopelace-rule-pack")');
    if (pack.rules.length > 500) throw new BadRequestException('A pack holds at most 500 rules');
    const have = new Set((await this.prisma.watchRule.findMany({ where: { OR: [{ programId }, { programId: null }] }, select: { name: true } })).map((r) => r.name));
    const added: string[] = [];
    const skipped: string[] = [];
    const invalid: { name: string; why: string }[] = [];
    for (const raw of pack.rules as Record<string, unknown>[]) {
      const name = typeof raw?.['name'] === 'string' ? raw['name'].slice(0, 120) : '(no name)';
      let parsed;
      try {
        parsed = parseRule(raw);
      } catch (e) {
        invalid.push({ name, why: issues(e) });
        continue;
      }
      if (have.has(parsed.meta.name)) {
        skipped.push(parsed.meta.name);
        continue;
      }
      await this.prisma.watchRule.create({ data: { programId, name: parsed.meta.name, description: parsed.meta.description ?? null, severity: parsed.meta.severity, definition: parsed.definition as unknown as Prisma.InputJsonValue, source: 'manual', enabled: false, author: 'imported pack' } });
      have.add(parsed.meta.name);
      added.push(parsed.meta.name);
    }
    await this.audit.record({ action: 'rule.pack-imported', targetType: 'program', targetId: programId, detail: { added: added.length, skipped: skipped.length, invalid: invalid.length } });
    return { added, skipped, invalid };
  }

  async create(programId: string, body: Record<string, unknown>) {
    await this.programs.get(programId);
    const { meta, definition } = this.clean(body);
    const source = ['manual', 'ai', 'starter', 'finding'].includes(String(body['source'])) ? String(body['source']) : 'manual';
    const row = await this.prisma.watchRule.create({
      data: {
        programId: body['allPrograms'] === true ? null : programId,
        name: meta.name,
        description: meta.description ?? null,
        severity: meta.severity,
        definition: definition as unknown as Prisma.InputJsonValue,
        source,
        prompt: typeof body['prompt'] === 'string' ? body['prompt'].slice(0, 1000) : null,
      },
    });
    await this.audit.record({ action: 'rule.created', targetType: 'rule', targetId: row.id, detail: { programId, source } });
    await this.run(programId, row.id);
    return row;
  }

  private async rule(programId: string, id: string) {
    const r = await this.prisma.watchRule.findFirst({ where: { id, OR: [{ programId }, { programId: null }] } });
    if (!r) throw new NotFoundException('Rule not found');
    return r;
  }

  async update(programId: string, id: string, body: Record<string, unknown>) {
    const r = await this.rule(programId, id);
    const data: Prisma.WatchRuleUpdateInput = {};
    if (typeof body['enabled'] === 'boolean') data.enabled = body['enabled'];
    if (body['definition'] !== undefined || body['name'] !== undefined || body['severity'] !== undefined) {
      const { meta, definition } = this.clean({ name: r.name, severity: r.severity, description: r.description ?? undefined, definition: r.definition, ...body });
      Object.assign(data, { name: meta.name, severity: meta.severity, description: meta.description ?? null, definition: definition as unknown as Prisma.InputJsonValue });
    }
    const out = await this.prisma.watchRule.update({ where: { id }, data });
    await this.audit.record({ action: 'rule.updated', targetType: 'rule', targetId: id, detail: { programId } });
    return out;
  }

  async remove(programId: string, id: string) {
    await this.rule(programId, id);
    await this.prisma.watchRule.delete({ where: { id } });
    await this.audit.record({ action: 'rule.deleted', targetType: 'rule', targetId: id, detail: { programId } });
    return { ok: true };
  }

  /** Evaluates one rule over exchanges (or endpoints, for new-endpoint rules). */
  private async evaluate(programId: string, def: RuleDefinition, opts: { importRunId?: string; limit: number }): Promise<{ scanned: number; hits: Hit[] }> {
    if (def.on === 'new-endpoint') {
      let endpoints = await this.prisma.endpoint.findMany({ where: { programId }, select: { id: true, method: true, host: true, pathTemplate: true } });
      if (opts.importRunId) {
        // New in this import: every exchange of the endpoint came with it.
        const inRun = new Set((await this.prisma.exchange.findMany({ where: { programId, importRunId: opts.importRunId }, select: { endpointId: true }, distinct: ['endpointId'] })).map((x) => x.endpointId));
        const older = new Set((await this.prisma.exchange.findMany({ where: { programId, endpointId: { in: [...inRun] }, importRunId: { not: opts.importRunId } }, select: { endpointId: true }, distinct: ['endpointId'] })).map((x) => x.endpointId));
        endpoints = endpoints.filter((e) => inRun.has(e.id) && !older.has(e.id));
      }
      const hits: Hit[] = [];
      for (const e of endpoints) {
        const r = evaluateRule(def, { method: e.method, host: e.host, path: e.pathTemplate, pathTemplate: e.pathTemplate });
        if (r.matched) hits.push({ exchangeId: null, endpointId: e.id, method: e.method, path: e.pathTemplate, status: null, reasons: r.reasons });
      }
      return { scanned: endpoints.length, hits };
    }
    const rows = await this.prisma.exchange.findMany({
      where: { programId, ...(opts.importRunId && { importRunId: opts.importRunId }) },
      select: { id: true, endpointId: true, method: true, host: true, path: true, status: true, entry: true, endpoint: { select: { pathTemplate: true } } },
      orderBy: { startedAt: 'desc' },
      take: opts.limit,
    });
    const hits: Hit[] = [];
    for (const x of rows) {
      const r = evaluateRule(def, { method: x.method, host: x.host, path: x.path, pathTemplate: x.endpoint.pathTemplate, entry: x.entry as unknown as HarEntry });
      if (r.matched) hits.push({ exchangeId: x.id, endpointId: x.endpointId, method: x.method, path: x.path, status: x.status, reasons: r.reasons });
    }
    return { scanned: rows.length, hits };
  }

  /** A dry run over stored traffic: nothing is saved. */
  async test(programId: string, body: Record<string, unknown>) {
    await this.programs.get(programId);
    let def: RuleDefinition;
    try {
      def = RuleDefinitionSchema.parse(body['definition'] ?? body);
    } catch (e) {
      throw new BadRequestException(`The rule is not valid: ${issues(e)}`);
    }
    const { scanned, hits } = await this.evaluate(programId, def, { limit: TEST_LIMIT });
    return { scanned, matched: hits.length, sample: hits.slice(0, SHOWN) };
  }

  private async store(programId: string, ruleId: string, hits: Hit[]) {
    let added = 0;
    for (const h of hits) {
      const dedupeKey = h.exchangeId ?? `endpoint:${h.endpointId}`;
      try {
        await this.prisma.ruleMatch.create({ data: { ruleId, programId, exchangeId: h.exchangeId, endpointId: h.endpointId, reasons: h.reasons, dedupeKey } });
        added += 1;
      } catch {
        /* already recorded */
      }
    }
    return added;
  }

  /** Runs a saved rule (or every enabled rule) over all stored traffic of the program. */
  async run(programId: string, ruleId?: string) {
    await this.programs.get(programId);
    const rules = ruleId ? [await this.rule(programId, ruleId)] : await this.prisma.watchRule.findMany({ where: { enabled: true, OR: [{ programId }, { programId: null }] } });
    let added = 0;
    for (const r of rules) {
      const { hits } = await this.evaluate(programId, r.definition as unknown as RuleDefinition, { limit: RUN_LIMIT });
      added += await this.store(programId, r.id, hits);
    }
    return { rules: rules.length, added };
  }

  /** After each import: only the exchanges and endpoints that import brought. */
  async onImport(programId: string, importRunId: string) {
    const rules = await this.prisma.watchRule.findMany({ where: { enabled: true, OR: [{ programId }, { programId: null }] } });
    let added = 0;
    let high = 0;
    const highEndpoints = new Set<string>();
    for (const r of rules) {
      const { hits } = await this.evaluate(programId, r.definition as unknown as RuleDefinition, { importRunId, limit: RUN_LIMIT });
      const n = await this.store(programId, r.id, hits);
      added += n;
      if (n && (r.severity === 'high' || r.severity === 'critical')) {
        high += n;
        const fresh = await this.prisma.ruleMatch.findMany({ where: { programId, ruleId: r.id, status: 'new' }, select: { endpointId: true }, orderBy: { createdAt: 'desc' }, take: n });
        fresh.forEach((m) => m.endpointId && highEndpoints.add(m.endpointId));
      }
    }
    if (added) this.events.emit('rules.matched', programId, { added, high, rules: rules.length });
    await this.autoAnalyse(programId, importRunId, highEndpoints).catch(() => undefined);
    return { added };
  }

  /**
   * After an import: the local model triages endpoints that are new and not
   * yet analysed, and takes a deeper look at endpoints with new high or
   * critical matches. Best-effort: without Ollama, or over the queue budget,
   * nothing is queued and nothing fails. Each program can switch it off.
   */
  private async autoAnalyse(programId: string, importRunId: string, highEndpoints: Set<string>) {
    const scope = await this.programs.scopeOf(programId);
    const want = { newEndpoints: scope.analysis?.newEndpoints ?? true, highMatches: scope.analysis?.highMatches ?? true, events: scope.analysis?.events ?? true };
    if (scope.killSwitch || !this.config.autoAnalysis) return;
    if (want.newEndpoints) {
      const touched = await this.prisma.exchange.findMany({ where: { programId, importRunId }, select: { endpointId: true }, distinct: ['endpointId'] });
      const ids = touched.map((t) => t.endpointId);
      const looked = new Set((await this.prisma.aiJob.findMany({ where: { programId, endpointId: { in: ids } }, select: { endpointId: true } })).map((j) => j.endpointId));
      const fresh = ids.filter((id) => !looked.has(id)).slice(0, AUTO_BATCH);
      if (fresh.length) await this.ai.enqueue(programId, { task: 'triage', endpointIds: fresh }).catch(() => undefined);
    }
    if (want.highMatches && highEndpoints.size) {
      const deep = new Set((await this.prisma.aiJob.findMany({ where: { programId, task: 'deep', endpointId: { in: [...highEndpoints] } }, select: { endpointId: true } })).map((j) => j.endpointId));
      const ids = [...highEndpoints].filter((id) => !deep.has(id)).slice(0, AUTO_BATCH);
      if (ids.length) await this.ai.enqueue(programId, { task: 'deep', endpointIds: ids }).catch(() => undefined);
    }
    if (want.events) await this.analyseEvents(programId, importRunId).catch(() => undefined);
  }

  /**
   * The model looks again only when something new happened in this import,
   * not on every request: a secret-looking field, a new error or a jump in
   * server errors, a change in how login answers, an object route only one
   * test user has called. An endpoint already triaged since then is skipped.
   */
  private async analyseEvents(programId: string, importRunId: string) {
    const since = (await this.prisma.exchange.aggregate({ where: { importRunId }, _min: { startedAt: true } }))._min.startedAt;
    if (!since) return;
    const input = await this.checks.input(programId, since);
    if (!input.since) return;
    const WHY: Partial<Record<string, string>> = { 'sensitive-field': 'secret-looking field in a response', 'one-user': 'only one test user called it', 'verbose-error': 'new error with internal details', 'login-changed': 'login answers differently', 'error-spike': 'server errors jumped', 'field-change': 'response changed' };
    const because: Record<string, string> = {};
    // Checks the person hid never queue the model.
    for (const c of (await this.checks.split(programId, findChecks(input))).shown) {
      if (!c.isNew || !WHY[c.kind]) continue;
      for (const e of c.endpoints) because[e.id] ??= `New: ${WHY[c.kind]}`;
    }
    const ids = Object.keys(because);
    if (!ids.length) return;
    const recent = new Set((await this.prisma.aiJob.findMany({ where: { programId, endpointId: { in: ids }, task: 'triage', createdAt: { gte: since } }, select: { endpointId: true } })).map((j) => j.endpointId));
    const fresh = ids.filter((id) => !recent.has(id)).slice(0, AUTO_BATCH);
    if (fresh.length) await this.ai.enqueue(programId, { task: 'triage', endpointIds: fresh, because: Object.fromEntries(fresh.map((id) => [id, because[id]!])) });
  }

  async matches(programId: string, q: { ruleId?: string; status?: string }) {
    await this.programs.get(programId);
    const rows = await this.prisma.ruleMatch.findMany({
      where: { programId, ...(q.ruleId && { ruleId: q.ruleId }), ...(q.status && ['new', 'reviewed', 'dismissed'].includes(q.status) && { status: q.status }) },
      orderBy: { createdAt: 'desc' },
      take: 500,
      include: { rule: { select: { name: true, severity: true } } },
    });
    const eps = await this.prisma.endpoint.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.endpointId).filter(Boolean) as string[])] } }, select: { id: true, method: true, host: true, pathTemplate: true } });
    const byId = new Map(eps.map((e) => [e.id, e]));
    return rows.map((r) => ({ ...r, endpoint: r.endpointId ? (byId.get(r.endpointId) ?? null) : null }));
  }

  async setMatch(programId: string, id: string, status: unknown) {
    if (!['new', 'reviewed', 'dismissed'].includes(String(status))) throw new BadRequestException('status must be new, reviewed or dismissed');
    const m = await this.prisma.ruleMatch.findFirst({ where: { id, programId } });
    if (!m) throw new NotFoundException('Match not found');
    return this.prisma.ruleMatch.update({ where: { id }, data: { status: String(status) } });
  }

  /**
   * The local model drafts a rule. The answer is parsed and validated like a
   * hand-written rule; an invalid answer is sent back once with the error.
   * The draft is returned with a dry run; saving it is a separate, explicit step.
   */
  async draft(programId: string, body: { prompt?: unknown; hypothesisId?: unknown }) {
    await this.programs.get(programId);
    let ask = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 1000) : '';
    if (typeof body.hypothesisId === 'string') {
      const h = await this.prisma.hypothesis.findFirst({ where: { id: body.hypothesisId, programId }, include: { endpoint: true } });
      if (!h) throw new NotFoundException('Finding not found');
      const sample = await this.prisma.exchange.findFirst({ where: { endpointId: h.endpointId }, orderBy: { startedAt: 'desc' }, select: { entry: true } });
      const e = sample?.entry as unknown as HarEntry | undefined;
      ask = [
        `Write a rule that finds other places with the same weakness as this finding, in future traffic.`,
        `Finding: ${h.title}. ${h.rationale.slice(0, 600)}`,
        `Endpoint: ${h.endpoint.method} ${h.endpoint.pathTemplate}`,
        e ? `Example request body (masked): ${(e.request.postData?.text ?? '').slice(0, 400)}` : '',
        e ? `Example response (masked): HTTP ${e.response.status} ${(e.response.content.text ?? '').slice(0, 600)}` : '',
        ask ? `Extra instruction: ${ask}` : '',
      ].filter(Boolean).join('\n');
    }
    if (ask.length < 8) throw new BadRequestException('Describe what the rule should find (a sentence is enough)');
    const system = RULE_SYSTEM;
    const model = this.config.models.triage;
    let lastError = '';
    let content = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      const user = attempt === 0 ? ask : `${ask}\n\nYour previous answer was not valid: ${lastError}\nPrevious answer: ${content.slice(0, 1500)}\nAnswer again with corrected JSON only.`;
      try {
        content = (await this.router.chat({ programId, job: 'rules', localModel: model, system, user })).content;
      } catch (e) {
        if (e instanceof HttpException) throw e;
        throw new ConflictException(`The local model is not reachable (${(e as Error).message}). Start Ollama, or write the rule by hand.`);
      }
      try {
        const raw = JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1)) as Record<string, unknown>;
        const { meta, definition } = parseRule(raw);
        const test = await this.evaluate(programId, definition, { limit: TEST_LIMIT });
        await this.audit.record({ action: 'rule.drafted', targetType: 'program', targetId: programId, detail: { model, attempts: attempt + 1, fromFinding: typeof body.hypothesisId === 'string' } });
        return { model, attempts: attempt + 1, rule: { ...meta, definition }, prompt: ask, test: { scanned: test.scanned, matched: test.hits.length, sample: test.hits.slice(0, SHOWN) } };
      } catch (e) {
        lastError = issues(e);
      }
    }
    throw new BadRequestException(`The local model did not produce a valid rule (${lastError}). Try rewording, or write it by hand.`);
  }

  /**
   * Rules the local model proposes for this app, from a profile of the stored
   * (redacted) traffic: endpoints, status codes, header and field names. Each
   * proposal is checked and test-run over the traffic before it is shown;
   * nothing is saved until the person adds it. Rules only read stored traffic.
   */
  async suggest(programId: string) {
    await this.programs.get(programId);
    const [eps, existing, sample] = await Promise.all([
      this.prisma.endpoint.findMany({ where: { programId }, orderBy: { hitCount: 'desc' }, take: 120, select: { method: true, host: true, pathTemplate: true, statuses: true, queryParams: true, bodyParams: true } }),
      this.prisma.watchRule.findMany({ where: { programId }, select: { name: true } }),
      this.prisma.exchange.findMany({ where: { programId }, orderBy: { startedAt: 'desc' }, take: 300, select: { entry: true } }),
    ]);
    if (!eps.length) throw new BadRequestException('Import or sync some traffic first: suggestions come from what the app does.');
    const headers = new Map<string, number>();
    const fields = new Map<string, number>();
    for (const x of sample) {
      const e = x.entry as unknown as HarEntry;
      for (const h of e.response.headers ?? []) headers.set(h.name.toLowerCase(), (headers.get(h.name.toLowerCase()) ?? 0) + 1);
      const body = e.response.content?.text ?? '';
      for (const m of body.slice(0, 4000).matchAll(/"([A-Za-z_][\w-]{1,40})"\s*:/g)) fields.set(m[1]!, (fields.get(m[1]!) ?? 0) + 1);
    }
    const top = (m: Map<string, number>, n: number) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k]) => k).join(', ');
    const profile = [
      'Endpoints (method host path · statuses · parameters):',
      ...eps.map((e) => `${e.method} ${e.host}${e.pathTemplate} · ${(e.statuses as number[]).join('/')}${[...(e.queryParams as string[]), ...(e.bodyParams as string[])].length ? ` · ${[...(e.queryParams as string[]), ...(e.bodyParams as string[])].slice(0, 8).join(', ')}` : ''}`),
      `Response headers seen: ${top(headers, 40)}`,
      `JSON fields in responses: ${top(fields, 60)}`,
      existing.length ? `Rules it already has (do not repeat): ${existing.map((r) => r.name).slice(0, 80).join('; ')}` : '',
    ].filter(Boolean).join('\n').slice(0, 14_000);
    const focus = focusOf(await this.programs.scopeOf(programId).catch(() => null));
    const LOOK_FOR = {
      security: 'sensitive fields returned where they should not be, internal or admin paths, version or debug headers, error formats, IDs that identify other users, state-changing calls without a CSRF header, and similar.',
      qa: 'functional problems a QA team cares about: error answers from calls the app makes, validation rejections, fields that should always be present, deprecated endpoints, slow or empty responses, inconsistent status codes or content types, and similar.',
      both: 'both security signals (sensitive fields, internal paths, debug headers, IDs of other users) and functional problems (error answers, validation rejections, missing fields, deprecated endpoints, inconsistent status codes).',
    } as const;
    const ask = [
      'Propose up to 5 watch rules specific to THIS application that would flag responses or requests worth a manual look in future traffic:',
      LOOK_FOR[focus],
      'Answer with ONE JSON object: {"rules": [rule, ...]} where each rule has the shape described. Each rule needs a one-sentence description saying what to look at by hand.',
      '',
      profile,
    ].join('\n');
    const model = this.config.models.triage;
    let content: string;
    try {
      content = (await this.router.chat({ programId, job: 'rules', localModel: model, system: RULE_SYSTEM, user: ask })).content;
    } catch (e) {
      if (e instanceof HttpException) throw e;
      throw new ConflictException(`The local model is not reachable (${(e as Error).message}). Start Ollama, or pick a rule pack instead.`);
    }
    let raw: unknown[];
    try {
      const obj = JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1)) as { rules?: unknown };
      raw = Array.isArray(obj.rules) ? obj.rules.slice(0, 5) : [];
    } catch {
      throw new ConflictException('The local model did not answer with JSON. Try again.');
    }
    const have = new Set(existing.map((r) => r.name.toLowerCase()));
    const rules: { rule: ReturnType<typeof parseRule>['meta'] & { definition: RuleDefinition }; test: { scanned: number; matched: number } }[] = [];
    const dropped: string[] = [];
    for (const r of raw) {
      try {
        const { meta, definition } = parseRule(r);
        if (have.has(meta.name.toLowerCase())) continue;
        const t = await this.evaluate(programId, definition, { limit: TEST_LIMIT });
        rules.push({ rule: { ...meta, definition }, test: { scanned: t.scanned, matched: t.hits.length } });
      } catch (e) {
        dropped.push(issues(e).slice(0, 200));
      }
    }
    await this.audit.record({ action: 'rule.suggested', targetType: 'program', targetId: programId, detail: { model, proposed: raw.length, valid: rules.length } });
    return { model, rules, dropped };
  }
}

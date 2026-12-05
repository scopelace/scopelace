import { BadRequestException, Body, Controller, Delete, Get, Inject, Injectable, NotFoundException, Param, Patch, Post, Put, Req, Res } from '@nestjs/common';
import { casesFromCsv, changedSince, credentialsOf, expectedStatuses, type HarEntry, isObjectRoute, meetsExpected, normTag, parseTestResults, type Redactor, splitSteps, suggestCases, type SuggestedCase, type SuggestInput, suiteTag, surfaceKey, type TestResult, UnsafeXmlError } from '@scopelace/core';
import type { Request, Response } from 'express';
import { AuditService } from '../audit/audit.service';
import { REDACTOR } from '../common/redactor.provider';
import { APP_CONFIG, type AppConfig } from '../config';
import { PrismaService } from '../prisma/prisma.service';
import { InsightService } from '../insight/insight.service';
import { exchangeEvidence } from '../inventory/evidence';
import { ProgramsService } from '../programs/programs.service';
import { teamName } from '../team/whoami';

/*
 * Test cases: what to do on an endpoint and what should happen, tagged by
 * suite (smoke, regression), with the latest result. A failed case can log
 * its defect in one step. Imported from and exported to the CSV layouts of
 * TestRail, Xray and Zephyr. Saved with each test run and compared per case.
 */

const RESULTS: TestResult[] = ['passed', 'failed', 'blocked', 'skipped', 'not-run'];
const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'];
const MAX_CASES = 5000;

type EndpointRef = { id: string; method: string; host: string; pathTemplate: string };
const endpointKey = (e: EndpointRef | null | undefined) => (e ? `${e.method} ${e.host}${e.pathTemplate}` : '');
export const caseKey = (title: string, e: EndpointRef | null | undefined) => `${endpointKey(e)}|${title.trim().toLowerCase()}`;
export const tagsOf = (t: string) => t.split(',').filter(Boolean);

/** A team name as the share files carry it (letters, digits, spaces, . _ - @), or null for anyone. */
export function assigneeOf(v: unknown): string | null {
  if (v === null || v === '') return null;
  if (typeof v !== 'string') throw new BadRequestException('assignee must be a team name or null');
  const t = v.trim().replace(/\s+/g, ' ');
  if (!t) return null;
  if (!/^[\w .@-]{1,40}$/.test(t)) throw new BadRequestException('assignee: up to 40 letters, digits, spaces, . _ - @');
  return t;
}

@Injectable()
export class TestCasesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
    private readonly audit: AuditService,
    @Inject(REDACTOR) private readonly redactor: Redactor,
    private readonly insight: InsightService,
  ) {}

  /**
   * Proposed cases for every endpoint: from the captured traffic, and from the
   * API documentation for endpoints it lists that no traffic reached yet.
   * Each says whether a case with that title already exists on the endpoint.
   */
  async suggestions(programId: string): Promise<{ endpoints: number; suggestions: (SuggestedCase & { key: string; exists: boolean })[] }> {
    await this.programs.get(programId);
    const [insight, rows, declared, existing] = await Promise.all([
      this.insight.endpoints(programId),
      this.prisma.endpoint.findMany({ where: { programId }, select: { id: true, statuses: true, queryParams: true, bodyParams: true } }),
      this.prisma.declaredEndpoint.findMany({ where: { programId }, select: { method: true, host: true, pathTemplate: true, key: true, contract: true } }),
      this.prisma.testCase.findMany({ where: { programId }, select: { key: true } }),
    ]);
    const have = new Set(existing.map((c) => c.key));
    const byId = new Map(rows.map((r) => [r.id, r]));
    const statusesOf = (c: unknown) => (c && typeof c === 'object' ? Object.keys(c as Record<string, unknown>) : []);
    const docFor = (method: string, host: string, path: string) => declared.find((d) => d.key === surfaceKey(method, path) && (d.host === '' || d.host === host));
    const anySignedIn = insight.some((e) => e.roles.some((r) => r.id !== 'anonymous' && r.count > 0));
    const inputs: SuggestInput[] = [];
    const seenKeys = new Set<string>();
    for (const e of insight) {
      if (e.staticAsset) continue;
      const r = byId.get(e.id);
      const params = [...((r?.queryParams as string[]) ?? []), ...((r?.bodyParams as string[]) ?? [])];
      const doc = docFor(e.method, e.host, e.pathTemplate);
      if (doc) seenKeys.add(`${doc.host}|${doc.key}`);
      inputs.push({
        endpointId: e.id, method: e.method, host: e.host, pathTemplate: e.pathTemplate,
        statuses: (r?.statuses as number[]) ?? [], params, objectRoute: isObjectRoute(e.pathTemplate, params),
        signedIn: e.roles.some((x) => x.id !== 'anonymous' && x.count > 0), captured: true,
        ...(doc && { documented: statusesOf(doc.contract) }),
      });
    }
    for (const d of declared) {
      if (seenKeys.has(`${d.host}|${d.key}`)) continue;
      inputs.push({ endpointId: null, method: d.method, host: d.host, pathTemplate: d.pathTemplate, statuses: [], params: [], objectRoute: isObjectRoute(d.pathTemplate, []), signedIn: anySignedIn, captured: false, documented: statusesOf(d.contract) });
    }
    const ref = (i: SuggestInput) => (i.endpointId ? { id: i.endpointId, method: i.method, host: i.host, pathTemplate: i.pathTemplate } : null);
    const suggestions = inputs.flatMap((i) => suggestCases(i).map((c) => {
      const key = caseKey(c.title, ref(i));
      return { ...c, key, exists: have.has(key) };
    })).slice(0, 2000);
    return { endpoints: inputs.length, suggestions };
  }

  /** Adds the picked suggestions (by key), worked out again here: what the browser sends is only the choice. */
  async addSuggestions(programId: string, body: Record<string, unknown>, me: string | null) {
    const keys = Array.isArray(body.keys) ? (body.keys as unknown[]).filter((k): k is string => typeof k === 'string').slice(0, 2000) : [];
    if (!keys.length) throw new BadRequestException('Send {"keys": [...]} with the suggestions to add');
    const want = new Set(keys);
    const { suggestions } = await this.suggestions(programId);
    const picked = suggestions.filter((c) => want.has(c.key) && !c.exists);
    const count = await this.prisma.testCase.count({ where: { programId } });
    if (count + picked.length > MAX_CASES) throw new BadRequestException(`At most ${MAX_CASES} test cases per program`);
    let number = ((await this.prisma.testCase.aggregate({ where: { programId }, _max: { number: true } }))._max.number ?? 0);
    for (const c of picked) {
      number += 1;
      await this.prisma.testCase.create({ data: { programId, key: c.key, number, title: c.title, preconditions: c.preconditions, expected: c.expected, steps: c.steps, tags: c.tags, endpointId: c.endpointId, author: me } });
    }
    await this.audit.record({ action: 'test-case.suggested-added', targetType: 'program', targetId: programId, detail: { added: picked.length } });
    return { added: picked.length, skipped: keys.length - picked.length };
  }

  private view(c: Awaited<ReturnType<TestCasesService['rows']>>[number]) {
    return {
      id: c.id, number: c.number, ref: `TC-${c.number}`, title: c.title, preconditions: c.preconditions, steps: (c.steps as string[]) ?? [], expected: c.expected,
      tags: tagsOf(c.tags), endpoint: c.endpoint ? { id: c.endpoint.id, method: c.endpoint.method, host: c.endpoint.host, pathTemplate: c.endpoint.pathTemplate } : null,
      externalId: c.externalId, result: c.result as TestResult, actual: c.actual, resultNote: c.resultNote, testedBy: c.testedBy, testedAt: c.testedAt,
      defect: c.hypothesis ? { id: c.hypothesis.id, title: c.hypothesis.title, severity: c.hypothesis.severity, status: c.hypothesis.status, state: c.hypothesis.defectState ?? 'open' } : null,
      assignee: c.assignee, assignedAt: c.assignedAt, author: c.author, updatedAt: c.updatedAt,
    };
  }

  private rows(programId: string, where: Record<string, unknown> = {}) {
    return this.prisma.testCase.findMany({
      where: { programId, ...where },
      orderBy: { number: 'asc' },
      take: MAX_CASES,
      include: { endpoint: { select: { id: true, method: true, host: true, pathTemplate: true } }, hypothesis: { select: { id: true, title: true, severity: true, status: true, defectState: true } } },
    });
  }

  /**
   * The test card of one case: what it expects, the requests recorded on its
   * endpoint before it was written, and the ones that came in afterwards (a
   * resend from the proxy, a sync or a file), each compared with the expected
   * status. Read only; which request counts is the tester's choice.
   */
  async card(programId: string, id: string) {
    const c = await this.one(programId, id);
    const expected = expectedStatuses(c.expected);
    const identities = await this.prisma.identity.findMany({ where: { programId } });
    const owner = new Map(identities.flatMap((i) => (i.fingerprints as string[]).map((f) => [f, i.label] as const)));
    const load = async (after: boolean) => {
      if (!c.endpointId) return [];
      const rows = await this.prisma.exchange.findMany({
        where: { programId, endpointId: c.endpointId, importRun: { is: { startedAt: after ? { gt: c.createdAt } : { lte: c.createdAt } } } },
        orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
        take: 30,
        include: { importRun: { select: { adapter: true, fileName: true, startedAt: true } } },
      });
      return rows.map(({ entry, ...row }) => {
        const label = credentialsOf(entry as unknown as HarEntry).filter((x) => x.use === 'sent').map((x) => owner.get(x.fingerprint)).find(Boolean);
        return { ...exchangeEvidence(row), identity: label ?? null, meets: meetsExpected(expected, row.status) };
      });
    };
    const [before, returned] = await Promise.all([load(false), load(true)]);
    return { case: this.view(c), expectedStatuses: expected, createdAt: c.createdAt, before, returned };
  }

  async list(programId: string) {
    await this.programs.get(programId);
    const rows = await this.rows(programId);
    // For cases with a verdict: what arrived on their operations afterwards.
    const endpoints = [...new Set(rows.flatMap((c) => (c.testedAt && c.endpointId ? [c.endpointId] : [])))];
    const seen = new Map<string, { status: number; importedAt: Date }[]>();
    for (let i = 0; i < endpoints.length; i += 500) {
      const traffic = await this.prisma.exchange.findMany({ where: { programId, endpointId: { in: endpoints.slice(i, i + 500) } }, select: { endpointId: true, status: true, importRun: { select: { startedAt: true } } } });
      for (const t of traffic) {
        const list = seen.get(t.endpointId) ?? [];
        list.push({ status: t.status, importedAt: t.importRun.startedAt });
        seen.set(t.endpointId, list);
      }
    }
    return rows.map((c) => ({ ...this.view(c), changed: c.testedAt && c.endpointId ? changedSince(seen.get(c.endpointId) ?? [], c.testedAt) : null }));
  }

  private async one(programId: string, id: string) {
    const [c] = await this.rows(programId, { id });
    if (!c) throw new NotFoundException('Test case not found');
    return c;
  }

  /** Validated fields from a create or edit body; `partial` leaves out what was not sent. */
  private async fields(programId: string, body: Record<string, unknown>, partial: boolean) {
    const text = (k: string, max: number, required = false) => {
      const v = body[k];
      if (v === undefined) {
        if (required && !partial) throw new BadRequestException(`${k} is required`);
        return undefined;
      }
      if (v !== null && typeof v !== 'string') throw new BadRequestException(`${k} must be text`);
      const t = this.redactor.text(((v as string | null) ?? '').trim()).slice(0, max);
      if (required && !t) throw new BadRequestException(`${k} is required`);
      return t || null;
    };
    const out: { title?: string; preconditions?: string | null; expected?: string | null; steps?: string[]; tags?: string; endpointId?: string | null; assignee?: string | null; assignedAt?: Date } = {};
    const title = text('title', 300, true);
    if (title !== undefined) out.title = title!;
    const pre = text('preconditions', 4000);
    if (pre !== undefined) out.preconditions = pre;
    const exp = text('expected', 4000);
    if (exp !== undefined) out.expected = exp;
    if (body.steps !== undefined) {
      const raw = Array.isArray(body.steps) ? body.steps : typeof body.steps === 'string' ? splitSteps(body.steps) : null;
      if (!raw || raw.some((x) => typeof x !== 'string')) throw new BadRequestException('steps must be a list of text, or text with one step per line');
      out.steps = (raw as string[]).map((x) => this.redactor.text(x.trim()).slice(0, 1000)).filter(Boolean).slice(0, 50);
    }
    if (body.tags !== undefined) {
      const raw = Array.isArray(body.tags) ? body.tags : typeof body.tags === 'string' ? body.tags.split(',') : null;
      if (!raw || raw.some((x) => typeof x !== 'string')) throw new BadRequestException('tags must be a list of text');
      out.tags = [...new Set((raw as string[]).map(normTag).filter(Boolean))].slice(0, 20).join(',');
    }
    if (body.assignee !== undefined) {
      out.assignee = assigneeOf(body.assignee);
      out.assignedAt = new Date();
    }
    if (body.endpointId !== undefined) {
      if (body.endpointId === null || body.endpointId === '') out.endpointId = null;
      else {
        if (typeof body.endpointId !== 'string') throw new BadRequestException('endpointId must be text');
        const e = await this.prisma.endpoint.findFirst({ where: { id: body.endpointId, programId }, select: { id: true } });
        if (!e) throw new BadRequestException('That endpoint is not in this program');
        out.endpointId = e.id;
      }
    }
    return out;
  }

  private async keyFor(title: string, endpointId: string | null | undefined) {
    const e = endpointId ? await this.prisma.endpoint.findUnique({ where: { id: endpointId }, select: { id: true, method: true, host: true, pathTemplate: true } }) : null;
    return caseKey(title, e);
  }

  async create(programId: string, body: Record<string, unknown>, me: string | null) {
    await this.programs.get(programId);
    const f = await this.fields(programId, body, false);
    if ((await this.prisma.testCase.count({ where: { programId } })) >= MAX_CASES) throw new BadRequestException(`At most ${MAX_CASES} test cases per program`);
    const key = await this.keyFor(f.title!, f.endpointId);
    if (await this.prisma.testCase.findUnique({ where: { programId_key: { programId, key } } })) throw new BadRequestException('A test case with this title already exists on this endpoint');
    const number = ((await this.prisma.testCase.aggregate({ where: { programId }, _max: { number: true } }))._max.number ?? 0) + 1;
    const row = await this.prisma.testCase.create({ data: { programId, key, number, title: f.title!, preconditions: f.preconditions ?? null, expected: f.expected ?? null, steps: f.steps ?? [], tags: f.tags ?? '', endpointId: f.endpointId ?? null, assignee: f.assignee ?? null, assignedAt: f.assignee ? f.assignedAt : null, author: me } });
    await this.audit.record({ action: 'test-case.created', targetType: 'program', targetId: programId, detail: { case: row.id, number } });
    return this.view(await this.one(programId, row.id));
  }

  async update(programId: string, id: string, body: Record<string, unknown>) {
    const c = await this.one(programId, id);
    const f = await this.fields(programId, body, true);
    const key = await this.keyFor(f.title ?? c.title, f.endpointId === undefined ? c.endpointId : f.endpointId);
    if (key !== c.key && (await this.prisma.testCase.findUnique({ where: { programId_key: { programId, key } } }))) throw new BadRequestException('A test case with this title already exists on this endpoint');
    await this.prisma.testCase.update({ where: { id }, data: { ...f, key } });
    return this.view(await this.one(programId, id));
  }

  /** Assigns several cases at once (the ones a filter shows): {ids, assignee}; assignee null leaves them to anyone. */
  async assignMany(programId: string, body: Record<string, unknown>) {
    await this.programs.get(programId);
    const ids = Array.isArray(body.ids) ? [...new Set((body.ids as unknown[]).filter((x): x is string => typeof x === 'string'))] : [];
    if (!ids.length) throw new BadRequestException('Send {"ids": [...], "assignee": "name" | null}');
    if (ids.length > MAX_CASES) throw new BadRequestException(`At most ${MAX_CASES} test cases at once`);
    if (body.assignee === undefined) throw new BadRequestException('assignee: a team name, or null for anyone');
    const assignee = assigneeOf(body.assignee);
    const { count } = await this.prisma.testCase.updateMany({ where: { programId, id: { in: ids } }, data: { assignee, assignedAt: new Date() } });
    await this.audit.record({ action: 'test-case.assigned', targetType: 'program', targetId: programId, detail: { cases: count, assignee } });
    return { updated: count, assignee };
  }

  async remove(programId: string, id: string) {
    await this.one(programId, id);
    await this.prisma.testCase.delete({ where: { id } });
    await this.audit.record({ action: 'test-case.deleted', targetType: 'program', targetId: programId, detail: { case: id } });
    return { ok: true };
  }

  /** The latest result; failed asks for what happened instead. */
  async setResult(programId: string, id: string, body: Record<string, unknown>, me: string | null) {
    await this.one(programId, id);
    const result = body.result as TestResult;
    if (!RESULTS.includes(result)) throw new BadRequestException(`result must be one of ${RESULTS.join(', ')}`);
    const t = (k: string) => (typeof body[k] === 'string' && (body[k] as string).trim() ? this.redactor.text((body[k] as string).trim()).slice(0, 4000) : null);
    const actual = t('actual');
    const note = t('note');
    const reset = result === 'not-run';
    await this.prisma.testCase.update({
      where: { id },
      data: { result, actual: reset ? null : result === 'passed' ? null : (actual ?? undefined), resultNote: reset ? null : note, testedBy: reset ? null : me, testedAt: reset ? null : new Date() },
    });
    return this.view(await this.one(programId, id));
  }

  /** Logs the defect for a failed case: a confirmed finding on its endpoint, with its steps, expected and actual result. */
  async logDefect(programId: string, id: string, body: Record<string, unknown>, me: string | null) {
    const c = await this.one(programId, id);
    if (c.result !== 'failed') throw new BadRequestException('Mark the test case failed first');
    if (!c.endpointId) throw new BadRequestException('Link the test case to an endpoint first: a defect belongs to one');
    if (c.hypothesisId) throw new BadRequestException('A defect is already logged for this case');
    const severity = typeof body.severity === 'string' ? body.severity : 'medium';
    if (!SEVERITIES.includes(severity)) throw new BadRequestException(`severity must be one of ${SEVERITIES.join(', ')}`);
    const steps = [...(c.preconditions ? [`Precondition: ${c.preconditions}`] : []), ...((c.steps as string[]) ?? [])];
    const h = await this.prisma.hypothesis.create({
      data: {
        programId, endpointId: c.endpointId, source: 'manual', title: c.title, rationale: `Test case TC-${c.number} failed.${c.resultNote ? ` ${c.resultNote}` : ''}`,
        confidence: 1, verifySteps: steps, status: 'confirmed', severity, decidedAt: new Date(), expected: c.expected, actual: c.actual,
        notes: c.actual ? `Failed test case TC-${c.number}: ${c.actual}` : `Failed test case TC-${c.number}.`, defectState: 'open', author: me,
      },
    });
    await this.prisma.testCase.update({ where: { id }, data: { hypothesisId: h.id } });
    await this.audit.record({ action: 'test-case.defect-logged', targetType: 'hypothesis', targetId: h.id, detail: { programId, case: id, severity } });
    return this.view(await this.one(programId, id));
  }

  /** Test cases from CSV text. Existing cases (same endpoint and title) are kept, not doubled. */
  async importCsv(programId: string, body: Record<string, unknown>, me: string | null) {
    await this.programs.get(programId);
    if (typeof body.csv !== 'string' || !body.csv.trim()) throw new BadRequestException('csv: the file text');
    if (body.csv.length > 5_000_000) throw new BadRequestException('The file is too large (5 MB at most)');
    let parsed: ReturnType<typeof casesFromCsv>;
    try {
      parsed = casesFromCsv(body.csv);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
    const eps = await this.prisma.endpoint.findMany({ where: { programId }, select: { id: true, method: true, host: true, pathTemplate: true } });
    // "GET /api/x" matches on method and path (any host); "GET host/api/x" on all three.
    const find = (v: string) => {
      const m = /^([A-Z]+)\s+(\S+)/.exec(v.trim());
      if (!m) return null;
      const [, method, target] = m;
      return eps.find((e) => e.method === method && (`${e.host}${e.pathTemplate}` === target || e.pathTemplate === target || `${e.host}${e.pathTemplate}` === target!.replace(/^https?:\/\//, ''))) ?? null;
    };
    let number = ((await this.prisma.testCase.aggregate({ where: { programId }, _max: { number: true } }))._max.number ?? 0);
    let added = 0;
    let kept = 0;
    let unmatched = 0;
    for (const x of parsed.cases.slice(0, MAX_CASES)) {
      const e = x.endpoint ? find(x.endpoint) : null;
      if (x.endpoint && !e) unmatched++;
      const title = this.redactor.text(x.title);
      const key = caseKey(title, e);
      if (await this.prisma.testCase.findUnique({ where: { programId_key: { programId, key } }, select: { id: true } })) { kept++; continue; }
      number += 1;
      await this.prisma.testCase.create({
        data: {
          programId, key, number, title, preconditions: x.preconditions ? this.redactor.text(x.preconditions) : null, steps: x.steps.map((s) => this.redactor.text(s)), expected: x.expected ? this.redactor.text(x.expected) : null,
          tags: [...new Set(x.tags)].join(','), endpointId: e?.id ?? null, externalId: x.id || null, author: me,
        },
      });
      added++;
    }
    await this.audit.record({ action: 'test-case.imported', targetType: 'program', targetId: programId, detail: { added, kept, unmatched, skipped: parsed.skipped } });
    return { added, kept, unmatched, skipped: parsed.skipped, columns: parsed.columns };
  }

  /**
   * Results of an automated run (JUnit XML or Newman JSON) as case results:
   * a case with the same title (on the same endpoint when the test names
   * one) gets the result; a new test becomes a case tagged with its suite.
   */
  async importResults(programId: string, body: Record<string, unknown>, me: string | null) {
    await this.programs.get(programId);
    if (typeof body.text !== 'string' || !body.text.trim()) throw new BadRequestException('text: the results file');
    if (body.text.length > 20_000_000) throw new BadRequestException('The file is too large (20 MB at most)');
    let parsed: ReturnType<typeof parseTestResults>;
    try {
      parsed = parseTestResults(body.text);
    } catch (e) {
      throw new BadRequestException(e instanceof UnsafeXmlError ? e.message : `Could not read the results: ${(e as Error).message}`);
    }
    if (!parsed) throw new BadRequestException('Not a JUnit XML or Newman JSON results file');
    const eps = await this.prisma.endpoint.findMany({ where: { programId }, select: { id: true, method: true, host: true, pathTemplate: true } });
    const match = (method?: string, path?: string) => {
      if (!method || !path) return null;
      // Exact path first, then a template whose {param} parts cover the concrete values.
      return eps.find((e) => e.method === method && e.pathTemplate === path)
        ?? eps.find((e) => e.method === method && new RegExp(`^${e.pathTemplate.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\\?\{[^}]+\\?\}/g, '[^/]+')}$`).test(path))
        ?? null;
    };
    const existing = await this.prisma.testCase.findMany({ where: { programId }, select: { id: true, title: true, endpointId: true, tags: true } });
    const byTitle = new Map<string, typeof existing>();
    for (const c of existing) byTitle.set(c.title.trim().toLowerCase(), [...(byTitle.get(c.title.trim().toLowerCase()) ?? []), c]);
    let number = ((await this.prisma.testCase.aggregate({ where: { programId }, _max: { number: true } }))._max.number ?? 0);
    const who = `${parsed.format === 'junit' ? 'JUnit' : 'Newman'} import${me ? ` (${me})` : ''}`;
    const tally = { updated: 0, created: 0, passed: 0, failed: 0, skipped: 0, linked: 0 };
    const now = new Date();
    for (const r of parsed.results) {
      const title = this.redactor.text(r.name);
      const e = match(r.method, r.path);
      const same = byTitle.get(title.trim().toLowerCase()) ?? [];
      const hit = same.find((c) => e && c.endpointId === e.id) ?? same[0];
      const result = { result: r.result, actual: r.result === 'failed' ? this.redactor.text(r.message) || 'Failed in the automated run' : null, resultNote: r.result === 'skipped' && r.message ? this.redactor.text(r.message) : null, testedBy: who, testedAt: now };
      if (hit) {
        await this.prisma.testCase.update({ where: { id: hit.id }, data: result });
        tally.updated++;
      } else {
        const tag = suiteTag(r.suite) || (parsed.format === 'junit' ? 'junit' : 'newman');
        const key = caseKey(title, e);
        if (await this.prisma.testCase.findUnique({ where: { programId_key: { programId, key } }, select: { id: true } })) continue;
        number += 1;
        const row = await this.prisma.testCase.create({ data: { programId, key, number, title, steps: [], tags: [...new Set([tag, 'automated'])].join(','), endpointId: e?.id ?? null, externalId: r.suite ? this.redactor.text(r.suite) : null, author: me, ...result } });
        byTitle.set(title.trim().toLowerCase(), [{ id: row.id, title, endpointId: row.endpointId, tags: row.tags }]);
        tally.created++;
      }
      if (e) tally.linked++;
      tally[r.result]++;
    }
    await this.audit.record({ action: 'test-case.results-imported', targetType: 'program', targetId: programId, detail: { format: parsed.format, ...tally } });
    return { format: parsed.format, ...tally, total: parsed.results.length };
  }

  async exportCsv(programId: string): Promise<string> {
    const rows = await this.list(programId);
    const q = (v: unknown) => {
      let t = String(v ?? '');
      if (/^[=+\-@\t]/.test(t)) t = `'${t}`;
      return `"${this.redactor.text(t).replace(/"/g, '""')}"`;
    };
    const head = ['ID', 'Title', 'Endpoint', 'Tags', 'Preconditions', 'Steps', 'Expected Result', 'Result', 'Actual Result', 'Tested by', 'Tested at', 'Defect', 'External ID', 'Assigned to'];
    const lines = rows.map((c) => [c.ref, c.title, c.endpoint ? `${c.endpoint.method} ${c.endpoint.host}${c.endpoint.pathTemplate}` : '', c.tags.join(', '), c.preconditions ?? '', c.steps.map((s, i) => `${i + 1}. ${s}`).join('\n'), c.expected ?? '', c.result, c.actual ?? '', c.testedBy ?? '', c.testedAt?.toISOString() ?? '', c.defect ? `${c.defect.title} (${c.defect.severity ?? 'info'}, ${c.defect.state})` : '', c.externalId ?? '', c.assignee ?? '']);
    await this.audit.record({ action: 'report.exported', targetType: 'program', targetId: programId, detail: { format: 'test-cases-library.csv', rows: rows.length } });
    return [head, ...lines].map((r) => r.map(q).join(',')).join('\r\n') + '\r\n';
  }
}

@Controller('programs/:programId/test-cases')
export class TestCasesController {
  constructor(private readonly cases: TestCasesService, @Inject(APP_CONFIG) private readonly config: AppConfig) {}

  private me(req: Request, programId: string) {
    return teamName(this.config.dataDir, programId, (req as Request & { tlUser?: { username: string } }).tlUser?.username);
  }

  @Get()
  list(@Param('programId') programId: string) {
    return this.cases.list(programId);
  }

  /** The name your results and claims carry here, for "Mine". */
  @Get('me')
  whoami(@Param('programId') programId: string, @Req() req: Request) {
    return { name: this.me(req, programId) };
  }

  @Put('assign')
  assign(@Param('programId') programId: string, @Body() body: Record<string, unknown>) {
    return this.cases.assignMany(programId, body ?? {});
  }

  @Get('export.csv')
  async export(@Param('programId') programId: string, @Res() res: Response) {
    const csv = await this.cases.exportCsv(programId);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${programId}-test-case-library-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.send(`\uFEFF${csv}`);
  }

  /** Proposed cases per endpoint, from traffic and the API documentation. Nothing is sent anywhere. */
  @Get('suggestions')
  suggestions(@Param('programId') programId: string) {
    return this.cases.suggestions(programId);
  }

  @Post('suggestions')
  addSuggestions(@Param('programId') programId: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.cases.addSuggestions(programId, body ?? {}, this.me(req, programId));
  }

  @Post()
  create(@Param('programId') programId: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.cases.create(programId, body ?? {}, this.me(req, programId));
  }

  @Post('import')
  import(@Param('programId') programId: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.cases.importCsv(programId, body ?? {}, this.me(req, programId));
  }

  /** Results of an automated run: JUnit XML or Newman JSON. */
  @Post('results')
  results(@Param('programId') programId: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.cases.importResults(programId, body ?? {}, this.me(req, programId));
  }

  @Get(':id/card')
  card(@Param('programId') programId: string, @Param('id') id: string) {
    return this.cases.card(programId, id);
  }

  @Patch(':id')
  update(@Param('programId') programId: string, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.cases.update(programId, id, body ?? {});
  }

  @Put(':id/result')
  result(@Param('programId') programId: string, @Param('id') id: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.cases.setResult(programId, id, body ?? {}, this.me(req, programId));
  }

  @Post(':id/defect')
  defect(@Param('programId') programId: string, @Param('id') id: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.cases.logDefect(programId, id, body ?? {}, this.me(req, programId));
  }

  @Delete(':id')
  remove(@Param('programId') programId: string, @Param('id') id: string) {
    return this.cases.remove(programId, id);
  }
}

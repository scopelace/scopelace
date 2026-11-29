import { BadRequestException, Body, Controller, Delete, Get, Inject, Injectable, NotFoundException, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import { compareTestRuns, DEFAULT_GATE, median, slowerEndpoints, type DefectState, evaluateGate, type GateDefect, type GateResult, junitXml, parseGate, parseRunRows, type ReleaseGate, runCounts, type Redactor, type TestResult, type TestRunRow } from '@scopelace/core';
import type { Prisma } from '../generated/prisma/client';
import { APP_CONFIG, type AppConfig } from '../config';
import { teamName } from '../team/whoami';
import { tagsOf } from '../qa/test-cases';
import type { Request, Response } from 'express';
import { AuditService } from '../audit/audit.service';
import { REDACTOR } from '../common/redactor.provider';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';
import { ReportService } from './report.service';

/**
 * Test runs: the current test results saved under a build or release name,
 * so one release can be compared with the last (what broke, what was fixed,
 * what was not run this time). Saving can also set every endpoint back to
 * "not tested" to start the next run; the saved run keeps what was there.
 */
@Injectable()
export class TestRunsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
    private readonly report: ReportService,
    private readonly audit: AuditService,
    @Inject(REDACTOR) private readonly redactor: Redactor,
  ) {}

  async list(programId: string) {
    await this.programs.get(programId);
    const rows = await this.prisma.testRun.findMany({ where: { programId }, orderBy: { createdAt: 'desc' }, take: 200 });
    return rows.map((t) => {
      const results = parseRunRows(t.results);
      const cases = parseRunRows(t.cases);
      return {
        id: t.id, name: t.name, note: t.note, author: t.author, environment: t.environment, assignee: t.assignee, at: t.createdAt.toISOString(), total: results.length, counts: runCounts(results),
        suite: t.suite, caseTotal: cases.length, caseCounts: runCounts(cases), gate: (t.gate as GateResult | null) ?? null,
        signoff: t.decision ? { decision: t.decision as 'go' | 'no-go', by: t.signedBy, at: t.signedAt?.toISOString() ?? null, note: t.signNote } : null,
      };
    });
  }

  /** The current test cases in the stored shape, only those tagged `suite` when given. */
  private async currentCases(programId: string, suite: string | null): Promise<TestRunRow[]> {
    const cs = await this.prisma.testCase.findMany({ where: { programId }, orderBy: { number: 'asc' }, include: { endpoint: { select: { method: true, host: true, pathTemplate: true } }, hypothesis: { select: { title: true, severity: true, status: true, defectState: true } } } });
    return cs
      .filter((c) => !suite || tagsOf(c.tags).includes(suite))
      .map((c) => ({
        key: c.key, endpointId: c.id, endpoint: `TC-${c.number} ${c.title}`, host: c.endpoint ? `${c.endpoint.method} ${c.endpoint.pathTemplate}` : '',
        result: c.result as TestResult, tester: c.testedBy, tags: tagsOf(c.tags),
        defects: c.hypothesis && c.hypothesis.status === 'confirmed' && c.hypothesis.defectState !== 'verified' ? [`${c.hypothesis.title} (${c.hypothesis.severity ?? 'info'})`] : [],
      }));
  }

  private async currentDefects(programId: string): Promise<GateDefect[]> {
    const hs = await this.prisma.hypothesis.findMany({ where: { programId, status: 'confirmed' }, select: { title: true, severity: true, defectState: true } });
    return hs.map((h) => ({ title: this.redactor.text(h.title), severity: h.severity, state: (h.defectState ?? 'open') as DefectState }));
  }

  async gate(programId: string): Promise<ReleaseGate> {
    await this.programs.get(programId);
    const row = await this.prisma.releaseGate.findUnique({ where: { programId } });
    if (!row) return DEFAULT_GATE;
    try {
      return parseGate(row.rules);
    } catch {
      return DEFAULT_GATE;
    }
  }

  async setGate(programId: string, body: unknown) {
    await this.programs.get(programId);
    let gate: ReleaseGate;
    try {
      gate = parseGate(body);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
    await this.prisma.releaseGate.upsert({ where: { programId }, create: { programId, rules: gate as unknown as Prisma.InputJsonValue }, update: { rules: gate as unknown as Prisma.InputJsonValue } });
    await this.audit.record({ action: 'release-gate.changed', targetType: 'program', targetId: programId, detail: { gate: gate as unknown as Prisma.InputJsonValue } });
    return gate;
  }

  /** Regressions of `now` against the latest saved run, endpoints and cases together; null when no run is saved. */
  private async regressionsSince(programId: string, results: TestRunRow[], cases: TestRunRow[]) {
    const last = await this.prisma.testRun.findFirst({ where: { programId }, orderBy: { createdAt: 'desc' } });
    if (!last) return null;
    return compareTestRuns(parseRunRows(last.results), results).counts.regression + compareTestRuns(parseRunRows(last.cases), cases).counts.regression;
  }

  /** The gate against the current results: what a run saved now would get. */
  async readiness(programId: string, suite: string | null) {
    const [gate, results, cases, defects] = await Promise.all([this.gate(programId), this.current(programId), this.currentCases(programId, suite), this.currentDefects(programId)]);
    const regressions = await this.regressionsSince(programId, results, cases);
    return { gate, result: evaluateGate(gate, { cases, defects, regressions }), regressions, cases: cases.length };
  }

  /** The current results in the stored shape, with each endpoint's median response time since the last saved run. */
  private async current(programId: string): Promise<TestRunRow[]> {
    const [rows, ms] = await Promise.all([this.report.testResults(programId), this.timings(programId)]);
    return rows.map((t) => {
      const m = t.endpointId ? ms.get(t.endpointId) : undefined;
      return { key: t.key, endpointId: t.endpointId, endpoint: t.endpoint, host: t.host, result: t.result, defects: t.defects, tester: t.tester, ...(m !== undefined && { ms: Math.round(m) }) };
    });
  }

  /** Median response time per endpoint of the traffic since the last saved run (all traffic before the first). */
  private async timings(programId: string): Promise<Map<string, number>> {
    const last = await this.prisma.testRun.findFirst({ where: { programId }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
    const xs = await this.prisma.exchange.findMany({
      where: { programId, ...(last && { createdAt: { gt: last.createdAt } }) },
      select: { endpointId: true, durationMs: true }, orderBy: { startedAt: 'desc' }, take: 50_000,
    });
    const by = new Map<string, number[]>();
    for (const x of xs) if (x.durationMs > 0) (by.get(x.endpointId) ?? by.set(x.endpointId, []).get(x.endpointId)!).push(x.durationMs);
    return new Map([...by].map(([k, v]) => [k, median(v)]));
  }

  private short(v: unknown, field: string, max: number): string | null {
    if (v === undefined || v === null || v === '') return null;
    if (typeof v !== 'string') throw new BadRequestException(`${field} must be text`);
    const t = v.trim();
    if (t.length > max) throw new BadRequestException(`${field} is too long (${max} characters at most)`);
    return t ? this.redactor.text(t) : null;
  }

  async create(programId: string, body: Record<string, unknown>) {
    await this.programs.get(programId);
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) throw new BadRequestException('Name the run after the build or release it tested, e.g. 2.4.0 (build 1182)');
    if (name.length > 120) throw new BadRequestException('name is too long (120 characters at most)');
    if (body.reset !== undefined && typeof body.reset !== 'boolean') throw new BadRequestException('reset must be true or false');
    const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 1000) : null;
    if (body.suite !== undefined && body.suite !== null && typeof body.suite !== 'string') throw new BadRequestException('suite must be a tag');
    const suite = typeof body.suite === 'string' && body.suite.trim() ? body.suite.trim().toLowerCase() : null;
    const environment = this.short(body.environment, 'environment', 60);
    const assignee = this.short(body.assignee, 'assignee', 120);
    const results = await this.current(programId);
    const cases = await this.currentCases(programId, suite);
    if (!results.length && !cases.length) throw new BadRequestException('There are no endpoints or test cases to save results for yet: import traffic first');
    if (suite && !cases.length) throw new BadRequestException(`No test case is tagged “${suite}”`);
    const defects = await this.currentDefects(programId);
    const gateRules = await this.gate(programId);
    const gate = evaluateGate(gateRules, { cases, defects, regressions: await this.regressionsSince(programId, results, cases) });
    const run = await this.prisma.testRun.create({ data: { programId, name: this.redactor.text(name), note: note ? this.redactor.text(note) : null, environment, assignee, results: results as object[], suite, cases: cases as object[], defects: defects as object[], gate: gate as unknown as Prisma.InputJsonValue } });
    let reset = 0;
    if (body.reset === true) {
      reset = (await this.prisma.endpointReview.updateMany({ where: { programId, status: { in: ['tested', 'testing', 'skip'] } }, data: { status: 'untested', claimedBy: null, claimedAt: null } })).count;
      // The cases of this run start again as not run; their defects stay linked.
      const ids = cases.map((c) => c.endpointId).filter((x): x is string => Boolean(x));
      reset += (await this.prisma.testCase.updateMany({ where: { programId, id: { in: ids }, result: { not: 'not-run' } }, data: { result: 'not-run', actual: null, resultNote: null, testedBy: null, testedAt: null } })).count;
    }
    await this.audit.record({ action: 'test-run.saved', targetType: 'program', targetId: programId, detail: { run: run.id, name: run.name, endpoints: results.length, reset } });
    return { id: run.id, name: run.name, environment, assignee, at: run.createdAt.toISOString(), total: results.length, counts: runCounts(results), caseTotal: cases.length, caseCounts: runCounts(cases), gate, reset };
  }

  /** The release decision for a run. Going against the gate needs the exceptions written down. */
  async signoff(programId: string, id: string, body: Record<string, unknown>, me: string | null) {
    const t = await this.prisma.testRun.findFirst({ where: { id, programId } });
    if (!t) throw new NotFoundException('Test run not found');
    const decision = body.decision;
    if (decision !== 'go' && decision !== 'no-go') throw new BadRequestException('decision must be go or no-go');
    const note = typeof body.note === 'string' ? this.redactor.text(body.note.trim()).slice(0, 2000) : '';
    const by = typeof body.by === 'string' && body.by.trim() ? this.redactor.text(body.by.trim()).slice(0, 120) : me;
    if (!by) throw new BadRequestException('by: who signs off');
    const gate = t.gate as GateResult | null;
    if (decision === 'go' && gate?.verdict === 'no-go' && note.length < 10) throw new BadRequestException('The gate is not met: write which exceptions you accept (at least 10 characters) to sign off as go');
    const row = await this.prisma.testRun.update({ where: { id }, data: { decision, signedBy: by, signedAt: new Date(), signNote: note || null } });
    await this.audit.record({ action: 'test-run.signed-off', targetType: 'program', targetId: programId, detail: { run: id, name: t.name, decision, by, gate: gate?.verdict ?? null, againstGate: decision === 'go' && gate?.verdict === 'no-go' } });
    return { decision: row.decision, by: row.signedBy, at: row.signedAt?.toISOString() ?? null, note: row.signNote };
  }

  async remove(programId: string, id: string) {
    const row = await this.prisma.testRun.findFirst({ where: { id, programId }, select: { id: true, name: true } });
    if (!row) throw new NotFoundException('Test run not found');
    await this.prisma.testRun.delete({ where: { id } });
    await this.audit.record({ action: 'test-run.deleted', targetType: 'program', targetId: programId, detail: { run: id, name: row.name } });
    return { ok: true };
  }

  private async side(programId: string, ref: string) {
    if (ref === 'now') return { id: 'now', name: 'Now', environment: null, at: new Date().toISOString(), rows: await this.current(programId), cases: await this.currentCases(programId, null) };
    const t = await this.prisma.testRun.findFirst({ where: { id: ref, programId } });
    if (!t) throw new NotFoundException(`Test run ${ref} not found`);
    return { id: t.id, name: t.name, environment: t.environment, at: t.createdAt.toISOString(), rows: parseRunRows(t.results), cases: parseRunRows(t.cases) };
  }

  /** What changed from run `a` to run `b` (either may be "now"). */
  async compare(programId: string, a: string, b: string) {
    await this.programs.get(programId);
    if (!a || !b) throw new BadRequestException('a and b are required: two run ids, or "now"');
    const [x, y] = await Promise.all([this.side(programId, a), this.side(programId, b)]);
    const d = compareTestRuns(x.rows, y.rows);
    // Endpoint ids from a run are kept only when the endpoint still exists, so links work.
    const live = new Set((await this.prisma.endpoint.findMany({ where: { programId, id: { in: d.rows.map((r) => r.endpointId).filter((v): v is string => Boolean(v)) } }, select: { id: true } })).map((e) => e.id));
    return {
      a: { id: x.id, name: x.name, environment: x.environment, at: x.at, counts: runCounts(x.rows) },
      b: { id: y.id, name: y.name, environment: y.environment, at: y.at, counts: runCounts(y.rows) },
      counts: d.counts,
      rows: d.rows.map((r) => ({ ...r, endpointId: r.endpointId && live.has(r.endpointId) ? r.endpointId : null })),
      // Test cases, matched by endpoint and title; endpointId here is the case id.
      cases: x.cases.length || y.cases.length ? compareTestRuns(x.cases, y.cases) : null,
      // Endpoints that answer clearly slower in b than in a (median time per run).
      slower: slowerEndpoints(x.rows, y.rows).map((r) => ({ ...r, endpointId: r.endpointId && live.has(r.endpointId) ? r.endpointId : null })),
    };
  }

  async junit(programId: string, id: string) {
    const t = await this.prisma.testRun.findFirst({ where: { id, programId } });
    if (!t) throw new NotFoundException('Test run not found');
    const cases = parseRunRows(t.cases).map((c) => ({ ...c, host: `Test cases${t.suite ? ` (${t.suite})` : ''}` }));
    const rows = [...parseRunRows(t.results), ...cases];
    await this.audit.record({ action: 'report.exported', targetType: 'program', targetId: programId, detail: { format: 'junit.xml', run: id, rows: rows.length } });
    return { xml: junitXml(t.name, rows, t.createdAt.toISOString()), name: t.name };
  }
}

@Controller('programs/:programId')
export class ReleaseGateController {
  constructor(private readonly runs: TestRunsService) {}

  @Get('release-gate')
  get(@Param('programId') programId: string) {
    return this.runs.gate(programId);
  }

  @Put('release-gate')
  set(@Param('programId') programId: string, @Body() body: unknown) {
    return this.runs.setGate(programId, body);
  }

  /** The gate against the current results, optionally for one suite's cases. */
  @Get('release-gate/now')
  now(@Param('programId') programId: string, @Query('suite') suite?: string) {
    return this.runs.readiness(programId, suite?.trim().toLowerCase() || null);
  }
}

@Controller('programs/:programId/test-runs')
export class TestRunsController {
  constructor(private readonly runs: TestRunsService, @Inject(APP_CONFIG) private readonly config: AppConfig) {}

  @Post(':id/signoff')
  signoff(@Param('programId') programId: string, @Param('id') id: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.runs.signoff(programId, id, body ?? {}, teamName(this.config.dataDir, programId, (req as Request & { tlUser?: { username: string } }).tlUser?.username));
  }

  @Get()
  list(@Param('programId') programId: string) {
    return this.runs.list(programId);
  }

  @Post()
  create(@Param('programId') programId: string, @Body() body: Record<string, unknown>) {
    return this.runs.create(programId, body ?? {});
  }

  @Get('compare')
  compare(@Param('programId') programId: string, @Query('a') a = '', @Query('b') b = '') {
    return this.runs.compare(programId, a, b);
  }

  @Get(':id/junit.xml')
  async junit(@Param('programId') programId: string, @Param('id') id: string, @Res() res: Response) {
    const { xml, name } = await this.runs.junit(programId, id);
    const file = `${programId}-${name.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'run'}.xml`;
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${file}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.send(xml);
  }

  @Delete(':id')
  remove(@Param('programId') programId: string, @Param('id') id: string) {
    return this.runs.remove(programId, id);
  }
}

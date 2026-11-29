import { BadRequestException, Body, Controller, DefaultValuePipe, Get, Headers, NotFoundException, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { FindingsService } from '../findings/findings.service';
import { ImportsService } from '../imports/imports.service';
import { IngestService } from '../ingest/ingest.service';
import { searchTraffic } from '../inventory/search';
import { PrismaService } from '../prisma/prisma.service';
import { ReportService } from '../report/report.service';
import { TestRunsService } from '../report/test-runs';
import { TestCasesService } from '../qa/test-cases';

/** Where the command-line tool sends files: raw bytes under this path. */
export const AUTOMATION_IMPORT_PATH = '/api/automation/import';
/** Where it sends JUnit XML or Newman JSON results: raw bytes under this path. */
export const AUTOMATION_RESULTS_PATH = '/api/automation/results';

/*
 * The command-line tool's way in (scripts and CI on this computer): one key
 * per program, made in Settings, sent as "Authorization: Bearer slk_…". It
 * imports files, queries traffic, reads endpoints, findings, single requests,
 * the report and the retest. It cannot change scope, decide findings, or
 * reach anything else. The MCP server (scripts/scopelace-mcp.mjs) uses the
 * read-only routes only.
 */
@Controller('automation')
export class AutomationController {
  constructor(
    private readonly keys: IngestService,
    private readonly imports: ImportsService,
    private readonly findings: FindingsService,
    private readonly report: ReportService,
    private readonly prisma: PrismaService,
    private readonly cases: TestCasesService,
    private readonly runs: TestRunsService,
  ) {}

  @Get('whoami')
  async whoami(@Headers('authorization') auth: string | undefined) {
    const row = await this.keys.automationRow(auth);
    return { programId: row.programId, key: row.label };
  }

  @Post('import')
  async import(@Headers('authorization') auth: string | undefined, @Headers('x-scopelace-file-name') name: string | undefined, @Body() body: unknown) {
    const row = await this.keys.automationRow(auth);
    if (!Buffer.isBuffer(body) || body.length === 0) throw new BadRequestException('Send the file as the request body (Content-Type application/octet-stream)');
    const file = (name ?? '').replace(/[^\w.@-]+/g, '_').slice(0, 120) || 'cli-import';
    return this.imports.importFile(row.programId, { originalname: file, buffer: body }, false);
  }

  @Get('search')
  async search(@Headers('authorization') auth: string | undefined, @Query('query') query = '', @Query('take', new DefaultValuePipe(100), ParseIntPipe) take = 100) {
    const row = await this.keys.automationRow(auth);
    return searchTraffic(this.prisma, row.programId, String(query), take);
  }

  /** The API map: endpoints with how often they were called, their statuses and where testing stands. Read-only. */
  @Get('endpoints')
  async endpoints(@Headers('authorization') auth: string | undefined, @Query('take', new DefaultValuePipe(200), ParseIntPipe) take = 200) {
    const row = await this.keys.automationRow(auth);
    const rows = await this.prisma.endpoint.findMany({
      where: { programId: row.programId },
      orderBy: { hitCount: 'desc' },
      take: Math.min(Math.max(take, 1), 1000),
      select: { id: true, method: true, host: true, pathTemplate: true, hitCount: true, statuses: true, queryParams: true, bodyParams: true, lastSeenAt: true, review: { select: { status: true, claimedBy: true } }, _count: { select: { hypotheses: true } } },
    });
    return rows.map(({ review, _count, ...e }) => ({ ...e, review: review?.status ?? 'untested', testing: review?.claimedBy ?? null, findings: _count.hypotheses }));
  }

  /** Ideas and findings with their status and how to verify them. Read-only. */
  @Get('findings')
  async listFindings(@Headers('authorization') auth: string | undefined, @Query('status') status?: string) {
    const row = await this.keys.automationRow(auth);
    const ok = ['unverified', 'confirmed', 'refuted'];
    return this.prisma.hypothesis.findMany({
      where: { programId: row.programId, ...(status && ok.includes(status) && { status }) },
      orderBy: { createdAt: 'desc' },
      take: 500,
      select: { id: true, title: true, status: true, severity: true, cwe: true, cvssScore: true, confidence: true, source: true, rationale: true, verifySteps: true, reportedAt: true, endpoint: { select: { method: true, host: true, pathTemplate: true } } },
    });
  }

  /** One stored request and response, as stored: secrets already masked. Read-only. */
  @Get('exchanges/:id')
  async exchange(@Headers('authorization') auth: string | undefined, @Param('id') id: string) {
    const row = await this.keys.automationRow(auth);
    const x = await this.prisma.exchange.findFirst({ where: { id, programId: row.programId }, select: { id: true, startedAt: true, status: true, entry: true, endpoint: { select: { method: true, host: true, pathTemplate: true } } } });
    if (!x) throw new NotFoundException('No such request in this program');
    return x;
  }

  /** Results of an automated run (JUnit XML or Newman JSON) as test-case results, as the Test cases page imports them. */
  @Post('results')
  async results(@Headers('authorization') auth: string | undefined, @Body() body: unknown) {
    const row = await this.keys.automationRow(auth);
    if (!Buffer.isBuffer(body) || body.length === 0) throw new BadRequestException('Send the results file as the request body (Content-Type application/octet-stream)');
    return this.cases.importResults(row.programId, { text: body.toString('utf8') }, `command line (${row.label})`);
  }

  /** The release gate against the current results: what a run saved now would get. Read-only; the release decision stays with a person. */
  @Get('gate')
  async gate(@Headers('authorization') auth: string | undefined, @Query('suite') suite?: string) {
    const row = await this.keys.automationRow(auth);
    const s = typeof suite === 'string' && suite.trim() ? suite.trim().toLowerCase().slice(0, 60) : null;
    return this.runs.readiness(row.programId, s);
  }

  @Get('retest')
  async retest(@Headers('authorization') auth: string | undefined) {
    const row = await this.keys.automationRow(auth);
    return this.findings.retest(row.programId);
  }

  @Get('report')
  async getReport(@Headers('authorization') auth: string | undefined) {
    const row = await this.keys.automationRow(auth);
    const r = await this.report.build(row.programId);
    return { programId: row.programId, markdown: r.markdown, summary: r.summary };
  }
}

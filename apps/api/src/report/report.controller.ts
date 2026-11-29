import { Body, Controller, Delete, Get, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { reportOptions } from './report-markdown';
import { ReportService } from './report.service';

@Controller('programs/:programId/report')
export class ReportController {
  constructor(private readonly report: ReportService) {}

  @Get()
  get(@Param('programId') programId: string) {
    return this.report.build(programId);
  }

  /**
   * One self-contained HTML file (no scripts, images embedded) to hand to people without ScopeLace.
   * ?version=full|summary|retest and ?sections=a,b generate that version instead of using your edited text;
   * ?cover=1, ?contents=1, ?breaks=1 shape the printed layout; ?inline=1 opens it in the browser to print;
   * ?preview=1 is the in-app preview (shown inline, not counted as an export).
   */
  @Get('html')
  async html(@Param('programId') programId: string, @Query() q: Record<string, unknown>, @Res() res: Response) {
    const on = (k: string) => q[k] === '1' || q[k] === 'true';
    const { html, name } = await this.report.html(programId, { ...(q.version || q.sections ? { report: reportOptions(q) } : {}), cover: on('cover'), contents: on('contents'), pageBreaks: on('breaks'), preview: on('preview') });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', `${on('preview') || on('inline') ? 'inline' : 'attachment'}; filename="${name}"`);
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.send(html);
  }

  /** The report as Markdown for one version or a set of sections (see html). Counted as an export. */
  @Get('markdown')
  async markdown(@Param('programId') programId: string, @Query() q: Record<string, unknown>, @Res() res: Response) {
    const text = await this.report.markdown(programId, reportOptions(q));
    await this.report.exported(programId, `markdown-${reportOptions(q).version}`);
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${programId}-report-${reportOptions(q).version}-${new Date().toISOString().slice(0, 10)}.md"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.send(text);
  }

  /** A one-page status for a lead or client: progress, goals, findings by severity, coverage; no traffic. */
  @Get('status.html')
  async status(@Param('programId') programId: string, @Res() res: Response) {
    const { html, name } = await this.report.statusHtml(programId);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.send(html);
  }

  /** Test cases as CSV, one row per endpoint, for a spreadsheet, Jira, Xray or TestRail. */
  @Get('test-cases.csv')
  async testCases(@Param('programId') programId: string, @Res() res: Response) {
    const csv = await this.report.testCasesCsv(programId);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${programId}-test-cases-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.send(`\uFEFF${csv}`);
  }

  /** Coverage by role as CSV, one row per recorded cell (environment, endpoint, test user, status, note). */
  @Get('role-coverage.csv')
  async roleCoverage(@Param('programId') programId: string, @Res() res: Response) {
    const csv = await this.report.roleCoverageCsv(programId);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${programId}-coverage-by-role-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.send(`\uFEFF${csv}`);
  }

  /** Confirmed defects as CSV, one row per bug with expected and actual result, for a Jira or Azure DevOps bug import. */
  @Get('defects.csv')
  async defects(@Param('programId') programId: string, @Res() res: Response) {
    const csv = await this.report.defectsCsv(programId);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${programId}-defects-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.send(`\uFEFF${csv}`);
  }

  /** Test results as JUnit XML for CI dashboards: one case per endpoint, a confirmed defect is a failure. */
  @Get('junit.xml')
  async junit(@Param('programId') programId: string, @Res() res: Response) {
    const xml = await this.report.junitXml(programId);
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${programId}-test-results-${new Date().toISOString().slice(0, 10)}.xml"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.send(xml);
  }

  /** Pieces of a confirmed finding to insert while writing. */
  @Get('snippets/:hypothesisId')
  snippets(@Param('programId') programId: string, @Param('hypothesisId') hypothesisId: string) {
    return this.report.snippets(programId, hypothesisId);
  }

  /** Earlier saved versions of a draft, newest first. */
  @Get('drafts/:key/versions')
  versions(@Param('programId') programId: string, @Param('key') key: string, @Query('platform') platform = 'generic') {
    return this.report.versions(programId, key, platform);
  }

  @Get('submission/:hypothesisId')
  submission(@Param('programId') programId: string, @Param('hypothesisId') hypothesisId: string, @Query('platform') platform = 'generic') {
    return this.report.submission(programId, hypothesisId, platform);
  }

  /** The editable text of a submission (key = finding id) or of the whole report (key = "report"). */
  @Get('drafts/:key')
  draft(@Param('programId') programId: string, @Param('key') key: string, @Query('platform') platform = 'generic') {
    return this.report.draft(programId, key, platform);
  }

  @Put('drafts/:key')
  saveDraft(@Param('programId') programId: string, @Param('key') key: string, @Query('platform') platform = 'generic', @Body() body: { title?: unknown; body?: unknown }) {
    return this.report.saveDraft(programId, key, platform, body ?? {});
  }

  @Delete('drafts/:key')
  resetDraft(@Param('programId') programId: string, @Param('key') key: string, @Query('platform') platform = 'generic') {
    return this.report.resetDraft(programId, key, platform);
  }

  /** Called when the user downloads or prints, so exports show in the audit log. */
  @Post('exported')
  async exported(@Param('programId') programId: string, @Query('format') format = 'markdown') {
    await this.report.exported(programId, ['markdown', 'print'].includes(format) ? format : 'markdown');
    return { ok: true };
  }
}

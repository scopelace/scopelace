import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { classifyFinding, compareEvidence, focusOf, FINDING_BACKGROUND, FINDING_FIX, type Platform, PLATFORMS, submissionMarkdown, submissionChecks, submissionFields, type SubmissionInput, credentialsOf, type EvidenceRole, FINDING_CLASSES, type HarEntry, type PocBlock, pocBlock, pocMarkdown, type Redactor, proofComparison, stepEvidence, storyVerdict, type StoryStepView, type StoryVerdict, reportHtml, type ReportFigure, junitXml, parseRunRows, runCounts } from '@scopelace/core';
import { GoalsService } from '../goals/goals.controller';
import { AuditService } from '../audit/audit.service';
import { REDACTOR } from '../common/redactor.provider';
import { CoverageService } from '../coverage/coverage.service';
import { PrismaService } from '../prisma/prisma.service';
import { FindingsService } from '../findings/findings.service';
import { ProgramsService } from '../programs/programs.service';
import { VERSION } from '../version';
import { InsightService } from '../insight/insight.service';
import { RoleCoverageService } from '../qa/role-coverage';
import { type ReportOptions, RETEST_WORD, ROLE_WORD, STATE_WORD, toMarkdown, VERSION_SECTIONS } from './report-markdown';

export interface ExportOptions {
  /** Generate this version or these sections; without it, your edited text (or the full report) is used. */
  report?: ReportOptions;
  cover?: boolean;
  contents?: boolean;
  pageBreaks?: boolean;
  /** Shown in the app before downloading: not counted as an export. */
  preview?: boolean;
}

const MAX_VERSIONS = 30;

/** One CSV cell: one line, redacted, quoted, and never read as a spreadsheet formula. */
function csvCell(v: unknown, redactor: Redactor): string {
  let t = String(v ?? '').replace(/\r?\n/g, ' ');
  // A cell starting with = + - @ would run as a formula in a spreadsheet.
  if (/^[=+\-@\t]/.test(t)) t = `'${t}`;
  return `"${redactor.text(t).replace(/"/g, '""')}"`;
}
const ORDER = ['critical', 'high', 'medium', 'low', 'info'];

export type RetestVerdict = 'fixed' | 'open' | 'changed' | 'not-retested' | 'no-proof';
export type TestResult = 'passed' | 'failed' | 'blocked' | 'in-progress' | 'skipped' | 'not-run';
export interface TestResultRow { key: string; endpointId: string; endpoint: string; method: string; host: string; path: string; result: TestResult; tester: string | null; defects: string[]; note: string | null; /** Each defect with its expected and actual result, for a JUnit failure. */ failureText: string }

export interface ReportFinding {
  id: string;
  /** The latest retest against the captured proof: fixed, still open, changed, not retested yet. */
  retest: { verdict: RetestVerdict; reason: string; at: string | null } | null;
  n: number;
  title: string;
  severity: string;
  endpoint: string;
  origin: string;
  description: string;
  steps: string[];
  /** Bug-ticket fields: what should happen, what happens instead. Empty when not written. */
  expected: string;
  actual: string;
  /** After confirmation: open, fixed (waiting for retest), verified, reopened; with builds and how often it reopened. */
  state: 'open' | 'fixed' | 'verified' | 'reopened';
  fixedIn: string | null;
  verifiedIn: string | null;
  reopenCount: number;
  evidence: string;
  decidedAt: string | null;
  cvss: string | null;
  cvssScore: number | null;
  cwe: string | null;
  class: string;
  /** Standard remediation advice for the class. */
  fix: string;
  /** What this class of issue is and why it matters. */
  background: string;
  /** Like a scanner's confidence: certain (shown with captured requests), firm (confirmed by hand, or the retest answer changed). */
  confidence: 'certain' | 'firm';
  attachments: { id: string; name: string; mime: string }[];
  /** Captured requests linked as proof of concept, with what differs between baseline and proof. */
  poc: { blocks: PocBlock[]; comparison: string[] };
  /**
   * demonstrated: a captured proof request is linked (the steps are written from it when a baseline is linked too);
   * confirmed: confirmed by hand, with no captured proof.
   */
  evidenceLevel: EvidenceLevel;
  /** Where the steps came from: the two captures, or what was written on the finding. */
  stepsFrom: 'captures' | 'written';
}

export type EvidenceLevel = 'demonstrated' | 'confirmed';

/** An unverified idea the researcher chose to list, never presented as a finding. */
export interface PlausibleRisk { title: string; endpoint: string; why: string; author: string | null }

export interface Report {
  program: { id: string; name: string; authorizationSource: string; confirmedBy: string; expiresAt: string | null; rules: { kind: string; target: string; note?: string }[] };
  generatedAt: string;
  version: string;
  period: { from: string | null; to: string | null };
  summary: { confirmed: number; bySeverity: Record<string, number>; unverified: number; refuted: number; endpoints: number; requests: number };
  findings: ReportFinding[];
  /** Ideas listed as plausible risks: not demonstrated, kept apart from the findings. */
  plausible: PlausibleRisk[];
  /** Findings the researcher put in order, each step labelled by its evidence. */
  stories: { title: string; summary: string | null; author: string | null; verdict: StoryVerdict; steps: StoryStepView[] }[];
  coverage: { percent: number; done: number; total: number; currentPhase: string; items: { phase: string; title: string; status: string; note: string | null; ref: string | null; asvs: string[] }[] };
  leads: { total: number; open: number; done: number; dismissed: number };
  sources: string[];
  /** The work journal, oldest first. */
  journal: { at: string; endpoint: string | null; text: string }[];
  /** Who is testing: shapes the title and wording (security assessment or QA test report). */
  focus: 'security' | 'qa' | 'both';
  /** The goals set for the program, with how far each got. */
  goals: { title: string; status: string; endpoints: number; tested: number; confirmed: number; ruledOut: number }[];
  /** Endpoints by test status. */
  testing: { tested: number; testing: number; skipped: number; untested: number };
  /** One row per endpoint: passed (tested, no confirmed defect), failed (a confirmed defect), in progress, skipped, not run. */
  testResults: TestResultRow[];
  /** Saved test runs, oldest first, with their counts: the trend across builds. */
  testRuns: { name: string; environment: string | null; at: string; counts: Record<TestResult, number>; caseCounts: Record<TestResult, number>; gate: 'go' | 'no-go' | null; decision: 'go' | 'no-go' | null; signedBy: string | null }[];
  /** The test case library with each case's latest result. */
  testCases: { ref: string; title: string; endpoint: string; tags: string[]; result: TestResult; actual: string | null; defect: string | null; tester: string | null }[];
  /** What changed since the report was last exported (titles); since is null before the first export. */
  changes: { since: string | null; confirmed: string[]; fixed: string[]; verified: string[]; reopened: string[]; runs: string[]; casesRun: number };
  /** Coverage by role per environment: what testers recorded for each endpoint and test user. */
  roleCoverage: RoleCoverageReport;
  /** What changed in the application with the latest import: null with fewer than two imports. */
  appChanges: AppChangesReport | null;
  markdown: string;
}

export type RoleStatusWord = 'verified' | 'pending' | 'failed' | 'na';
export interface RoleCoverageReport {
  roles: string[];
  environments: {
    name: string;
    counts: Record<RoleStatusWord | 'recorded', number>;
    cellsTotal: number;
    /** Cells where traffic showed the user calling the endpoint but nothing was recorded. */
    toRecord: number;
    rows: { endpoint: string; host: string; cells: Record<string, { status: RoleStatusWord; note: string | null; recordedBy: string | null } | null> }[];
  }[];
}
export interface AppChangesReport {
  since: string;
  importName: string;
  newEndpoints: string[];
  changed: { endpoint: string; user: string; attention: string; what: string[] }[];
  retest: string[];
  notSeen: string[];
}

const origin = (source: string, model: string | null) =>
  source === 'manual' ? 'manual' : source === 'tool' ? `tool ${model ?? ''}`.trim() : model === 'claude-code' ? 'Claude Code' : source === 'module' ? `module ${model ?? ''}`.trim() : `local AI ${model ?? ''}`.trim();


/**
 * The engagement report: confirmed findings only, plus what was covered and
 * how. Every string passes the redactor once more on the way out, so a value
 * typed into a note by mistake is masked too.
 */
@Injectable()
export class ReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
    private readonly coverage: CoverageService,
    private readonly audit: AuditService,
    @Inject(REDACTOR) private readonly redactor: Redactor,
    private readonly findings: FindingsService,
    private readonly goals: GoalsService,
    private readonly roleCoverage: RoleCoverageService,
    private readonly insight: InsightService,
  ) {}

  /**
   * The report as one HTML file for readers without ScopeLace: your edited
   * text when there is one, then the confirmed findings' images embedded.
   */
  async html(programId: string, opts: ExportOptions = {}): Promise<{ html: string; name: string }> {
    const r = await this.build(programId);
    // Your edited text, unless a version or sections were asked for: those are generated.
    const generated = Boolean(opts.report);
    const d = generated ? null : await this.draft(programId, 'report', 'report');
    const md = generated ? this.redactor.text(toMarkdown(r, opts.report)) : d!.body;
    const title = generated ? (md.match(/^# (.+)$/m)?.[1] ?? r.program.name) : d!.title;
    const figures: ReportFigure[] = [];
    // Images belong with the full findings; a summary or retest version leaves them out.
    const withFigures = !generated || (opts.report!.version === 'full' && (opts.report!.sections ?? VERSION_SECTIONS.full).includes('findings'));
    for (const f of withFigures ? r.findings : []) {
      for (const a of f.attachments.filter((x) => x.mime.startsWith('image/'))) {
        const data = await this.findings.readRaw(programId, a.id);
        if (data) figures.push({ finding: `${f.n}. ${f.title}`, name: a.name, mime: a.mime, base64: data.toString('base64') });
      }
    }
    const date = new Date().toISOString().slice(0, 10);
    const layout = {
      ...(opts.cover && { cover: { title, lines: [r.program.name, ...(generated && opts.report!.version !== 'full' ? [opts.report!.version === 'summary' ? 'Summary for managers and clients' : 'Retest report'] : []), `${date} · ScopeLace ${VERSION}`, 'Confidential: secrets in captured traffic are masked.'] } }),
      contents: Boolean(opts.contents),
      pageBreaks: Boolean(opts.pageBreaks),
      footer: `${r.program.name} · ${date}`,
    };
    const html = reportHtml(md, { title, generatedBy: `Generated by ScopeLace ${VERSION} on ${date}. Secrets in captured traffic are masked; attached images are shown as they were added.`, figures, layout });
    if (!opts.preview) await this.audit.record({ action: 'report.exported', targetType: 'program', targetId: programId, detail: { format: 'html', figures: figures.length, version: opts.report?.version ?? 'edited' } });
    return { html, name: `${programId}-report${generated && opts.report!.version !== 'full' ? `-${opts.report!.version}` : ''}-${date}.html` };
  }

  /** One confirmed finding as a submission for a bug-bounty platform's report form. */
  async submission(programId: string, hypothesisId: string, platform: string) {
    if (!PLATFORMS.some((p) => p.id === platform)) throw new BadRequestException(`platform must be one of ${PLATFORMS.map((p) => p.id).join(', ')}`);
    const f = (await this.build(programId)).findings.find((x) => x.id === hypothesisId);
    if (!f) throw new NotFoundException('Only confirmed findings of this program can be written up');
    const input: SubmissionInput = { title: f.title, severity: f.severity, endpoint: f.endpoint, className: f.class, fix: f.fix, cwe: f.cwe, cvss: f.cvss, cvssScore: f.cvssScore, description: f.description, steps: f.steps, evidence: f.evidence, poc: f.poc, attachments: f.attachments.map((a) => a.name), evidenceLevel: f.evidenceLevel };
    const markdown = submissionMarkdown(input, platform as Platform);
    return { platform, title: f.title, markdown, fields: submissionFields(input, platform as Platform) };
  }

  /**
   * The text being written: the saved edit if there is one, otherwise what
   * ScopeLace generates, with the platform's form fields and what to fix
   * before sending. key is a finding id, or "report" for the whole report.
   */
  async draft(programId: string, key: string, platform: string) {
    const generated =
      key === 'report'
        ? await this.build(programId).then((r) => ({ title: `Security assessment: ${r.program.name}`, body: r.markdown, fields: [] as { label: string; value: string }[] }))
        : await this.submission(programId, key, platform).then((x) => ({ title: x.title, body: x.markdown, fields: x.fields }));
    const saved = await this.prisma.reportDraft.findUnique({ where: { programId_key_platform: { programId, key, platform: key === 'report' ? 'report' : platform } } });
    const title = saved?.title ?? generated.title;
    const body = saved?.body ?? generated.body;
    return {
      key,
      platform: key === 'report' ? 'report' : platform,
      title,
      body,
      edited: Boolean(saved),
      updatedAt: saved?.updatedAt ?? null,
      generated: { title: generated.title, body: generated.body },
      fields: generated.fields.map((f) => (f.label === 'Title' ? { ...f, value: title } : f)),
      checks: submissionChecks(body),
    };
  }

  /** Saves an edit. Like everything ScopeLace stores, the text is redacted first: secrets typed in come back masked. */
  async saveDraft(programId: string, key: string, platform: string, input: { title?: unknown; body?: unknown }) {
    if (typeof input.title !== 'string' || typeof input.body !== 'string') throw new BadRequestException('Send {"title": "...", "body": "..."}');
    if (input.title.length > 300 || input.body.length > 200_000) throw new BadRequestException('The title is limited to 300 characters and the text to 200,000');
    if (key !== 'report') await this.submission(programId, key, platform);
    const p = key === 'report' ? 'report' : platform;
    const data = { title: this.redactor.text(input.title), body: this.redactor.text(input.body) };
    await this.keepVersion(programId, key, p);
    await this.prisma.reportDraft.upsert({ where: { programId_key_platform: { programId, key, platform: p } }, create: { programId, key, platform: p, ...data }, update: data });
    await this.audit.record({ action: 'report.draft-saved', targetType: 'program', targetId: programId, detail: { key, platform: p } });
    return this.draft(programId, key, platform);
  }

  /** Drops the edit; the generated text comes back. */
  async resetDraft(programId: string, key: string, platform: string) {
    await this.keepVersion(programId, key, key === 'report' ? 'report' : platform);
    await this.prisma.reportDraft.deleteMany({ where: { programId, key, platform: key === 'report' ? 'report' : platform } });
    return this.draft(programId, key, platform);
  }

  /** Before a save or reset, the current saved text becomes a version (the last 30 are kept). */
  private async keepVersion(programId: string, key: string, platform: string) {
    const cur = await this.prisma.reportDraft.findUnique({ where: { programId_key_platform: { programId, key, platform } } });
    if (!cur) return;
    await this.prisma.reportDraftVersion.create({ data: { programId, key, platform, title: cur.title, body: cur.body } });
    const old = await this.prisma.reportDraftVersion.findMany({ where: { programId, key, platform }, orderBy: { createdAt: 'desc' }, skip: MAX_VERSIONS, select: { id: true } });
    if (old.length) await this.prisma.reportDraftVersion.deleteMany({ where: { id: { in: old.map((x) => x.id) } } });
  }

  async versions(programId: string, key: string, platform: string) {
    await this.programs.get(programId);
    return this.prisma.reportDraftVersion.findMany({ where: { programId, key, platform: key === 'report' ? 'report' : platform }, orderBy: { createdAt: 'desc' }, select: { id: true, title: true, body: true, createdAt: true } });
  }

  /**
   * Pieces of one confirmed finding to insert while writing (the editor's
   * / commands): its whole section, steps as captured, request and response,
   * what differs, how to fix, the CVSS line. Masked like everything else.
   */
  async snippets(programId: string, hypothesisId: string) {
    const r = await this.build(programId);
    const f = r.findings.find((x) => x.id === hypothesisId);
    if (!f) throw new NotFoundException('Only confirmed findings of this program can be inserted');
    const input: SubmissionInput = { title: f.title, severity: f.severity, endpoint: f.endpoint, className: f.class, fix: f.fix, cwe: f.cwe, cvss: f.cvss, cvssScore: f.cvssScore, description: f.description, steps: f.steps, evidence: f.evidence, poc: f.poc, attachments: f.attachments.map((a) => a.name), evidenceLevel: f.evidenceLevel };
    const section = submissionMarkdown(input, 'generic').replace(/^# /, '## ').replace(/^## (?!#)/gm, (m, off: number) => (off === 0 ? m : '### '));
    return {
      title: f.title,
      section: section.trimEnd(),
      steps: f.steps.map((s, i) => `${i + 1}. ${s}`).join('\n'),
      request: pocMarkdown(f.poc.blocks, []).filter((l) => l !== '**Proof of concept**').join('\n').trim(),
      differs: f.poc.comparison.map((c) => `- ${c}`).join('\n'),
      fix: f.fix ? `**How to fix.** ${f.fix}` : '',
      cvss: f.cvssScore !== null ? `**Severity:** ${f.severity}, CVSS ${f.cvssScore.toFixed(1)} (\`${f.cvss}\`)${f.cwe ? ` · ${f.cwe}` : ''}` : `**Severity:** ${f.severity}${f.cwe ? ` · ${f.cwe}` : ''}`,
      evidence: f.evidenceLevel === 'demonstrated' ? 'Demonstrated with captured requests.' : 'Confirmed by hand; no captured proof attached.',
    };
  }

  async build(programId: string): Promise<Report> {
    const row = await this.programs.get(programId);
    const scope = await this.programs.scopeOf(programId);
    const r = (s: string) => this.redactor.text(s);
    const [hyps, cov, leadGroups, runs, endpoints, requests, span] = await Promise.all([
      this.prisma.hypothesis.findMany({ where: { programId }, include: { endpoint: { select: { method: true, host: true, pathTemplate: true } }, attachments: { select: { id: true, name: true, mime: true }, orderBy: { createdAt: 'asc' } }, evidence: { orderBy: { createdAt: 'asc' }, include: { exchange: { select: { entry: true } } } } } }),
      this.coverage.get(programId),
      this.prisma.lead.groupBy({ by: ['status'], where: { programId }, _count: { _all: true } }),
      this.prisma.importRun.findMany({ where: { programId, status: 'completed' }, select: { adapter: true }, distinct: ['adapter'] }),
      this.prisma.endpoint.count({ where: { programId } }),
      this.prisma.exchange.count({ where: { programId } }),
      this.prisma.exchange.aggregate({ where: { programId }, _min: { startedAt: true }, _max: { startedAt: true } }),
    ]);
    const identities = await this.prisma.identity.findMany({ where: { programId }, select: { label: true, fingerprints: true } });
    const owner = new Map<string, string>();
    for (const i of identities) for (const fp of i.fingerprints as string[]) owner.set(fp, i.label);
    const who = (e: HarEntry) => credentialsOf(e).filter((c) => c.use === 'sent').map((c) => owner.get(c.fingerprint)).find(Boolean) ?? null;
    const poc = (ev: (typeof hyps)[number]['evidence']) => {
      const items = ev.map((x) => ({ role: x.role as EvidenceRole, caption: x.caption ? r(x.caption) : null, entry: x.exchange.entry as unknown as HarEntry }));
      const blocks = items.map((x) => {
        const b = pocBlock({ ...x, identity: who(x.entry) });
        return { ...b, request: r(b.request), response: r(b.response), curl: r(b.curl), ...(b.note && { note: r(b.note) }) };
      });
      const base = items.find((x) => x.role === 'baseline');
      const proof = items.find((x) => x.role === 'proof');
      const recorded = base && proof ? proofComparison({ ...base, identity: who(base.entry) }, { ...proof, identity: who(proof.entry) }).steps.map(r) : null;
      return { blocks, comparison: base && proof ? compareEvidence(base.entry, proof.entry).map(r) : [], recorded, hasProof: Boolean(proof) };
    };
    const confirmed = hyps
      .filter((h) => h.status === 'confirmed')
      .sort((a, b) => ORDER.indexOf(a.severity ?? 'info') - ORDER.indexOf(b.severity ?? 'info'));
    const bySeverity: Record<string, number> = {};
    for (const h of confirmed) bySeverity[h.severity ?? 'info'] = (bySeverity[h.severity ?? 'info'] ?? 0) + 1;
    const retests = new Map((await this.findings.retest(programId).catch(() => ({ findings: [] as { findingId: string; verdict: RetestVerdict; reason: string; retestedAt: string | null }[] }))).findings.map((x) => [x.findingId, { verdict: x.verdict as RetestVerdict, reason: r(x.reason), at: x.retestedAt }]));
    const findings: ReportFinding[] = confirmed.map((h, i) => {
      const p = poc(h.evidence);
      const written = (Array.isArray(h.verifySteps) ? (h.verifySteps as unknown[]) : []).map((s) => r(String(s)));
      return {
      id: h.id,
      retest: retests.get(h.id) ?? null,
      n: i + 1,
      title: r(h.title),
      severity: h.severity ?? 'info',
      endpoint: r(`${h.endpoint.method} ${h.endpoint.host}${h.endpoint.pathTemplate}`),
      origin: h.source === 'manual' ? 'manual' : `${origin(h.source, h.model)}, confirmed by hand`,
      description: r(h.rationale),
      steps: p.recorded ?? written,
      expected: r(h.expected ?? ''),
      actual: r(h.actual ?? ''),
      state: (h.defectState ?? 'open') as ReportFinding['state'],
      fixedIn: h.fixedIn ? r(h.fixedIn) : null,
      verifiedIn: h.verifiedIn ? r(h.verifiedIn) : null,
      reopenCount: h.reopenCount,
      stepsFrom: p.recorded ? ('captures' as const) : ('written' as const),
      evidenceLevel: p.hasProof ? ('demonstrated' as const) : ('confirmed' as const),
      evidence: r(h.notes ?? ''),
      decidedAt: h.decidedAt?.toISOString() ?? null,
      cvss: h.cvss,
      cvssScore: h.cvssScore,
      cwe: h.cwe,
      class: FINDING_CLASSES[classifyFinding(h)].label,
      fix: FINDING_FIX[classifyFinding(h)] ?? '',
      background: FINDING_BACKGROUND[classifyFinding(h)] ?? '',
      confidence: p.hasProof && retests.get(h.id)?.verdict !== 'changed' ? ('certain' as const) : ('firm' as const),
      attachments: h.attachments.map((a) => ({ ...a, name: r(a.name) })),
      poc: { blocks: p.blocks, comparison: p.comparison },
      };
    });
    const number = new Map(findings.map((f) => [f.id, f.n]));
    const hypById = new Map(hyps.map((h) => [h.id, h]));
    const storyRows = await this.prisma.impactStory.findMany({ where: { programId }, orderBy: { createdAt: 'asc' } });
    const stories = storyRows.map((s) => {
      const steps: StoryStepView[] = (s.steps as { hypothesisId: string; note: string }[]).flatMap((x) => {
        const h = hypById.get(x.hypothesisId);
        const evidence = h ? stepEvidence(h.status, h.evidence.some((e) => e.role === 'proof')) : null;
        if (!h || !evidence) return [];
        return [{ n: 0, title: r(h.title), endpoint: r(`${h.endpoint.method} ${h.endpoint.host}${h.endpoint.pathTemplate}`), evidence, note: r(x.note), findingNumber: number.get(h.id) ?? null }];
      }).map((x, i) => ({ ...x, n: i + 1 }));
      return { title: r(s.title), summary: s.summary ? r(s.summary) : null, author: s.author, verdict: storyVerdict(steps.map((x) => x.evidence)), steps };
    }).filter((s) => s.steps.length > 0);
    const plausible: PlausibleRisk[] = hyps
      .filter((h) => h.status === 'unverified' && h.plausible)
      .map((h) => ({ title: r(h.title), endpoint: r(`${h.endpoint.method} ${h.endpoint.host}${h.endpoint.pathTemplate}`), why: r(h.rationale), author: h.author }));
    const leads = { total: 0, open: 0, done: 0, dismissed: 0 };
    for (const g of leadGroups) {
      leads.total += g._count._all;
      if (g.status === 'done') leads.done += g._count._all;
      else if (g.status === 'dismissed') leads.dismissed += g._count._all;
      else leads.open += g._count._all;
    }
    const changes = await this.changesSince(programId, confirmed.map((h) => ({ id: h.id, title: r(h.title), decidedAt: h.decidedAt, fixedAt: h.fixedAt, verifiedAt: h.verifiedAt })));
    const report: Omit<Report, 'markdown'> = {
      program: {
        id: row.id,
        name: r(row.name),
        authorizationSource: r(scope.authorization.source),
        confirmedBy: r(scope.authorization.confirmedBy),
        expiresAt: scope.authorization.expiresAt ?? null,
        rules: scope.rules.map((x) => ({
          kind: x.kind,
          target: `${x.host}${x.paths ? ` ${x.paths.join(', ')}` : ''}${x.ports ? ` ports ${x.ports.join(', ')}` : ''}`,
          ...(x.note && { note: r(x.note) }),
        })),
      },
      generatedAt: new Date().toISOString(),
      version: VERSION,
      period: { from: span._min.startedAt?.toISOString() ?? null, to: span._max.startedAt?.toISOString() ?? null },
      summary: {
        confirmed: confirmed.length,
        bySeverity,
        unverified: hyps.filter((h) => h.status === 'unverified').length,
        refuted: hyps.filter((h) => h.status === 'refuted').length,
        endpoints,
        requests,
      },
      findings,
      plausible,
      stories,
      coverage: {
        percent: cov.progress.percent,
        done: cov.progress.done,
        total: cov.progress.total,
        currentPhase: cov.currentPhase,
        items: cov.items.map((i) => ({ phase: i.phase, title: i.title, status: i.status, note: i.note ? r(i.note) : null, ref: i.ref, asvs: i.asvs })),
      },
      leads,
      sources: runs.map((x) => x.adapter).sort(),
      journal: await this.journalFor(programId, r),
      focus: focusOf(scope),
      goals: (await this.goals.list(programId)).map((g) => ({ title: r(g.title), status: g.status, endpoints: g.progress.endpoints, tested: g.progress.tested, confirmed: g.progress.confirmed, ruledOut: g.progress.ruledOut })),
      testing: await this.testingCounts(programId, endpoints),
      testResults: await this.testResults(programId),
      testRuns: (await this.prisma.testRun.findMany({ where: { programId }, orderBy: { createdAt: 'asc' }, take: 50 })).map((t) => ({ name: r(t.name), environment: t.environment ? r(t.environment) : null, at: t.createdAt.toISOString(), counts: runCounts(parseRunRows(t.results)), caseCounts: runCounts(parseRunRows(t.cases)), gate: (t.gate as { verdict?: 'go' | 'no-go' } | null)?.verdict ?? null, decision: (t.decision as 'go' | 'no-go' | null) ?? null, signedBy: t.signedBy ? r(t.signedBy) : null })),
      testCases: (await this.prisma.testCase.findMany({ where: { programId }, orderBy: { number: 'asc' }, take: 5000, include: { endpoint: { select: { method: true, host: true, pathTemplate: true } }, hypothesis: { select: { title: true, severity: true, defectState: true } } } })).map((c) => ({
        ref: `TC-${c.number}`, title: r(c.title), endpoint: c.endpoint ? r(`${c.endpoint.method} ${c.endpoint.host}${c.endpoint.pathTemplate}`) : '', tags: c.tags.split(',').filter(Boolean), result: c.result as TestResult, actual: c.actual ? r(c.actual) : null,
        defect: c.hypothesis ? r(`${c.hypothesis.title} (${c.hypothesis.severity ?? 'info'}, ${c.hypothesis.defectState ?? 'open'})`) : null, tester: c.testedBy,
      })),
      changes,
      roleCoverage: await this.roleCoverageReport(programId),
      appChanges: await this.appChangesReport(programId),
    };
    return { ...report, markdown: this.redactor.text(toMarkdown(report)) };
  }

  /** Every environment's recorded cells, redacted; rows with nothing recorded are counted, not listed. */
  async roleCoverageReport(programId: string): Promise<RoleCoverageReport> {
    const r = (x: string) => this.redactor.text(x);
    const first = await this.roleCoverage.get(programId);
    const roles = first.roles.map((x) => r(x.label));
    const envs = first.environments.length ? first.environments : [];
    const environments: RoleCoverageReport['environments'] = [];
    for (const env of envs) {
      const g = env === first.environment ? first : await this.roleCoverage.get(programId, env);
      let toRecord = 0;
      for (const row of g.rows) for (const role of g.roles) if (!row.cells[role.key] && (row.observed[role.key]?.count ?? 0) > 0) toRecord += 1;
      environments.push({
        name: r(env),
        counts: g.counts,
        cellsTotal: g.cellsTotal,
        toRecord,
        rows: g.rows
          .filter((row) => Object.keys(row.cells).length > 0)
          .slice(0, 3000)
          .map((row) => ({
            endpoint: r(`${row.endpoint.method} ${row.endpoint.pathTemplate}`),
            host: r(row.endpoint.host),
            cells: Object.fromEntries(g.roles.map((role) => {
              const c = row.cells[role.key];
              return [r(role.label), c ? { status: c.status as RoleStatusWord, note: c.note ? r(c.note) : null, recordedBy: c.recordedBy } : null];
            })),
          })),
      });
    }
    return { roles, environments };
  }

  /** The latest import against everything before it, as on What changed. */
  async appChangesReport(programId: string): Promise<AppChangesReport | null> {
    const r = (x: string) => this.redactor.text(x);
    const c = await this.insight.changes(programId);
    if (!c.since || c.imports.length < 2) return null;
    const name = (e: { method: string; host: string; pathTemplate: string }) => r(`${e.method} ${e.host}${e.pathTemplate}`);
    const changedIds = [...new Set(c.changes.map((x) => x.endpoint.id))];
    const tested = new Set((await this.prisma.endpointReview.findMany({ where: { programId, endpointId: { in: changedIds }, status: 'tested' }, select: { endpointId: true } })).map((x) => x.endpointId));
    return {
      since: new Date(c.since).toISOString(),
      importName: r(c.imports[0]!.fileName ?? c.imports[0]!.adapter),
      newEndpoints: c.newEndpoints.map(name),
      changed: c.changes.slice(0, 500).map((x) => ({ endpoint: name(x.endpoint), user: r(x.user), attention: x.attention, what: x.changes.map((y) => r(y.text)) })),
      retest: c.changes.filter((x) => tested.has(x.endpoint.id)).map((x) => name(x.endpoint)).filter((v, i, a) => a.indexOf(v) === i),
      notSeen: c.notSeen.map(name),
    };
  }

  /** Coverage by role as CSV: one row per recorded cell, for a spreadsheet or a test management import. */
  async roleCoverageCsv(programId: string): Promise<string> {
    const rep = await this.roleCoverageReport(programId);
    const c = (v: unknown) => csvCell(v, this.redactor);
    const lines = [['Environment', 'Host', 'Endpoint', 'Test user', 'Status', 'Note', 'Recorded by'].map(c).join(',')];
    for (const env of rep.environments) {
      for (const row of env.rows) {
        for (const [role, cell] of Object.entries(row.cells)) {
          if (cell) lines.push([env.name || 'default', row.host, row.endpoint, role, ROLE_WORD[cell.status], cell.note ?? '', cell.recordedBy ?? ''].map(c).join(','));
        }
      }
    }
    await this.audit.record({ action: 'report.exported', targetType: 'program', targetId: programId, detail: { format: 'role-coverage.csv', rows: lines.length - 1 } });
    return `${lines.join('\r\n')}\r\n`;
  }

  /** The report as Markdown for one version (full, summary, retest) or a chosen set of sections. */
  async markdown(programId: string, opts: ReportOptions): Promise<string> {
    const { markdown: _full, ...report } = await this.build(programId);
    return this.redactor.text(toMarkdown(report, opts));
  }

  /** The last export, and what happened after it: findings confirmed, fixed, verified, reopened; runs saved; cases run. */
  private async changesSince(programId: string, confirmed: { id: string; title: string; decidedAt: Date | null; fixedAt: Date | null; verifiedAt: Date | null }[]): Promise<Report['changes']> {
    const last = await this.prisma.auditEvent.findFirst({ where: { action: 'report.exported', targetType: 'program', targetId: programId }, orderBy: { at: 'desc' }, select: { at: true } });
    if (!last) return { since: null, confirmed: [], fixed: [], verified: [], reopened: [], runs: [], casesRun: 0 };
    const since = last.at;
    const after = (d: Date | null) => Boolean(d && d > since);
    const byId = new Map(confirmed.map((c) => [c.id, c.title]));
    const [reopens, runs, casesRun] = await Promise.all([
      this.prisma.auditEvent.findMany({ where: { action: 'defect.reopen', targetType: 'hypothesis', targetId: { in: [...byId.keys()] }, at: { gt: since } }, select: { targetId: true }, distinct: ['targetId'] }),
      this.prisma.testRun.findMany({ where: { programId, createdAt: { gt: since } }, select: { name: true }, orderBy: { createdAt: 'asc' } }),
      this.prisma.testCase.count({ where: { programId, testedAt: { gt: since } } }),
    ]);
    return {
      since: since.toISOString(),
      confirmed: confirmed.filter((c) => after(c.decidedAt)).map((c) => c.title),
      fixed: confirmed.filter((c) => after(c.fixedAt)).map((c) => c.title),
      verified: confirmed.filter((c) => after(c.verifiedAt)).map((c) => c.title),
      reopened: reopens.map((x) => byId.get(x.targetId ?? '')).filter((x): x is string => Boolean(x)),
      runs: runs.map((x) => this.redactor.text(x.name)),
      casesRun,
    };
  }

  /** Each endpoint's result, from its test status and its confirmed defects. Redacted. */
  async testResults(programId: string): Promise<TestResultRow[]> {
    const r = (x: string) => this.redactor.text(x);
    const eps = await this.prisma.endpoint.findMany({
      where: { programId },
      orderBy: [{ host: 'asc' }, { pathTemplate: 'asc' }, { method: 'asc' }],
      take: 5000,
      select: { id: true, method: true, host: true, pathTemplate: true, review: { select: { status: true, note: true, claimedBy: true } }, hypotheses: { where: { status: 'confirmed', OR: [{ defectState: null }, { defectState: { not: 'verified' } }] }, select: { title: true, severity: true, expected: true, actual: true } } },
    });
    return eps.map((e) => {
      const defects = e.hypotheses.map((h) => r(`${h.title}${h.severity ? ` (${h.severity})` : ''}`));
      const st = e.review?.status;
      const result: TestResult = defects.length ? 'failed' : st === 'tested' ? 'passed' : st === 'testing' ? 'in-progress' : st === 'skip' ? 'skipped' : 'not-run';
      const failureText = e.hypotheses.map((h, i) => [defects[i], h.expected ? `Expected: ${r(h.expected)}` : '', h.actual ? `Actual: ${r(h.actual)}` : ''].filter(Boolean).join('\n')).join('\n\n');
      return { key: r(`${e.method} ${e.host}${e.pathTemplate}`), endpointId: e.id, endpoint: r(`${e.method} ${e.pathTemplate}`), method: e.method, host: e.host, path: r(e.pathTemplate), result, tester: e.review?.claimedBy ?? null, defects, note: e.review?.note ? r(e.review.note) : null, failureText };
    });
  }

  /** JUnit XML of the current results for CI dashboards: one case per endpoint, a confirmed defect is a failure. */
  async junitXml(programId: string): Promise<string> {
    const program = await this.programs.get(programId);
    const rows = await this.testResults(programId);
    // Coverage by role: one suite per test user and environment, a Failed cell is a failure.
    const rc = await this.roleCoverageReport(programId);
    const asResult: Record<RoleStatusWord, TestResult> = { verified: 'passed', failed: 'failed', pending: 'in-progress', na: 'skipped' };
    const roleRows = rc.environments.flatMap((env) => env.rows.flatMap((row) => Object.entries(row.cells).flatMap(([role, cell]) => (cell ? [{
      host: `Coverage by role · ${role}${env.name ? ` · ${env.name}` : ''}`,
      endpoint: row.endpoint,
      result: asResult[cell.status],
      defects: cell.status === 'failed' ? [cell.note ?? 'Failed for this test user'] : [],
      failureText: cell.note ?? 'Recorded as failed for this test user',
    }] : []))));
    await this.audit.record({ action: 'report.exported', targetType: 'program', targetId: programId, detail: { format: 'junit.xml', rows: rows.length + roleRows.length } });
    return junitXml(this.redactor.text(program.name), [...rows, ...roleRows], new Date().toISOString());
  }

  /**
   * Confirmed defects as CSV, one row per bug, in the columns a Jira (or
   * Azure DevOps, Linear) bug import maps: summary, priority, steps,
   * expected and actual result, and the build it was found in.
   */
  async defectsCsv(programId: string): Promise<string> {
    const rep = await this.build(programId);
    const latest = rep.testRuns.at(-1)?.name ?? '';
    const priority: Record<string, string> = { critical: 'Highest', high: 'High', medium: 'Medium', low: 'Low', info: 'Lowest' };
    const head = ['Summary', 'Issue Type', 'Priority', 'Severity', 'Component', 'Endpoint', 'Description', 'Steps to Reproduce', 'Expected Result', 'Actual Result', 'Found in', 'CWE', 'CVSS', 'Retest', 'Evidence', 'Status', 'Fixed in', 'Verified in', 'Reopened'];
    const rows = rep.findings.map((f) => [
      f.title,
      'Bug',
      priority[f.severity] ?? 'Medium',
      f.severity,
      f.endpoint.split(' ')[1]?.split('/')[0] ?? '',
      f.endpoint,
      f.description,
      f.steps.map((x, i) => `${i + 1}. ${x}`).join(' '),
      f.expected,
      f.actual,
      latest,
      f.cwe ?? '',
      f.cvssScore !== null ? f.cvssScore.toFixed(1) : '',
      f.retest && f.retest.verdict !== 'no-proof' ? RETEST_WORD[f.retest.verdict] : '',
      f.evidenceLevel === 'demonstrated' ? 'Demonstrated (captured requests)' : 'Confirmed by hand',
      STATE_WORD[f.state],
      f.fixedIn ?? '',
      f.verifiedIn ?? '',
      f.reopenCount,
    ]);
    await this.audit.record({ action: 'report.exported', targetType: 'program', targetId: programId, detail: { format: 'defects.csv', rows: rows.length } });
    return [head, ...rows].map((cols) => cols.map((c) => csvCell(c, this.redactor)).join(',')).join('\r\n') + '\r\n';
  }

  private async testingCounts(programId: string, endpoints: number) {
    const g = await this.prisma.endpointReview.groupBy({ by: ['status'], where: { programId }, _count: { _all: true } });
    const n = (k: string) => g.find((x) => x.status === k)?._count._all ?? 0;
    const tested = n('tested');
    const testing = n('testing');
    const skipped = n('skip');
    return { tested, testing, skipped, untested: Math.max(0, endpoints - tested - testing - skipped) };
  }

  /**
   * A one-page status for whoever leads or commissioned the work: progress,
   * goals, findings by severity with their titles, coverage. No requests or
   * responses. One HTML file with no scripts, every value escaped.
   */
  async statusHtml(programId: string): Promise<{ html: string; name: string }> {
    const r = await this.build(programId);
    const e = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
    const t = r.testing;
    const pctOf = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);
    const sevOrder = ['critical', 'high', 'medium', 'low', 'info'];
    const sevColor: Record<string, string> = { critical: '#8f1d3f', high: '#b4232a', medium: '#a25e00', low: '#2b62a6', info: '#5b6472' };
    const title = r.focus === 'qa' ? 'QA status' : r.focus === 'both' ? 'Security and QA status' : 'Security testing status';
    const phases = [...new Set(r.coverage.items.map((i) => i.phase))].map((ph) => {
      const items = r.coverage.items.filter((i) => i.phase === ph && i.status !== 'na');
      return { ph, done: items.filter((i) => i.status === 'done').length, total: items.length };
    });
    const bar = (p: number, color = '#2547f5') => `<div class="bar"><span style="width:${p}%;background:${color}"></span></div>`;
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(title)}: ${e(r.program.name)}</title>
<style>
body{font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1b1f24;background:#fff;margin:0}
main{max-width:920px;margin:0 auto;padding:40px 24px}
h1{font-size:26px;margin:0 0 4px}h2{font-size:17px;margin:32px 0 10px;border-bottom:1px solid #e3e6ea;padding-bottom:6px}
.muted{color:#5b6472;font-size:13px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin-top:24px}
.kpi{border:1px solid #e3e6ea;border-radius:10px;padding:12px 14px}.kpi b{display:block;font-size:26px;font-variant-numeric:tabular-nums}.kpi span{color:#5b6472;font-size:13px}
.bar{height:8px;background:#eef0f3;border-radius:99px;overflow:hidden;margin-top:8px}.bar span{display:block;height:100%;border-radius:99px}
table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;padding:7px 8px;border-bottom:1px solid #eef0f3;vertical-align:top}th{color:#5b6472;font-weight:500;font-size:12px}
.sev{display:inline-block;border-radius:6px;padding:1px 8px;color:#fff;font-size:12px;font-weight:600;text-transform:capitalize}
code{font:12px ui-monospace,SFMono-Regular,Menlo,monospace;color:#3d4450}
footer{margin-top:40px;color:#5b6472;font-size:12px}
@media print{main{padding:0}.kpi{break-inside:avoid}}
</style></head><body><main>
<h1>${e(title)}: ${e(r.program.name)}</h1>
<div class="muted">${e(r.generatedAt.slice(0, 10))} · traffic from ${e(r.period.from?.slice(0, 10) ?? '—')} to ${e(r.period.to?.slice(0, 10) ?? '—')} · authorized by ${e(r.program.authorizationSource)}</div>
<div class="kpis">
<div class="kpi"><b>${t.tested} / ${r.summary.endpoints}</b><span>endpoints tested${t.testing ? `, ${t.testing} in progress` : ''}</span>${bar(pctOf(t.tested, r.summary.endpoints), '#127a48')}</div>
<div class="kpi"><b>${r.summary.confirmed}</b><span>confirmed ${r.focus === 'qa' ? 'defects' : 'findings'}</span></div>
<div class="kpi"><b>${r.summary.unverified}</b><span>ideas still to check</span></div>
<div class="kpi"><b>${r.coverage.percent}%</b><span>checklist covered (${r.coverage.done} of ${r.coverage.total})</span>${bar(r.coverage.percent)}</div>
${r.goals.length ? `<div class="kpi"><b>${r.goals.filter((g) => g.status === 'met').length} / ${r.goals.length}</b><span>goals met</span></div>` : ''}
</div>
${r.goals.length ? `<h2>Goals</h2><table><tr><th>Goal</th><th>Status</th><th>Endpoints tested</th><th>Confirmed</th><th>Ruled out</th></tr>${r.goals.map((g) => `<tr><td>${e(g.title)}</td><td>${e(g.status)}</td><td>${g.tested} of ${g.endpoints}</td><td>${g.confirmed}</td><td>${g.ruledOut}</td></tr>`).join('')}</table>` : ''}
<h2>${r.focus === 'qa' ? 'Defects' : 'Findings'}</h2>
${r.findings.length ? `<table><tr><th>#</th><th>Title</th><th>Severity</th><th>Where</th></tr>${[...r.findings].sort((a, b) => sevOrder.indexOf(a.severity) - sevOrder.indexOf(b.severity)).map((f) => `<tr><td>${f.n}</td><td>${e(f.title)}</td><td><span class="sev" style="background:${sevColor[f.severity] ?? '#5b6472'}">${e(f.severity)}</span></td><td><code>${e(f.endpoint)}</code></td></tr>`).join('')}</table>` : '<p class="muted">None confirmed yet.</p>'}
<h2>Checklist by phase</h2>
<table><tr><th>Phase</th><th>Done</th><th style="width:40%"></th></tr>${phases.map((p) => `<tr><td>${e(p.ph)}</td><td>${p.done} of ${p.total}</td><td>${bar(pctOf(p.done, p.total))}</td></tr>`).join('')}</table>
<footer>Status snapshot from ScopeLace ${e(VERSION)}. It holds no captured requests or responses; the full report with proof is shared separately.</footer>
</main></body></html>`;
    await this.audit.record({ action: 'report.exported', targetType: 'program', targetId: programId, detail: { format: 'status.html' } });
    return { html, name: `${programId}-status-${new Date().toISOString().slice(0, 10)}.html` };
  }

  /**
   * Test cases as CSV, one row per endpoint: what it is, its test status,
   * the goals it belongs to and the findings on it. Opens in a spreadsheet
   * and imports into Jira, Xray or TestRail. Paths only, no traffic.
   */
  async testCasesCsv(programId: string): Promise<string> {
    await this.programs.get(programId);
    const [eps, goals] = await Promise.all([
      this.prisma.endpoint.findMany({
        where: { programId },
        orderBy: [{ host: 'asc' }, { pathTemplate: 'asc' }, { method: 'asc' }],
        select: { id: true, method: true, host: true, pathTemplate: true, hitCount: true, statuses: true, review: { select: { status: true, note: true, claimedBy: true } }, hypotheses: { select: { title: true, status: true, severity: true } } },
      }),
      this.goals.list(programId),
    ]);
    const goalsOf = new Map<string, string[]>();
    for (const g of goals) for (const e of g.endpoints) goalsOf.set(e.id, [...(goalsOf.get(e.id) ?? []), g.title]);
    const q = (v: unknown) => csvCell(v, this.redactor);
    const head = ['Summary', 'Method', 'Host', 'Path', 'Test status', 'Tester', 'Statuses seen', 'Requests', 'Goals', 'Confirmed findings', 'Open ideas', 'Note'];
    const rows = eps.map((e) => [
      `${e.method} ${e.pathTemplate}`,
      e.method,
      e.host,
      e.pathTemplate,
      { tested: 'Tested', testing: 'In progress', skip: 'Skipped' }[e.review?.status ?? ''] ?? 'Not tested',
      e.review?.claimedBy ?? '',
      (e.statuses as number[]).join(' '),
      e.hitCount,
      (goalsOf.get(e.id) ?? []).join('; '),
      e.hypotheses.filter((h) => h.status === 'confirmed').map((h) => `${h.title}${h.severity ? ` (${h.severity})` : ''}`).join('; '),
      e.hypotheses.filter((h) => h.status === 'unverified').length,
      e.review?.note ?? '',
    ]);
    await this.audit.record({ action: 'report.exported', targetType: 'program', targetId: programId, detail: { format: 'test-cases.csv', rows: rows.length } });
    return [head, ...rows].map((r) => r.map(q).join(',')).join('\r\n') + '\r\n';
  }

  private async journalFor(programId: string, r: (s: string) => string) {
    const notes = await this.prisma.journalEntry.findMany({ where: { programId }, orderBy: { createdAt: 'asc' }, take: 500 });
    const eps = await this.prisma.endpoint.findMany({ where: { id: { in: notes.map((n) => n.endpointId).filter((x): x is string => Boolean(x)) } }, select: { id: true, method: true, pathTemplate: true } });
    const label = new Map(eps.map((e) => [e.id, `${e.method} ${e.pathTemplate}`]));
    return notes.map((n) => ({ at: n.createdAt.toISOString(), endpoint: n.endpointId ? (label.get(n.endpointId) ?? null) : null, text: r(n.text) }));
  }

  async exported(programId: string, format: string) {
    await this.audit.record({ action: 'report.exported', targetType: 'program', targetId: programId, detail: { format } });
  }
}


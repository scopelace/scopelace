import { BadRequestException, ConflictException, HttpException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ASK_SYSTEM_PROMPT, buildFindingReview, buildRequestQuestion, credentialsOf, endpointEvidence, FINDING_REVIEW_PROMPT, parseFindingReview, focusOf, type HarEntry, parseRequestAdvice, type ProgramFocus, type Redactor } from '@scopelace/core';
import { AuditService } from '../audit/audit.service';
import { REDACTOR } from '../common/redactor.provider';
import { APP_CONFIG, type AppConfig } from '../config';
import { PrismaService } from '../prisma/prisma.service';
import { ModelRouter } from './model-router';

/**
 * "Ask about this request": the local model explains one captured (redacted)
 * request and its response, points at the parts that decide access or value,
 * and suggests checks with what a secure app should answer. It only reads
 * and suggests; nothing is sent anywhere. Questions and answers are redacted
 * again and not stored, apart from an audit line.
 */
@Injectable()
export class RequestAdviceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly router: ModelRouter,
    private readonly audit: AuditService,
    @Inject(REDACTOR) private readonly redactor: Redactor,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Exactly what "Ask about a request" would send for the newest captured
   * request, without sending it: shown before a program is switched to a
   * cloud model.
   */
  async preview(programId: string): Promise<{ endpoint: string; system: string; user: string } | null> {
    const x = await this.prisma.exchange.findFirst({ where: { programId }, orderBy: { startedAt: 'desc' }, select: { id: true } });
    if (!x) return null;
    return this.ask(programId, x.id, {}, true) as Promise<{ endpoint: string; system: string; user: string }>;
  }

  async ask(programId: string, exchangeId: string, body: { question?: unknown; history?: unknown }, dry = false) {
    const x = await this.prisma.exchange.findFirst({
      where: { id: exchangeId, programId },
      select: { id: true, endpointId: true, entry: true, endpoint: { select: { method: true, host: true, pathTemplate: true } } },
    });
    if (!x) throw new NotFoundException('Request not found in this program');
    const question = this.redactor.text(typeof body?.question === 'string' ? body.question.slice(0, 1000) : '');
    const history = (Array.isArray(body?.history) ? body.history : [])
      .filter((h): h is { question: string; answer: string } => Boolean(h) && typeof (h as { question?: unknown }).question === 'string' && typeof (h as { answer?: unknown }).answer === 'string')
      .slice(-3)
      .map((h) => ({ question: this.redactor.text(h.question.slice(0, 500)), answer: h.answer.slice(0, 800) }));
    if (question.length > 0 && question.length < 3) throw new BadRequestException('Ask a question, or leave it empty for an overview');

    const ids = await this.prisma.identity.findMany({ where: { programId }, select: { label: true, fingerprints: true } });
    const owner = new Map<string, string>();
    for (const i of ids) for (const fp of i.fingerprints as string[]) owner.set(fp, i.label);
    const who = (e: HarEntry) => credentialsOf(e).filter((c) => c.use === 'sent').map((c) => owner.get(c.fingerprint)).find(Boolean) ?? null;
    const entry = x.entry as unknown as HarEntry;
    const user = who(entry);
    const others = await this.prisma.exchange.findMany({ where: { programId, endpointId: x.endpointId }, select: { entry: true, status: true, durationMs: true }, take: 300, orderBy: { startedAt: 'desc' } });
    const calls = others.map((o) => ({ status: o.status, user: who(o.entry as unknown as HarEntry), ms: o.durationMs }));
    const otherUsers = [...new Set(calls.map((c) => c.user).filter((u): u is string => Boolean(u) && u !== user))];
    // Short, structured facts instead of raw tool output: small models answer better from these.
    const [found, cases] = await Promise.all([
      this.prisma.hypothesis.findMany({ where: { programId, endpointId: x.endpointId }, select: { source: true, title: true, severity: true, status: true }, take: 50, orderBy: { createdAt: 'desc' } }),
      this.prisma.testCase.findMany({ where: { programId, endpointId: x.endpointId }, select: { number: true, title: true, result: true, actual: true }, take: 50, orderBy: { number: 'asc' } }),
    ]);
    const evidence = endpointEvidence({ calls, findings: found, cases }).map((l) => this.redactor.text(l));

    const program = await this.prisma.program.findUnique({ where: { id: programId }, select: { scope: true } });
    const focus = focusOf(program?.scope as { focus?: ProgramFocus } | null);
    const prompt = buildRequestQuestion(entry, { endpoint: `${x.endpoint.method} ${x.endpoint.host}${x.endpoint.pathTemplate}`, user, otherUsers, question, history, focus, evidence });
    if (dry) return { endpoint: `${x.endpoint.method} ${x.endpoint.host}${x.endpoint.pathTemplate}`, system: ASK_SYSTEM_PROMPT, user: this.redactor.text(prompt) };
    let model = this.config.models.triage;
    let where: string | undefined;
    let content: string;
    try {
      const reply = await this.router.chat({ programId, job: 'ask', localModel: model, system: ASK_SYSTEM_PROMPT, user: prompt });
      ({ content, model } = reply);
      where = reply.where;
    } catch (e) {
      if (e instanceof HttpException) throw e;
      throw new ConflictException(`The local model is not reachable (${(e as Error).message}). Start Ollama and try again.`);
    }
    let advice;
    try {
      advice = parseRequestAdvice(JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1)));
    } catch (e) {
      throw new ConflictException(`The model's answer could not be used (${(e as Error).message}). Ask again.`);
    }
    const r = (t: string) => this.redactor.text(t);
    const clean = {
      summary: r(advice.summary),
      answer: r(advice.answer),
      risk: advice.risk ? { level: advice.risk.level, why: r(advice.risk.why) } : null,
      sensitive: advice.sensitive.map((p) => ({ part: r(p.part), why: r(p.why) })),
      checks: advice.checks.map((c) => ({ check: r(c.check), why: r(c.why), expect: r(c.expect) })),
    };
    await this.audit.record({ action: 'ai.request-asked', targetType: 'exchange', targetId: x.id, detail: { programId, model, checks: clean.checks.length, followUp: history.length > 0, evidenceLines: evidence.length } });
    return { model, ...(where && { sentTo: where }), user, otherUsers, evidence, ...clean };
  }

  /**
   * "Review this finding": the local model reads the finding as written and its
   * linked captures, says whether the evidence supports it, what is missing,
   * what one check would settle it, and suggests a clearer expected/actual and
   * steps the tester may accept. Reads only; answers are not stored.
   */
  async reviewFinding(programId: string, id: string, body: { question?: unknown; history?: unknown }) {
    const h = await this.prisma.hypothesis.findFirst({
      where: { id, programId },
      include: { endpoint: { select: { method: true, host: true, pathTemplate: true } }, evidence: { orderBy: { createdAt: 'asc' }, take: 3, include: { exchange: { select: { entry: true } } } } },
    });
    if (!h) throw new NotFoundException('Finding not found in this program');
    const question = this.redactor.text(typeof body?.question === 'string' ? body.question.slice(0, 1000) : '');
    if (question.length > 0 && question.length < 3) throw new BadRequestException('Ask a question, or leave it empty for a review');
    const history = (Array.isArray(body?.history) ? body.history : [])
      .filter((x): x is { question: string; answer: string } => Boolean(x) && typeof (x as { question?: unknown }).question === 'string' && typeof (x as { answer?: unknown }).answer === 'string')
      .slice(-3)
      .map((x) => ({ question: this.redactor.text(x.question.slice(0, 500)), answer: x.answer.slice(0, 800) }));

    const ids = await this.prisma.identity.findMany({ where: { programId }, select: { label: true, fingerprints: true } });
    const owner = new Map<string, string>();
    for (const i of ids) for (const fp of i.fingerprints as string[]) owner.set(fp, i.label);
    const who = (e: HarEntry) => credentialsOf(e).filter((c) => c.use === 'sent').map((c) => owner.get(c.fingerprint)).find(Boolean) ?? null;
    const [calls, others, cases, program] = await Promise.all([
      this.prisma.exchange.findMany({ where: { programId, endpointId: h.endpointId }, select: { entry: true, status: true, durationMs: true }, take: 300, orderBy: { startedAt: 'desc' } }),
      this.prisma.hypothesis.findMany({ where: { programId, endpointId: h.endpointId, id: { not: h.id } }, select: { source: true, title: true, severity: true, status: true }, take: 50 }),
      this.prisma.testCase.findMany({ where: { programId, endpointId: h.endpointId }, select: { number: true, title: true, result: true, actual: true }, take: 50 }),
      this.prisma.program.findUnique({ where: { id: programId }, select: { scope: true } }),
    ]);
    const facts = endpointEvidence({ calls: calls.map((c) => ({ status: c.status, user: who(c.entry as unknown as HarEntry), ms: c.durationMs })), findings: others, cases }).map((l) => this.redactor.text(l));
    const r = (t: string | null) => (t ? this.redactor.text(t) : t);
    const prompt = buildFindingReview({
      title: r(h.title)!, status: h.status, severity: h.severity, endpoint: `${h.endpoint.method} ${h.endpoint.host}${h.endpoint.pathTemplate}`,
      rationale: r(h.rationale)!, expected: r(h.expected), actual: r(h.actual), notes: r(h.notes),
      steps: (Array.isArray(h.verifySteps) ? (h.verifySteps as unknown[]) : []).map((x) => this.redactor.text(String(x))),
      evidence: h.evidence.map((e) => ({ role: e.role, identity: who(e.exchange.entry as unknown as HarEntry), entry: e.exchange.entry as unknown as HarEntry })),
    }, { question, history, facts, focus: focusOf(program?.scope as { focus?: ProgramFocus } | null) });
    let model = this.config.models.triage;
    let where: string | undefined;
    let content: string;
    try {
      const reply = await this.router.chat({ programId, job: 'review', localModel: model, system: FINDING_REVIEW_PROMPT, user: prompt });
      ({ content, model } = reply);
      where = reply.where;
    } catch (e) {
      if (e instanceof HttpException) throw e;
      throw new ConflictException(`The local model is not reachable (${(e as Error).message}). Start Ollama and try again.`);
    }
    let review;
    try {
      review = parseFindingReview(JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1)));
    } catch (e) {
      throw new ConflictException(`The model's answer could not be used (${(e as Error).message}). Ask again.`);
    }
    const t = (x: string) => this.redactor.text(x);
    const clean = {
      verdict: review.verdict, why: t(review.why), answer: t(review.answer),
      missing: review.missing.map(t), confirm: review.confirm.map((c) => ({ check: t(c.check), expect: t(c.expect) })),
      suggested: { expected: t(review.suggested.expected), actual: t(review.suggested.actual), steps: review.suggested.steps.map(t) },
    };
    await this.audit.record({ action: 'ai.finding-reviewed', targetType: 'hypothesis', targetId: h.id, detail: { programId, model, verdict: clean.verdict, followUp: history.length > 0, evidence: h.evidence.length } });
    return { model, ...(where && { sentTo: where }), evidence: h.evidence.length, facts, ...clean };
  }
}

import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import {
  AnswerKey,
  RoutingError,
  SYSTEM_PROMPT,
  buildPrompt,
  focusOf,
  groundIdea,
  parseTriage,
  routeTask,
  type AiTask,
  type HarEntry,
  type Redactor,
} from '@scopelace/core';
import { arch, freemem, platform, totalmem } from 'node:os';
import type { Prisma } from '../generated/prisma/client';
import { AuditService } from '../audit/audit.service';
import { REDACTOR } from '../common/redactor.provider';
import { APP_CONFIG, type AppConfig } from '../config';
import { EventsService } from '../events/events.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';
import { CLAUDE_CODE_MODEL, ClaudeCodeClient } from './claude-code.client';
import { checkModelServer, current, saveModelServer } from './model-settings';
import { ModelRouter } from './model-router';
import { OllamaClient } from './ollama.client';

const TASKS: AiTask[] = ['triage', 'deep', 'second-opinion'];
const POLL_MS = 2_000;

@Injectable()
export class AiService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('AI');
  private timer: NodeJS.Timeout | undefined;
  private busy = false;
  private current: { jobId: string; abort: AbortController } | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly ollama: OllamaClient,
    private readonly router: ModelRouter,
    private readonly claude: ClaudeCodeClient,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(REDACTOR) private readonly redactor: Redactor,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.resumeInterrupted();
    if (this.config.aiWorker) this.timer = setInterval(() => void this.runNext(), POLL_MS);
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.current?.abort.abort();
  }

  /** Jobs that were running when the process stopped go back to the queue. */
  async resumeInterrupted(): Promise<number> {
    const { count } = await this.prisma.aiJob.updateMany({ where: { status: 'running' }, data: { status: 'queued', startedAt: null } });
    if (count) this.log.log(`Returned ${count} interrupted job(s) to the queue`);
    return count;
  }

  async testServer(body: unknown) {
    const errors = checkModelServer(body, true);
    if (errors.length) throw new BadRequestException(errors.join('; '));
    const b = body as { api: 'ollama' | 'openai'; url: string; apiKey?: string };
    // A key typed for the test, else the one saved for this server.
    const key = typeof b.apiKey === 'string' && b.apiKey.trim() ? b.apiKey.trim() : this.config.modelApiKey;
    try {
      return { ok: true, models: await OllamaClient.probe(b.api, b.url.trim(), key) };
    } catch (err) {
      return { ok: false, models: [], error: err instanceof Error ? err.message : String(err) };
    }
  }

  async setServer(body: unknown) {
    const before = current(this.config);
    let after;
    try {
      after = saveModelServer(this.config, body);
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : String(err));
    }
    this.ollama.forget();
    await this.audit.record({ action: 'ai.server-changed', targetType: 'system', targetId: 'model-server', detail: { before: { ...before, models: { ...before.models } }, after: { ...after, models: { ...after.models } }, key: this.config.modelApiKey ? 'set' : 'none' } as unknown as Prisma.InputJsonValue });
    return this.status();
  }

  async status() {
    let reachable = false;
    let installed: string[] = [];
    let error: string | undefined;
    try {
      installed = await this.ollama.installed();
      reachable = true;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
    const counts = await this.prisma.aiJob.groupBy({ by: ['status'], _count: { _all: true } });
    const roles = this.config.models;
    return {
      ollama: { url: this.ollama.baseUrl, api: this.ollama.api, reachable, hasKey: Boolean(this.config.modelApiKey), ...(error && { error }) },
      installed,
      roles: [
        { role: 'triage', model: roles.triage, installed: installed.includes(roles.triage) },
        { role: 'deep', model: roles.deep, installed: installed.includes(roles.deep) },
        { role: 'second-opinion', model: roles.secondOpinion, installed: installed.includes(roles.secondOpinion), optional: true },
      ],
      queue: Object.fromEntries(counts.map((c) => [c.status, c._count._all])),
      worker: this.config.aiWorker,
      cloud: 'Claude only on request: a reviewed handoff to copy, or a send to Claude Code after password confirmation',
      claude: await this.claude.available(),
      // For the model catalog: what fits on this computer. On Apple Silicon the
      // GPU shares system memory; elsewhere GPU memory is separate and unknown here.
      hardware: { totalGb: Math.round(totalmem() / 2 ** 30), freeGb: Math.round(freemem() / 2 ** 30), platform: platform(), arch: arch(), unifiedMemory: platform() === 'darwin' && arch() === 'arm64' },
    };
  }

  async enqueue(programId: string, body: { task?: unknown; endpointIds?: unknown; model?: unknown; because?: unknown }) {
    const task = body.task as AiTask;
    if (!TASKS.includes(task)) throw new BadRequestException(`task must be one of ${TASKS.join(', ')}`);
    const scope = await this.programs.scopeOf(programId);
    if (scope.killSwitch) throw new ConflictException('The kill switch is on for this program');
    const ids = Array.isArray(body.endpointIds) ? body.endpointIds.filter((x): x is string => typeof x === 'string') : undefined;
    const endpoints = await this.prisma.endpoint.findMany({
      where: { programId, ...(ids && { id: { in: ids } }) },
      select: { id: true },
    });
    if (endpoints.length === 0) throw new BadRequestException('No matching endpoints');

    let installed: string[];
    try {
      installed = await this.ollama.installed();
    } catch {
      // This program sends endpoint analysis to a cloud model: the local server is not needed for it.
      if (!this.router.target(programId, 'triage')) throw new ConflictException(`The local model server (${this.ollama.api === 'openai' ? 'OpenAI-compatible' : 'Ollama'}) is not reachable at ${this.ollama.baseUrl}`);
      installed = Object.values(this.config.models);
    }
    let route;
    try {
      route = routeTask(task, this.config.models, new Set(installed), typeof body.model === 'string' ? body.model : undefined);
    } catch (err) {
      if (err instanceof RoutingError) throw new BadRequestException(err.message);
      throw err;
    }

    // Why each endpoint is looked at, when an event queued it (shown on the job).
    const because: Record<string, string> = body.because && typeof body.because === 'object' ? Object.fromEntries(Object.entries(body.because as Record<string, unknown>).filter((kv): kv is [string, string] => typeof kv[1] === 'string').map(([k, v]) => [k, v.slice(0, 160)])) : {};
    const waiting = await this.prisma.aiJob.count({ where: { programId, status: { in: ['queued', 'running'] } } });
    if (waiting + endpoints.length > this.config.aiQueueCap) {
      throw new ConflictException(`Queue budget: ${waiting} waiting, cap ${this.config.aiQueueCap} per program`);
    }
    await this.prisma.aiJob.createMany({
      data: endpoints.map((e) => ({ programId, endpointId: e.id, task, model: route.model, reason: because[e.id] ? `${because[e.id]} · ${route.reason}` : route.reason })),
    });
    await this.audit.record({ action: 'ai.jobs-queued', targetType: 'program', targetId: programId, detail: { task, model: route.model, reason: route.reason, count: endpoints.length } });
    this.events.emit('ai.queued', programId, { task, model: route.model, count: endpoints.length });
    return { queued: endpoints.length, model: route.model, reason: route.reason };
  }

  /**
   * Test on the lab: one model triages the endpoints that hold the lab's
   * known bugs, so the scorecard can say which bugs each model found.
   */
  async labTest(programId: string, body: { model?: unknown }) {
    const program = await this.programs.get(programId);
    if (!program.answerKey) throw new BadRequestException('Test on the lab needs a lab program with an answer key');
    if (typeof body.model !== 'string' || !body.model) throw new BadRequestException('Name the model to test');
    const key = AnswerKey.parse(program.answerKey);
    const wanted = new Set(key.bugs.map((b) => `${b.method} ${b.pathTemplate}`));
    const ids = (await this.prisma.endpoint.findMany({ where: { programId }, select: { id: true, method: true, pathTemplate: true } })).filter((e) => wanted.has(`${e.method} ${e.pathTemplate}`)).map((e) => e.id);
    if (!ids.length) throw new BadRequestException("None of the lab's known bugs are on endpoints captured yet. Record the lab first.");
    return this.enqueue(programId, { task: 'triage', endpointIds: ids, model: body.model, because: Object.fromEntries(ids.map((id) => [id, 'Lab test'])) });
  }

  list(programId: string) {
    return this.prisma.aiJob.findMany({
      where: { programId },
      orderBy: { createdAt: 'desc' },
      take: 200,
      omit: { result: true },
      include: { endpoint: { select: { method: true, host: true, pathTemplate: true } } },
    });
  }

  async cancel(jobId: string) {
    const job = await this.prisma.aiJob.findUnique({ where: { id: jobId } });
    if (!job) throw new NotFoundException('Job not found');
    if (job.status !== 'queued' && job.status !== 'running') throw new ConflictException(`Job is already ${job.status}`);
    if (this.current?.jobId === jobId) this.current.abort.abort();
    await this.prisma.aiJob.update({ where: { id: jobId }, data: { status: 'cancelled', finishedAt: new Date() } });
    await this.audit.record({ action: 'ai.job-cancelled', targetType: 'ai-job', targetId: jobId });
    this.events.emit('ai.updated', job.programId, { jobId, status: 'cancelled' });
    return { cancelled: true };
  }

  /** Runs the oldest queued job. One at a time: large local models share one machine. */
  /**
   * The exact prompt for an endpoint. Built from stored (already redacted)
   * samples and redacted once more, as the Claude handoff is, so the same
   * text is safe for a local model or for Claude.
   */
  private async promptFor(endpointId: string, task: string): Promise<string> {
    const endpoint = await this.prisma.endpoint.findUniqueOrThrow({ where: { id: endpointId } });
    const focus = focusOf(await this.programs.scopeOf(endpoint.programId).catch(() => null));
    const samples = await this.prisma.exchange.findMany({
      where: { endpointId: endpoint.id },
      orderBy: { startedAt: 'desc' },
      take: 3,
      select: { entry: true },
    });
    const prompt = buildPrompt((task === 'claude' ? 'deep' : task) as AiTask, {
      method: endpoint.method,
      host: endpoint.host,
      pathTemplate: endpoint.pathTemplate,
      statuses: endpoint.statuses as number[],
      queryParams: endpoint.queryParams as string[],
      bodyParams: endpoint.bodyParams as string[],
      samples: samples.map((s) => s.entry as unknown as HarEntry),
      focus,
    });
    return this.redactor.text(prompt);
  }

  /** What "Send to Claude" would send, word for word, and whether Claude Code is installed. */
  async claudePreview(programId: string, endpointId: string) {
    const endpoint = await this.prisma.endpoint.findFirst({ where: { id: endpointId, programId }, select: { id: true } });
    if (!endpoint) throw new NotFoundException('Endpoint not found');
    const prompt = await this.promptFor(endpointId, 'claude');
    return { ...(await this.claude.available()), system: SYSTEM_PROMPT, prompt, chars: prompt.length };
  }

  /** Queues one Claude Code job. The controller has already required a fresh password confirmation. */
  async enqueueClaude(programId: string, endpointId: string, body: { confirm?: unknown }) {
    if (body?.confirm !== true) throw new BadRequestException('Send {"confirm": true} after reviewing exactly what will be sent');
    const scope = await this.programs.scopeOf(programId);
    if (scope.killSwitch) throw new ConflictException('The kill switch is on for this program');
    const endpoint = await this.prisma.endpoint.findFirst({ where: { id: endpointId, programId }, select: { id: true } });
    if (!endpoint) throw new NotFoundException('Endpoint not found');
    const cli = await this.claude.available();
    if (!cli.version) throw new ConflictException(`Claude Code is not available: ${cli.error ?? 'unknown'}. Install it, or set SCOPELACE_CLAUDE_BIN.`);
    const waiting = await this.prisma.aiJob.count({ where: { programId, model: CLAUDE_CODE_MODEL, status: { in: ['queued', 'running'] } } });
    if (waiting >= 3) throw new ConflictException('Three Claude jobs are already waiting; let them finish first');
    const reason = 'Escalated to Claude Code by the user after a password confirmation';
    const job = await this.prisma.aiJob.create({ data: { programId, endpointId, task: 'claude', model: CLAUDE_CODE_MODEL, reason } });
    await this.audit.record({ action: 'claude.approved', targetType: 'endpoint', targetId: endpointId, detail: { programId, jobId: job.id } });
    this.events.emit('ai.queued', programId, { task: 'claude', model: CLAUDE_CODE_MODEL, count: 1 });
    return { queued: 1, jobId: job.id, model: CLAUDE_CODE_MODEL, reason };
  }

  async jobModel(jobId: string): Promise<string | null> {
    return (await this.prisma.aiJob.findUnique({ where: { id: jobId }, select: { model: true } }))?.model ?? null;
  }

  async runNext(): Promise<string | null> {
    if (this.busy) return null;
    this.busy = true;
    try {
      const job = await this.prisma.aiJob.findFirst({ where: { status: 'queued' }, orderBy: { createdAt: 'asc' } });
      if (!job) return null;
      const scope = await this.programs.scopeOf(job.programId);
      if (scope.killSwitch) {
        await this.prisma.aiJob.update({ where: { id: job.id }, data: { status: 'cancelled', error: 'Kill switch on', finishedAt: new Date() } });
        return job.id;
      }
      await this.prisma.aiJob.update({ where: { id: job.id }, data: { status: 'running', startedAt: new Date(), attempts: { increment: 1 } } });
      this.events.emit('ai.updated', job.programId, { jobId: job.id, status: 'running' });
      const abort = new AbortController();
      this.current = { jobId: job.id, abort };
      try {
        const prompt = await this.promptFor(job.endpointId, job.task);
        let reply: { content: string; latencyMs: number };
        let answeredBy = job.model;
        if (job.model === CLAUDE_CODE_MODEL) {
          await this.audit.record({ action: 'claude.sent', targetType: 'endpoint', targetId: job.endpointId, detail: { programId: job.programId, jobId: job.id, chars: prompt.length } });
          reply = await this.claude.run(SYSTEM_PROMPT, prompt, abort.signal);
        } else {
          const routed = await this.router.chat({ programId: job.programId, job: 'triage', localModel: job.model, system: SYSTEM_PROMPT, user: prompt, signal: abort.signal });
          reply = routed;
          // A cloud model answered instead: the job and its ideas carry its name.
          if (routed.via === 'cloud') {
            answeredBy = routed.model;
            await this.prisma.aiJob.update({ where: { id: job.id }, data: { model: answeredBy } });
          }
        }
        const result = parseTriage(reply.content);
        const fresh = await this.prisma.aiJob.findUnique({ where: { id: job.id }, select: { status: true } });
        if (fresh?.status === 'cancelled') return job.id;
        // Keep only ideas whose quoted facts are in the traffic the model was shown.
        const ep = await this.prisma.endpoint.findUniqueOrThrow({ where: { id: job.endpointId }, select: { method: true, pathTemplate: true, queryParams: true, bodyParams: true } });
        const shape = { method: ep.method, pathTemplate: ep.pathTemplate, queryParams: ep.queryParams as string[], bodyParams: ep.bodyParams as string[] };
        const exampleIds = (await this.prisma.exchange.findMany({ where: { endpointId: job.endpointId }, orderBy: { startedAt: 'desc' }, take: 3, select: { id: true } })).map((x) => x.id);
        const existing = new Set((await this.prisma.hypothesis.findMany({ where: { endpointId: job.endpointId, status: 'unverified', model: answeredBy }, select: { title: true } })).map((h) => h.title.trim().toLowerCase()));
        // Only the captured samples count as evidence, not the endpoint line the prompt starts with.
        const fence = prompt.indexOf('<<<UNTRUSTED_TRAFFIC');
        const trafficPart = fence >= 0 ? prompt.slice(fence) : prompt;
        const kept: { h: (typeof result.hypotheses)[number]; g: ReturnType<typeof groundIdea> }[] = [];
        const dropped: { title: string; reason: string }[] = [];
        for (const h of result.hypotheses) {
          const g = groundIdea(h.observed, trafficPart, shape);
          if (g.dropped) dropped.push({ title: h.title, reason: g.dropped });
          else if (existing.has(h.title.trim().toLowerCase())) dropped.push({ title: h.title, reason: 'duplicate' });
          else kept.push({ h, g });
        }
        await this.prisma.$transaction([
          this.prisma.aiJob.update({
            where: { id: job.id },
            data: { status: 'done', latencyMs: reply.latencyMs, promptChars: prompt.length, result: { ...result, dropped } as unknown as Prisma.InputJsonValue, finishedAt: new Date() },
          }),
          ...kept.map(({ h, g }) =>
            this.prisma.hypothesis.create({
              data: {
                programId: job.programId, endpointId: job.endpointId, aiJobId: job.id, model: answeredBy,
                title: h.title, rationale: `${h.rationale}${h.owasp ? ` (${h.owasp})` : ''}`, confidence: h.confidence, verifySteps: h.verify,
                strength: g.strength,
                grounding: { observed: g.observed, unknown: h.unknown, ifSafe: h.secure ?? null, ifNot: h.ifNot ?? null, exampleIds, modelSeverity: h.severity ?? null } as unknown as Prisma.InputJsonValue,
              },
            }),
          ),
        ]);
        // Ideas the model rates high or critical if proven: the notice says so, so it can reach a phone.
        const high = kept.filter(({ h }) => h.severity === 'high' || h.severity === 'critical').length;
        this.events.emit('ai.updated', job.programId, { jobId: job.id, status: 'done', hypotheses: kept.length, high, dropped: dropped.length });
      } catch (err) {
        const message = jobError(err);
        const fresh = await this.prisma.aiJob.findUnique({ where: { id: job.id }, select: { status: true } });
        if (fresh?.status !== 'cancelled') {
          await this.prisma.aiJob.update({ where: { id: job.id }, data: { status: 'failed', error: message, finishedAt: new Date() } });
          this.events.emit('ai.updated', job.programId, { jobId: job.id, status: 'failed' });
        }
      } finally {
        this.current = undefined;
      }
      return job.id;
    } finally {
      this.busy = false;
    }
  }

  async retry(jobId: string) {
    const job = await this.prisma.aiJob.findUnique({ where: { id: jobId } });
    if (!job) throw new NotFoundException('Job not found');
    if (job.status !== 'failed' && job.status !== 'cancelled') throw new ConflictException('Only failed or cancelled jobs can be retried');
    await this.prisma.aiJob.update({ where: { id: jobId }, data: { status: 'queued', error: null, startedAt: null, finishedAt: null } });
    await this.audit.record({ action: 'ai.job-retried', targetType: 'ai-job', targetId: jobId });
    return { queued: true };
  }

  async jobResult(jobId: string) {
    const job = await this.prisma.aiJob.findUnique({ where: { id: jobId } });
    if (!job) throw new NotFoundException('Job not found');
    return job;
  }
}

/**
 * Why a job failed, in words: a reply the format check could not read says so
 * (with the first problem), instead of a block of validation output.
 */
export function jobError(err: unknown): string {
  const issues = (err as { name?: string; issues?: { path?: (string | number)[]; message?: string }[] } | null);
  if (issues?.name === 'ZodError' && Array.isArray(issues.issues) && issues.issues.length) {
    const first = issues.issues[0]!;
    const where = first.path?.length ? first.path.join('.') : 'the answer';
    return `The model answered, but not in the format ScopeLace reads (${where}: ${first.message ?? 'not valid'}${issues.issues.length > 1 ? `, and ${issues.issues.length - 1} more` : ''}). Retry it, or pick another model in AI models.`.slice(0, 500);
  }
  if (err instanceof SyntaxError) return `The model's answer was not readable JSON. Retry it, or pick another model in AI models.`;
  return err instanceof Error ? err.message.slice(0, 500) : String(err).slice(0, 500);
}

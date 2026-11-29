import { Body, Controller, Get, Param, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { requireStepUp } from '../auth/step-up';
import { CLAUDE_CODE_MODEL } from './claude-code.client';
import { AiService } from './ai.service';
import { HypothesesService } from './hypotheses.service';
import { RequestAdviceService } from './request-advice.service';
import { ScopeDraftService } from './scope-draft.service';

@Controller()
export class AiController {
  constructor(
    private readonly ai: AiService,
    private readonly hypotheses: HypothesesService,
    private readonly scopeDraft: ScopeDraftService,
    private readonly advice: RequestAdviceService,
  ) {}

  /** Ask the local model about one captured request. Reads and suggests only. */
  @Post('programs/:programId/exchanges/:exchangeId/ask')
  ask(@Param('programId') programId: string, @Param('exchangeId') exchangeId: string, @Body() body: { question?: unknown; history?: unknown }) {
    return this.advice.ask(programId, exchangeId, body ?? {});
  }

  /** Ask the local model to review one finding against its captured evidence. Reads and suggests only. */
  @Post('programs/:programId/hypotheses/:id/review')
  reviewFinding(@Param('programId') programId: string, @Param('id') id: string, @Body() body: { question?: unknown; history?: unknown }) {
    return this.advice.reviewFinding(programId, id, body ?? {});
  }

  /** The local model reads a policy and proposes a scope for the setup wizard. Nothing is saved. */
  @Post('ai/scope-draft')
  draftScope(@Body() body: { policy?: unknown }) {
    return this.scopeDraft.draft(body);
  }

  @Get('ai/status')
  status() {
    return this.ai.status();
  }

  /** Try a local model server before saving it: lists its models. Loopback only. */
  @Post('ai/server/test')
  testServer(@Body() body: unknown) {
    return this.ai.testServer(body);
  }

  /** Use another local model server, or other models per job. Where redacted traffic goes, so the password is asked. */
  @Put('ai/server')
  setServer(@Body() body: unknown, @Req() req: Request) {
    requireStepUp(req, 'change the local model server');
    return this.ai.setServer(body);
  }

  @Post('programs/:programId/ai/jobs')
  enqueue(@Param('programId') programId: string, @Body() body: Record<string, unknown>) {
    return this.ai.enqueue(programId, body ?? {});
  }

  /** Test one model against the lab's known bugs. */
  @Post('programs/:programId/ai/lab-test')
  labTest(@Param('programId') programId: string, @Body() body: Record<string, unknown>) {
    return this.ai.labTest(programId, body ?? {});
  }

  @Get('programs/:programId/ai/jobs')
  list(@Param('programId') programId: string) {
    return this.ai.list(programId);
  }

  @Get('ai/jobs/:jobId')
  job(@Param('jobId') jobId: string) {
    return this.ai.jobResult(jobId);
  }

  @Post('ai/jobs/:jobId/cancel')
  cancel(@Param('jobId') jobId: string) {
    return this.ai.cancel(jobId);
  }

  @Post('ai/jobs/:jobId/retry')
  async retry(@Param('jobId') jobId: string, @Req() req: Request) {
    if ((await this.ai.jobModel(jobId)) === CLAUDE_CODE_MODEL) requireStepUp(req, 'send to Claude again');
    return this.ai.retry(jobId);
  }

  @Get('programs/:programId/hypotheses')
  hypothesesList(@Param('programId') programId: string, @Query('status') status?: string) {
    return this.hypotheses.list(programId, status);
  }

  @Post('programs/:programId/hypotheses')
  hypothesisCreate(@Param('programId') programId: string, @Body() body: Record<string, unknown>) {
    return this.hypotheses.create(programId, body ?? {});
  }

  @Post('hypotheses/:id/feedback')
  feedback(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.hypotheses.feedback(id, body ?? {});
  }

  /** Per local model: ideas kept and dropped, your verdicts, confirmed and ruled out. */
  @Get('ai/model-scores')
  modelScores(@Query('programId') programId?: string) {
    return this.hypotheses.modelScores(programId || undefined);
  }

  @Post('hypotheses/:id/decision')
  decide(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.hypotheses.decide(id, body ?? {});
  }

  @Get('programs/:programId/endpoints/:endpointId/handoff')
  handoffPreview(@Param('programId') programId: string, @Param('endpointId') endpointId: string) {
    return this.hypotheses.handoff(programId, endpointId);
  }

  @Post('programs/:programId/endpoints/:endpointId/handoff')
  handoffCopy(@Param('programId') programId: string, @Param('endpointId') endpointId: string, @Body() body: { confirm?: unknown }, @Req() req: Request) {
    requireStepUp(req, 'copy text for Claude');
    return this.hypotheses.recordHandoff(programId, endpointId, body ?? {});
  }

  /** Exactly what "Send to Claude" would send; nothing is sent. */
  @Get('programs/:programId/endpoints/:endpointId/claude')
  claudePreview(@Param('programId') programId: string, @Param('endpointId') endpointId: string) {
    return this.ai.claudePreview(programId, endpointId);
  }

  @Post('programs/:programId/endpoints/:endpointId/claude')
  claudeSend(@Param('programId') programId: string, @Param('endpointId') endpointId: string, @Body() body: { confirm?: unknown }, @Req() req: Request) {
    requireStepUp(req, 'send to Claude');
    return this.ai.enqueueClaude(programId, endpointId, body ?? {});
  }
}

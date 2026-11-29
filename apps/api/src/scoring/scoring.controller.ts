import { Body, Controller, Get, NotFoundException, Param, Put } from '@nestjs/common';
import { AnswerKey, scorecard, type ScoredHypothesis } from '@scopelace/core';
import type { Prisma } from '../generated/prisma/client';
import { AuditService } from '../audit/audit.service';
import { rethrowAsBadRequest } from '../common/zod-error';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';

@Controller('programs/:programId')
export class ScoringController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly programs: ProgramsService,
    private readonly audit: AuditService,
  ) {}

  @Put('answer-key')
  async setKey(@Param('programId') programId: string, @Body() body: unknown) {
    await this.programs.get(programId);
    let key;
    try {
      key = AnswerKey.parse(body);
    } catch (err) {
      rethrowAsBadRequest(err, 'Answer key');
    }
    await this.prisma.program.update({ where: { id: programId }, data: { answerKey: key as unknown as Prisma.InputJsonValue } });
    await this.audit.record({ action: 'answer-key.set', targetType: 'program', targetId: programId, detail: { lab: key.lab, bugs: key.bugs.length, endpoints: key.endpoints.length } });
    return { lab: key.lab, bugs: key.bugs.length, endpoints: key.endpoints.length };
  }

  @Get('scorecard')
  async score(@Param('programId') programId: string) {
    const program = await this.programs.get(programId);
    if (!program.answerKey) throw new NotFoundException('No answer key for this program yet');
    const key = AnswerKey.parse(program.answerKey);
    const [endpoints, hypotheses] = await Promise.all([
      this.prisma.endpoint.findMany({ where: { programId }, select: { method: true, pathTemplate: true } }),
      this.prisma.hypothesis.findMany({
        where: { programId },
        select: { id: true, title: true, rationale: true, status: true, source: true, model: true, endpoint: { select: { method: true, pathTemplate: true } } },
      }),
    ]);
    return scorecard(key, endpoints, hypotheses as ScoredHypothesis[]);
  }
}

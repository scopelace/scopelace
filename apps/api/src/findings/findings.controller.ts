import { BadRequestException, Body, Controller, Delete, Get, Inject, Param, Patch, Post, Put, Query, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { APP_CONFIG, type AppConfig } from '../config';
import { teamName } from '../team/whoami';
import { FindingsService } from './findings.service';

@Controller('programs/:programId')
export class FindingsController {
  constructor(
    private readonly findings: FindingsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** {ids, assignee}: assign the findings a filter shows to one team member (null: anyone). */
  @Put('hypotheses/assign')
  assign(@Param('programId') programId: string, @Body() body: Record<string, unknown>) {
    return this.findings.assignMany(programId, body ?? {});
  }

  @Patch('hypotheses/:id/details')
  details(@Param('programId') programId: string, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.findings.setDetails(programId, id, body ?? {});
  }

  @Patch('hypotheses/:id/stage')
  stage(@Param('programId') programId: string, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.findings.setStage(programId, id, body ?? {});
  }

  @Get('finding-classes')
  classes(@Param('programId') programId: string) {
    return this.findings.classes(programId);
  }

  @Get('hypotheses/:id/variants')
  variants(@Param('programId') programId: string, @Param('id') id: string) {
    return this.findings.variants(programId, id);
  }

  /** Baseline and proof side by side, with what differs; null until both are linked. */
  @Get('hypotheses/:id/proof')
  async proof(@Param('programId') programId: string, @Param('id') id: string) {
    return { proof: await this.findings.proof(programId, id) };
  }

  /** The same comparison as an image: generated from redacted data, every captured string escaped, served sandboxed. */
  @Get('hypotheses/:id/proof.svg')
  async proofSvg(@Param('programId') programId: string, @Param('id') id: string, @Res() res: Response) {
    const svg = await this.findings.proofSvg(programId, id);
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(svg);
  }

  @Get('hypotheses/:id/attachments')
  list(@Param('programId') programId: string, @Param('id') id: string) {
    return this.findings.attachments(programId, id);
  }

  @Post('hypotheses/:id/attachments')
  @UseInterceptors(FileInterceptor('file'))
  attach(@Param('programId') programId: string, @Param('id') id: string, @UploadedFile() file: Express.Multer.File | undefined) {
    if (!file) throw new BadRequestException('Send the file as multipart field "file"');
    return this.findings.attach(programId, id, file);
  }

  @Get('endpoints/:endpointId/user-pairs')
  userPairs(@Param('programId') programId: string, @Param('endpointId') endpointId: string) {
    return this.findings.userPairs(programId, endpointId);
  }

  @Get('journal')
  journal(@Param('programId') programId: string, @Query('endpointId') endpointId?: string) {
    return this.findings.journal(programId, endpointId);
  }

  @Post('journal')
  addNote(@Param('programId') programId: string, @Body() body: Record<string, unknown>) {
    return this.findings.addNote(programId, body ?? {});
  }

  /** Fixed, still open, changed or not retested yet: each confirmed finding against its captured proof. */
  @Patch('hypotheses/:id/defect')
  defect(@Param('programId') programId: string, @Param('id') id: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.findings.setDefect(programId, id, body ?? {}, this.me(req, programId));
  }

  @Get('retest-queue')
  retestQueue(@Param('programId') programId: string) {
    return this.findings.retestQueue(programId);
  }

  @Get('retest')
  retest(@Param('programId') programId: string) {
    return this.findings.retest(programId);
  }

  @Get('comments')
  allComments(@Param('programId') programId: string) {
    return this.findings.allComments(programId);
  }

  @Get('hypotheses/:id/comments')
  comments(@Param('programId') programId: string, @Param('id') id: string) {
    return this.findings.comments(programId, id);
  }

  @Post('hypotheses/:id/comments')
  addComment(@Param('programId') programId: string, @Param('id') id: string, @Body() body: { text?: unknown }, @Req() req: Request) {
    return this.findings.addComment(programId, id, body?.text, this.me(req, programId));
  }

  @Delete('comments/:id')
  removeComment(@Param('programId') programId: string, @Param('id') id: string, @Req() req: Request) {
    return this.findings.removeComment(programId, id, this.me(req, programId));
  }

  private me(req: Request, programId: string) {
    return teamName(this.config.dataDir, programId, (req as Request & { tlUser?: { username: string } }).tlUser?.username);
  }

  @Get('stories')
  stories(@Param('programId') programId: string) {
    return this.findings.stories(programId);
  }

  @Post('stories')
  createStory(@Param('programId') programId: string, @Body() body: Record<string, unknown>) {
    return this.findings.saveStory(programId, null, body ?? {});
  }

  @Put('stories/:id')
  updateStory(@Param('programId') programId: string, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.findings.saveStory(programId, id, body ?? {});
  }

  @Delete('stories/:id')
  removeStory(@Param('programId') programId: string, @Param('id') id: string) {
    return this.findings.removeStory(programId, id);
  }

  @Delete('journal/:id')
  removeNote(@Param('programId') programId: string, @Param('id') id: string) {
    return this.findings.removeNote(programId, id);
  }

  @Get('timeline')
  timeline(@Param('programId') programId: string, @Query('identity') identity = 'anonymous') {
    return this.findings.timeline(programId, String(identity).slice(0, 80));
  }

  @Get('repeats')
  allRepeats(@Param('programId') programId: string, @Query('source') source?: string) {
    return this.findings.allRepeats(programId, source ? String(source).slice(0, 40) : undefined);
  }

  @Get('endpoints/:endpointId/repeats')
  repeats(@Param('programId') programId: string, @Param('endpointId') endpointId: string) {
    return this.findings.repeats(programId, endpointId);
  }

  @Post('endpoints/:endpointId/user-pairs/finding')
  findingFromPair(@Param('programId') programId: string, @Param('endpointId') endpointId: string, @Body() body: Record<string, unknown>) {
    return this.findings.findingFromPair(programId, endpointId, body ?? {});
  }

  @Get('hypotheses/:id/evidence')
  evidence(@Param('programId') programId: string, @Param('id') id: string) {
    return this.findings.evidence(programId, id);
  }

  @Post('hypotheses/:id/evidence')
  addEvidence(@Param('programId') programId: string, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.findings.addEvidence(programId, id, body ?? {});
  }

  @Delete('evidence/:id')
  removeEvidence(@Param('programId') programId: string, @Param('id') id: string) {
    return this.findings.removeEvidence(programId, id);
  }

  /** Served with its sniffed type, never executed: no sniffing, a sandbox CSP, and PDFs/text as downloads. */
  @Get('attachments/:id')
  async get(@Param('programId') programId: string, @Param('id') id: string, @Res() res: Response) {
    const { row, data } = await this.findings.read(programId, id);
    res.setHeader('Content-Type', row.mime === 'text/plain' ? 'text/plain; charset=utf-8' : row.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, no-store');
    const inline = row.mime.startsWith('image/');
    res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${row.name.replace(/"/g, '')}"`);
    res.send(data);
  }

  @Delete('attachments/:id')
  remove(@Param('programId') programId: string, @Param('id') id: string) {
    return this.findings.detach(programId, id);
  }
}

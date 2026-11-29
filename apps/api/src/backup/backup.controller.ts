import { BadRequestException, Body, Controller, Delete, Get, Param, Post, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { requireStepUp } from '../auth/step-up';
import { RulesService } from '../rules/rules.service';
import { BackupService } from './backup.service';

@Controller('programs')
export class BackupController {
  constructor(
    private readonly backups: BackupService,
    private readonly rules: RulesService,
  ) {}

  @Post(':id/backup')
  async backup(@Param('id') id: string, @Body() body: { passphrase?: unknown; author?: unknown }, @Req() req: Request, @Res() res: Response) {
    requireStepUp(req, 'export an encrypted backup');
    const { file, name } = await this.backups.backup(id, body?.passphrase, body?.author);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(file);
  }

  @Post('restore')
  @UseInterceptors(FileInterceptor('file'))
  restore(@UploadedFile() file: Express.Multer.File | undefined, @Body() body: { passphrase?: unknown; newId?: unknown }, @Req() req: Request) {
    requireStepUp(req, 'restore a backup');
    if (!file) throw new BadRequestException('Send the backup as multipart field "file"');
    return this.backups.restore(file.buffer, body?.passphrase, body?.newId);
  }

  /** Merge a teammate's exported file into this program (nothing already here is duplicated). */
  @Post(':id/merge')
  @UseInterceptors(FileInterceptor('file'))
  async merge(@Param('id') id: string, @UploadedFile() file: Express.Multer.File | undefined, @Body() body: { passphrase?: unknown; anyProgram?: unknown }, @Req() req: Request) {
    requireStepUp(req, 'merge a teammate\'s file');
    if (!file) throw new BadRequestException('Send the file as multipart field "file"');
    const r = await this.backups.merge(id, file.buffer, body?.passphrase, body?.anyProgram);
    // Rules that came with the file check the traffic already here.
    for (const ruleId of r.newRules) await this.rules.run(id, ruleId).catch(() => undefined);
    return r;
  }

  /** What a backup or shared file would carry, read before anything leaves (no file is made). */
  @Get(':id/backup/preview')
  preview(@Param('id') id: string) {
    return this.backups.preview(id);
  }

  @Get(':id/contributors')
  contributors(@Param('id') id: string) {
    return this.backups.contributors(id);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @Body() body: { confirm?: unknown }, @Req() req: Request) {
    requireStepUp(req, 'delete a program');
    return this.backups.remove(id, body?.confirm);
  }
}

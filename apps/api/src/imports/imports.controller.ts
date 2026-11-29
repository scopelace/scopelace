import {
  BadRequestException,
  Controller,
  Get,
  Param,
  ParseBoolPipe,
  DefaultValuePipe,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ProgramsService } from '../programs/programs.service';
import { ImportsService } from './imports.service';

@Controller('programs/:programId/imports')
export class ImportsController {
  constructor(
    private readonly imports: ImportsService,
    private readonly programs: ProgramsService,
  ) {}

  /** Multipart upload, field "file". ?dryRun=true previews without storing anything. */
  @Post()
  @UseInterceptors(FileInterceptor('file'))
  upload(
    @Param('programId') programId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Query('dryRun', new DefaultValuePipe(false), ParseBoolPipe) dryRun: boolean,
  ) {
    if (!file) throw new BadRequestException('Send the traffic file as multipart field "file"');
    return this.imports.importFile(programId, file, dryRun);
  }

  @Get()
  async history(@Param('programId') programId: string) {
    await this.programs.get(programId);
    return this.imports.history(programId);
  }
}

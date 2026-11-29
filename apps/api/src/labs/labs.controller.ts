import { Controller, Get, Param, Post } from '@nestjs/common';
import { LabsService } from './labs.service';

@Controller('labs')
export class LabsController {
  constructor(private readonly labs: LabsService) {}

  @Get()
  list() {
    return this.labs.list();
  }

  @Post(':id/load')
  load(@Param('id') id: string) {
    return this.labs.load(id);
  }
}

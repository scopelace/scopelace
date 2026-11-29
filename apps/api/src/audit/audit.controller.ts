import { Controller, DefaultValuePipe, Get, ParseIntPipe, Query } from '@nestjs/common';
import { AuditService } from './audit.service';

@Controller('audit')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  list(@Query('take', new DefaultValuePipe(100), ParseIntPipe) take: number) {
    return this.audit.list(Math.min(Math.max(take, 1), 500));
  }
}

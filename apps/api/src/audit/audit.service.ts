import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface AuditInput {
  action: string;
  targetType?: string;
  targetId?: string;
  detail?: Prisma.InputJsonValue;
}

type Db = Pick<PrismaService, 'auditEvent'>;

/** Append-only audit trail. v0.1 has one local user. */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(input: AuditInput, db: Db = this.prisma): Promise<void> {
    await db.auditEvent.create({ data: { actor: 'local-user', ...input } });
  }

  list(take: number) {
    return this.prisma.auditEvent.findMany({ orderBy: [{ at: 'desc' }, { id: 'desc' }], take });
  }
}

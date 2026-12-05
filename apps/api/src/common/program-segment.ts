import { basename } from 'node:path';
import { BadRequestException } from '@nestjs/common';

/** A program id as one part of a file path. Ids are lowercase slugs; anything else is refused before it reaches the disk. */
export function programSegment(programId: string): string {
  if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(programId)) throw new BadRequestException('Program id must be lowercase letters, digits and dashes');
  return basename(programId);
}

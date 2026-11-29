import { BadRequestException } from '@nestjs/common';
import { ZodError } from '@scopelace/core';

/** Turn a schema failure into a 400 that lists each problem and where it is. */
export function rethrowAsBadRequest(err: unknown, what: string): never {
  if (err instanceof ZodError) {
    throw new BadRequestException({
      statusCode: 400,
      error: 'Bad Request',
      message: `${what} is not valid`,
      issues: err.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  throw err;
}

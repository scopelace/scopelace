import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import type { SessionUser } from './auth.service';

export const STEP_UP_REQUIRED = 'STEP_UP_REQUIRED';

/**
 * Call at the top of a sensitive action. Refuses with 403 and code
 * STEP_UP_REQUIRED unless this session confirmed the password in the last
 * five minutes; the dashboard then asks for it and retries.
 */
export function requireStepUp(req: Request, action: string): SessionUser {
  const user = (req as Request & { tlUser?: SessionUser }).tlUser;
  if (!user?.stepUpUntil || user.stepUpUntil.getTime() <= Date.now()) {
    throw new ForbiddenException({ statusCode: 403, code: STEP_UP_REQUIRED, action, message: `Confirm your password to ${action}` });
  }
  return user;
}

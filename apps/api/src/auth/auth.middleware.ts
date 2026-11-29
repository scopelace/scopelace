import type { NextFunction, Request, Response } from 'express';
import { type AuthService, SESSION_COOKIE } from './auth.service';

/** API routes that work without signing in: enough to show the sign-in screen and sign in. */
// The ingest routes and /api/automation/* are authorised by their own keys (extension or command line), checked in IngestService.
const PUBLIC = new Set(['GET /api/health', 'GET /api/auth/status', 'POST /api/auth/setup', 'POST /api/auth/login', 'POST /api/auth/logout', 'POST /api/ingest/har', 'GET /api/ingest/scope', 'GET /api/ingest/outbox', 'GET /api/automation/whoami', 'POST /api/automation/import', 'GET /api/automation/search', 'GET /api/automation/retest', 'GET /api/automation/report', 'GET /api/automation/endpoints', 'GET /api/automation/findings', 'POST /api/automation/results', 'GET /api/automation/gate']);
/** Key-authorised routes with an id in the path: one stored request, read-only. */
const PUBLIC_PATTERNS = [/^GET \/api\/automation\/exchanges\/[\w-]{1,64}$/];

export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return undefined; // a malformed cookie is no session, not a server error
      }
    }
  }
  return undefined;
}

/**
 * Every /api route needs a signed-in session except the few above. The
 * dashboard's HTML and assets stay public so the sign-in screen can load;
 * they hold no data.
 */
export function requireSession(auth: AuthService) {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (!req.path.startsWith('/api/') && req.path !== '/api') return next();
    try {
      const user = await auth.resolve(readCookie(req, SESSION_COOKIE));
      if (user) (req as Request & { tlUser?: unknown }).tlUser = user;
      const route = `${req.method} ${req.path.replace(/\/$/, '')}`;
      if (user || PUBLIC.has(route) || PUBLIC_PATTERNS.some((p) => p.test(route))) return next();
      res.status(401).json({ statusCode: 401, message: 'Sign in first' });
    } catch (err) {
      next(err);
    }
  };
}

import type { NextFunction, Request, Response } from 'express';
import type { AppConfig } from '../config';

/** Browsers cannot send this header cross-site without a CORS preflight we refuse. */
export const CLIENT_HEADER = 'x-scopelace-client';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
/** The browser extension's pages. They may reach the ingest endpoint (with its key) and the health check, nothing else. */
const EXTENSION_ORIGIN = /^(chrome-extension|moz-extension):\/\/[a-z0-9-]{8,64}$/i;
export const INGEST_PATH = '/api/ingest/har';
const EXTENSION_PATHS = new Set([INGEST_PATH, '/api/health']);

/**
 * The API runs on loopback for one local user. This guard stops other
 * websites open in the same browser from using it:
 * - Host must be a loopback name with our port (blocks DNS rebinding);
 * - Origin, when present, must be an allowed dashboard origin;
 * - writes must carry X-ScopeLace-Client and must not be cross-site.
 */
export function localOnly(config: AppConfig) {
  const hosts = new Set(['127.0.0.1', 'localhost', '[::1]'].map((h) => `${h}:${config.port}`));
  const origins = new Set([...config.allowedOrigins, ...[...hosts].map((h) => `http://${h}`)]);

  return (req: Request, res: Response, next: NextFunction): void => {
    const refuse = (why: string) => {
      res.status(403).json({ statusCode: 403, error: 'Forbidden', message: why });
    };
    const host = req.headers.host ?? '';
    if (!hosts.has(host)) return refuse('Requests must address this machine by a loopback name');
    const origin = req.headers.origin;
    const extension = origin !== undefined && EXTENSION_ORIGIN.test(origin);
    if (extension && !EXTENSION_PATHS.has(req.path)) return refuse('Browser extensions may only send captures to the ingest endpoint');
    if (origin !== undefined && !origins.has(origin) && !extension) return refuse('Origin not allowed');
    if (!SAFE_METHODS.has(req.method)) {
      if (req.headers['sec-fetch-site'] === 'cross-site') return refuse('Cross-site writes are refused');
      if (req.headers[CLIENT_HEADER] !== '1') return refuse(`Writes need the ${CLIENT_HEADER} header`);
    }
    next();
  };
}

/**
 * Every query parameter has one value here. A repeated one arrives as a list,
 * which code expecting text must never see, so the request is refused.
 */
export function singleQueryValues(req: Request, res: Response, next: NextFunction): void {
  if (Object.values(req.query).every((v) => typeof v === 'string')) return next();
  res.status(400).json({ statusCode: 400, error: 'Bad Request', message: 'Give each query parameter once' });
}

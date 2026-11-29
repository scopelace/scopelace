import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';

/**
 * Serves the built dashboard from the same loopback origin as the API.
 * The page shows untrusted captured traffic, so the CSP forbids any script
 * or connection that is not this origin.
 */
export const DASHBOARD_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join('; ');

export function mountDashboard(app: Express, dir = resolve(__dirname, '..', '..', '..', 'dashboard', 'dist')): boolean {
  const index = join(dir, 'index.html');
  if (!existsSync(index)) return false;
  const headers = (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Content-Security-Policy', DASHBOARD_CSP);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    next();
  };
  app.use(headers, express.static(dir, { index: false, fallthrough: true }));
  // A missing asset is a 404, never the page: answering a script request with
  // HTML hides the real problem behind a blank screen.
  app.get(/^\/assets\//, headers, (_req, res) => {
    res.status(404).type('text').send('Not found');
  });
  // Read per request so a dashboard rebuild never leaves the server pointing
  // at asset names that no longer exist.
  app.get(/^\/(?!api(\/|$)).*/, headers, (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.type('html').send(readFileSync(index));
  });
  return true;
}

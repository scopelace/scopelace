import { homedir } from 'node:os';
import { ConsoleLogger } from '@nestjs/common';

/*
 * The last server errors and warnings, kept in memory only, for "Copy system
 * details" when someone reports a problem. Every line is cleaned before it is
 * kept: addresses, URLs, e-mail addresses, tokens and the home folder are
 * replaced, so what gets pasted into a public bug report says what went wrong
 * without saying where or as whom.
 */

const MAX = 15;
const kept: { at: string; level: 'error' | 'warn'; context: string; text: string }[] = [];

const home = homedir();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Removes what could identify a target, a person or a secret. Exported for tests. */
export function scrub(text: string): string {
  let t = text;
  if (home && home.length > 1) t = t.replace(new RegExp(esc(home), 'g'), '~');
  return t
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s'"<>)]+/gi, '<url>')
    .replace(/\b[\w.+-]+@[\w-]+(\.[\w-]+)+\b/g, '<email>')
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, '<token>')
    .replace(/\b(bearer|basic|token|key|secret|password|passphrase|cookie|session)(\s*[:=]\s*|\s+)("[^"]*"|'[^']*'|\S+)/gi, '$1$2<hidden>')
    .replace(/\b[A-Za-z0-9_\-+/]{32,}={0,2}/g, '<token>')
    .replace(/\b(?!127\.0\.0\.1\b)(\d{1,3}\.){3}\d{1,3}\b/g, '<ip>')
    .replace(/\b(?:[a-z0-9-]+\.)+(?:com|net|org|io|dev|app|shop|test|local|internal|corp|co|uk|de|fr|al|xyz|cloud|ai)\b/gi, '<host>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

function keep(level: 'error' | 'warn', context: string | undefined, parts: unknown[]) {
  const text = parts
    .filter((p) => p !== undefined && p !== null)
    .map((p) => (p instanceof Error ? `${p.name}: ${p.message}` : typeof p === 'string' ? p : JSON.stringify(p)))
    .join(' ');
  if (!text) return;
  kept.push({ at: new Date().toISOString(), level, context: context ?? '', text: scrub(text) });
  if (kept.length > MAX) kept.shift();
}

export function recentErrors() {
  return [...kept];
}

/** Start-up chatter (one line per module and per route, about 300) hides the line that matters; shown with SCOPELACE_DEBUG=1. */
const STARTUP_CONTEXTS = new Set(['InstanceLoader', 'RoutesResolver', 'RouterExplorer', 'NestFactory', 'NestApplication']);

/** Nest's console logger, which also keeps the last errors and warnings (cleaned) for a bug report. */
export class RecordingLogger extends ConsoleLogger {
  override log(message: unknown, ...rest: unknown[]) {
    const context = typeof rest[rest.length - 1] === 'string' ? (rest[rest.length - 1] as string) : undefined;
    if (context && STARTUP_CONTEXTS.has(context) && !process.env['SCOPELACE_DEBUG']) return;
    super.log(message, ...rest);
  }

  override error(message: unknown, ...rest: unknown[]) {
    // Nest passes (message, stack?, context?): keep the message and the context, not the stack.
    const context = typeof rest[rest.length - 1] === 'string' ? (rest[rest.length - 1] as string) : undefined;
    keep('error', context, [message]);
    super.error(message, ...rest);
  }

  override warn(message: unknown, ...rest: unknown[]) {
    const context = typeof rest[rest.length - 1] === 'string' ? (rest[rest.length - 1] as string) : undefined;
    keep('warn', context, [message]);
    super.warn(message, ...rest);
  }
}

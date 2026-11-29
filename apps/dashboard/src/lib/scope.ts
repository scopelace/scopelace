import type { Scope } from './api';

/** "*.shop.test" covers subdomains at any depth, not the bare domain (as the server's matcher). */
export const hostMatches = (pattern: string, host: string) => (pattern.startsWith('*.') ? host.endsWith(pattern.slice(1)) : pattern === host);

/**
 * Whether a host belongs on the program's maps: an include rule names it and
 * no exclusion removes the whole host. Requests are still checked one by one
 * on the server; this only decides what the graphs show.
 */
export function hostInScope(scope: Scope | undefined, rawHost: string): boolean {
  if (!scope) return true;
  const host = rawHost.toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  const whollyExcluded = scope.rules.some((r) => r.kind === 'exclude' && !r.paths && !r.ports && !r.schemes && hostMatches(r.host, host));
  return !whollyExcluded && scope.rules.some((r) => r.kind === 'include' && hostMatches(r.host, host));
}

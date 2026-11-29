import type { Program, ScopeRule } from './schema.ts';

/**
 * Decides whether one URL is in scope for a program.
 *
 * Order: kill switch, authorization expiry, URL sanity, exclusions, then
 * inclusions. Anything not positively included is out of scope.
 *
 * The matcher is conservative in both directions:
 * - an EXCLUDE rule applies if ANY reading of the path matches it
 *   (raw, percent-decoded, case-folded, slashes merged, ";params" removed),
 *   and with no ports listed it covers
 *   every port;
 * - an INCLUDE rule applies only if EVERY reading of the path matches it,
 *   and with no ports listed it covers only the scheme's default port.
 * So an encoding trick can push a request out of scope, never into it.
 */

export type OutOfScopeReason =
  | 'kill-switch'
  | 'authorization-expired'
  | 'invalid-url'
  | 'unsupported-scheme'
  | 'excluded'
  | 'no-include-match';

export type ScopeDecision =
  | { inScope: true; ruleIndex: number; rule: ScopeRule }
  | { inScope: false; reason: OutOfScopeReason; ruleIndex?: number; rule?: ScopeRule };

const DEFAULT_PORT: Record<string, number> = { http: 80, https: 443 };

export interface Target {
  scheme: 'http' | 'https';
  host: string;
  port: number;
  /** Every reading of the path the matcher must consider. */
  paths: string[];
}

function safeDecode(path: string): string | null {
  try {
    return decodeURIComponent(path);
  } catch {
    return null;
  }
}

/** Parse a URL into what scope rules look at, or a reason it cannot be. */
export function toTarget(input: string | URL): Target | OutOfScopeReason {
  let url: URL;
  try {
    url = typeof input === 'string' ? new URL(input) : input;
  } catch {
    return 'invalid-url';
  }
  // A WebSocket upgrade belongs to its page's origin: ws is http, wss is https.
  const proto = url.protocol.slice(0, -1);
  const scheme = proto === 'wss' ? 'https' : proto === 'ws' ? 'http' : proto;
  if (scheme !== 'http' && scheme !== 'https') return 'unsupported-scheme';

  // WHATWG URL already lower-cases, punycodes and resolves dot segments
  // (including %2e%2e). A trailing dot names the same host.
  const host = url.hostname.replace(/\.$/, '');
  if (host.length === 0) return 'invalid-url';
  const port = url.port === '' ? DEFAULT_PORT[scheme]! : Number(url.port);

  const raw = url.pathname || '/';
  const decoded = safeDecode(raw);
  // A path that cannot be decoded cannot be judged safely.
  if (decoded === null) return 'invalid-url';
  // Servers often read a path more loosely than a URL parser does: many merge
  // repeated slashes (/api//payments is /api/payments), and Java servers drop
  // ";params" from each segment (/api/payments;x/cb is /api/payments/cb). Those
  // readings are considered too, so they can push a request out of scope but
  // never into it.
  const paths = [...new Set([raw, decoded].flatMap(looseReadings))];
  return { scheme, host, port, paths };
}

function looseReadings(path: string): string[] {
  const merged = path.replace(/\/{2,}/g, '/');
  const noParams = path.replace(/;[^/]*/g, '');
  return [path, merged, noParams, noParams.replace(/\/{2,}/g, '/')];
}

export function hostMatches(pattern: string, host: string): boolean {
  if (pattern.startsWith('*.')) {
    // "*.shoplab.test" covers subdomains at any depth, not the bare domain.
    return host.endsWith(pattern.slice(1));
  }
  return host === pattern;
}

/** Prefix match on a path-segment boundary: "/api" matches "/api/x", not "/apix". */
export function pathMatches(prefix: string, path: string): boolean {
  if (path === prefix) return true;
  if (prefix.endsWith('/')) return path.startsWith(prefix);
  return path.startsWith(`${prefix}/`);
}

function ruleCovers(rule: ScopeRule, t: Target): boolean {
  if (!hostMatches(rule.host, t.host)) return false;
  if (rule.schemes && !rule.schemes.includes(t.scheme)) return false;

  if (rule.kind === 'exclude') {
    if (rule.ports && !rule.ports.includes(t.port)) return false;
    if (!rule.paths) return true;
    const readings = t.paths.flatMap((p) => [p, p.toLowerCase()]);
    return rule.paths.some((prefix) =>
      readings.some((p) => pathMatches(prefix, p) || pathMatches(prefix.toLowerCase(), p)),
    );
  }

  const ports = rule.ports ?? [DEFAULT_PORT[t.scheme]!];
  if (!ports.includes(t.port)) return false;
  if (!rule.paths) return true;
  return t.paths.every((p) => rule.paths!.some((prefix) => pathMatches(prefix, p)));
}

function isExpired(program: Program, now: Date): boolean {
  const expiresAt = program.authorization.expiresAt;
  if (!expiresAt) return false;
  // expiresAt is the last valid day (UTC).
  return now.toISOString().slice(0, 10) > expiresAt;
}

export function checkScope(
  program: Program,
  url: string | URL,
  options: { now?: Date } = {},
): ScopeDecision {
  if (program.killSwitch) return { inScope: false, reason: 'kill-switch' };
  if (isExpired(program, options.now ?? new Date())) {
    return { inScope: false, reason: 'authorization-expired' };
  }

  const target = toTarget(url);
  if (typeof target === 'string') return { inScope: false, reason: target };

  const excluded = program.rules.findIndex((r) => r.kind === 'exclude' && ruleCovers(r, target));
  if (excluded !== -1) {
    return { inScope: false, reason: 'excluded', ruleIndex: excluded, rule: program.rules[excluded]! };
  }

  const included = program.rules.findIndex((r) => r.kind === 'include' && ruleCovers(r, target));
  if (included !== -1) {
    return { inScope: true, ruleIndex: included, rule: program.rules[included]! };
  }
  return { inScope: false, reason: 'no-include-match' };
}

/**
 * Host-level check for leads that name a host but no URL (subdomains, open
 * services, TLS results): in scope when an include rule names the host and no
 * exclude rule removes the whole host. Paths are not judged here; traffic to
 * the host is still checked request by request. A port (given, or written as
 * host:port) must also be allowed: listed in the include rule's ports, or the
 * default port of its schemes when it lists none (80 and 443), and not listed
 * by an exclude rule for the host. So an open port 4500 on a host whose scope
 * is 127.0.0.1:4100 is out of scope.
 */
export function hostInScope(program: Program, rawHost: string, options: { now?: Date; port?: number } = {}): boolean {
  if (program.killSwitch || isExpired(program, options.now ?? new Date())) return false;
  let host = rawHost.toLowerCase().trim();
  let port = options.port;
  const withPort = /^(\[[^\]]+\]|[^:[\]]+):(\d{1,5})$/.exec(host);
  if (withPort) {
    host = withPort[1]!;
    port ??= Number(withPort[2]);
  }
  host = host.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return false;
  const allowedPorts = (r: ScopeRule) => r.ports ?? (r.schemes ?? ['http', 'https']).map((s) => DEFAULT_PORT[s]!);
  const excluded = program.rules.some(
    (r) => r.kind === 'exclude' && !r.paths && !r.schemes && hostMatches(r.host, host) && (!r.ports || (port !== undefined && r.ports.includes(port))),
  );
  if (excluded) return false;
  return program.rules.some((r) => r.kind === 'include' && hostMatches(r.host, host) && (port === undefined || allowedPorts(r).includes(port)));
}

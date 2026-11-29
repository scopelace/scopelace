import { z } from 'zod';
import { CaptureFilters } from './capture.ts';
import { TestingRules } from './testing.ts';

/**
 * Scope schema for an authorized program.
 *
 * Step 1 defines and validates the *shape* of a scope file. Matching traffic
 * against these rules (exclusions first, then inclusions) is Step 2.
 */

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

function isHostname(value: string): boolean {
  if (value.length > 253) return false;
  const labels = value.split('.');
  // A top-level label is never all digits; this keeps "256.1.1.1" from
  // passing as a hostname when it fails as an IPv4 address.
  if (/^\d+$/.test(labels.at(-1) ?? '')) return false;
  return labels.length >= 2 && labels.every((label) => LABEL.test(label));
}

function isIpv4(value: string): boolean {
  const parts = value.split('.');
  return (
    parts.length === 4 &&
    parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255 && String(Number(p)) === p)
  );
}

/**
 * A host pattern is either an exact host ("api.shoplab.test", "127.0.0.1",
 * "localhost") or a leading wildcard ("*.shoplab.test"). A wildcard must keep
 * at least two labels after "*." so that "*.com" can never be in scope.
 */
export const HostPattern = z
  .string()
  .trim()
  .min(1)
  .refine((v) => v === v.toLowerCase(), { message: 'Host must be lowercase' })
  .refine((v) => !/[/:?#@\s]/.test(v), {
    message: 'Host must not include a scheme, port, path or credentials',
  })
  .refine(
    (v) => {
      if (v === 'localhost' || isIpv4(v)) return true;
      if (v.startsWith('*.')) return isHostname(v.slice(2));
      return !v.includes('*') && isHostname(v);
    },
    {
      message:
        'Host must be an exact hostname, an IPv4 address, localhost, or "*." followed by at least two labels',
    },
  );

export const PathPrefix = z
  .string()
  .startsWith('/', { message: 'Path prefixes start with "/"' })
  .refine((v) => !/[?#\s]/.test(v), { message: 'Path prefixes contain no query, fragment or spaces' });

export const ScopeRule = z.strictObject({
  kind: z.enum(['include', 'exclude']),
  host: HostPattern,
  /** Path prefixes; omitted means the whole host. */
  paths: z.array(PathPrefix).min(1).optional(),
  /** Omitted means both http and https. */
  schemes: z.array(z.enum(['http', 'https'])).min(1).optional(),
  /** Omitted means the scheme's default port. */
  ports: z.array(z.number().int().min(1).max(65535)).min(1).optional(),
  note: z.string().max(500).optional(),
});

export const Authorization = z.strictObject({
  /** Where permission comes from: a program URL, a contract, or "own lab". */
  source: z.string().trim().min(3),
  /** Who confirmed the authorization. */
  confirmedBy: z.string().trim().min(1),
  confirmedAt: z.iso.date(),
  expiresAt: z.iso.date().optional(),
  /** Methods the authorization allows; active testing is never implied. */
  allowsActiveTesting: z.boolean().default(false),
});

export const ProgramFocus = z.enum(['security', 'qa', 'both']);

export const Program = z
  .strictObject({
    schemaVersion: z.literal(1),
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}$/, {
      message: 'Program id is a lowercase slug',
    }),
    name: z.string().trim().min(1).max(120),
    authorization: Authorization,
    rules: z.array(ScopeRule),
    /**
     * Discovery: the scope is not decided yet. Traffic is refused as usual
     * (nothing is stored) but host names and counts are kept, so you can pick
     * the hosts that are yours from what your proxy sees.
     */
    discovery: z.boolean().optional(),
    /**
     * Who works on this program: security research, QA, or both. It shapes
     * what the local model suggests, which rule packs come first and which
     * pages show (bounty tracking is for security research). Security when
     * absent, so older scope files read as before.
     */
    focus: ProgramFocus.optional(),
    /** When true, nothing in this program may be processed or sent. */
    killSwitch: z.boolean().default(false),
    /** The program's rules for researchers' requests: required headers, User-Agent, rate limit. */
    testing: TestingRules.optional(),
    /** In-scope noise to skip on import (static files, telemetry, preflights). */
    capture: CaptureFilters.optional(),
    /** Automatic analysis by the local models; both on when absent. */
    analysis: z
      .strictObject({
        /** Triage endpoints new in an import that no model has looked at yet. */
        newEndpoints: z.boolean().default(true),
        /** A deeper look at endpoints with new high or critical watch-rule matches. */
        highMatches: z.boolean().default(true),
        /**
         * Triage endpoints where something new happened in an import: a
         * secret-looking field, a new kind of error or a jump in server
         * errors, a change in how login answers, an object route only one
         * test user called.
         */
        events: z.boolean().default(true),
      })
      .optional(),
  })
  .refine((p) => p.discovery === true || p.rules.some((r) => r.kind === 'include'), {
    message: 'A program needs at least one include rule (or starts in Discovery)',
    path: ['rules'],
  })
  .refine(
    (p) => !p.authorization.expiresAt || p.authorization.expiresAt >= p.authorization.confirmedAt,
    { message: 'Authorization expires before it was confirmed', path: ['authorization', 'expiresAt'] },
  );

export type ScopeRule = z.infer<typeof ScopeRule>;
export type ProgramFocus = z.infer<typeof ProgramFocus>;
/** The focus a program works with: its own, or security research when it has none. */
export const focusOf = (p: { focus?: ProgramFocus | undefined } | null | undefined): ProgramFocus => p?.focus ?? 'security';
export type Program = z.infer<typeof Program>;

/** Parse untrusted input into a Program, or throw with every problem listed. */
export function parseProgram(input: unknown): Program {
  return Program.parse(input);
}

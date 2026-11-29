import { z } from 'zod';

/**
 * Testing rules a program sets for researchers: headers every request must
 * carry (for example `X-Bug-Bounty: <your handle>`, so the program can tell
 * research traffic apart), a User-Agent and a rate limit. ScopeLace checks
 * captured traffic against them and adds them to anything it builds or sends.
 */

/** Headers a program cannot require: they belong to the connection, the body or the credential. */
const RESERVED = new Set([
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'upgrade',
  'te',
  'trailer',
  'proxy-connection',
  'cookie',
  'authorization',
  'proxy-authorization',
  'user-agent',
]);

export const HeaderName = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/, { message: 'Header names use letters, digits and - only' })
  .refine((n) => !RESERVED.has(n.toLowerCase()), {
    message: 'Host, Cookie, Authorization, User-Agent and connection headers cannot be required here (User-Agent has its own field)',
  });

const HeaderValue = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine((v) => !/[\r\n\0]/.test(v), { message: 'Header values are one line' });

export const RequiredHeader = z.strictObject({ name: HeaderName, value: HeaderValue });

export const TestingRules = z
  .strictObject({
    /** Every request to the program's hosts must carry these, with these values. */
    requiredHeaders: z.array(RequiredHeader).max(10).default([]),
    /** A User-Agent the program asks for (some programs want your handle in it). */
    userAgent: HeaderValue.optional(),
    /** Most requests per second the program allows; omitted means the program sets none. */
    maxRequestsPerSecond: z.number().positive().max(100).optional(),
    /** Anything else from the program's rules worth keeping at hand. */
    notes: z.string().max(2000).optional(),
  })
  .refine((t) => new Set(t.requiredHeaders.map((h) => h.name.toLowerCase())).size === t.requiredHeaders.length, {
    message: 'Each required header is listed once',
    path: ['requiredHeaders'],
  });

export type TestingRules = z.infer<typeof TestingRules>;

type Header = { name: string; value: string };

export interface HeaderProblem {
  name: string;
  expected: string;
  /** What the request carried; undefined when the header was missing. */
  got?: string;
}

const isRedacted = (v: string) => v.includes('[REDACTED:');

/**
 * Required headers (and the User-Agent) a request is missing or carries with
 * another value. Names compare without case. A value the redactor masked
 * cannot be compared, so it counts as present.
 */
export function checkTestingHeaders(rules: TestingRules | undefined, headers: Header[]): HeaderProblem[] {
  if (!rules) return [];
  const want: Header[] = [...rules.requiredHeaders, ...(rules.userAgent ? [{ name: 'User-Agent', value: rules.userAgent }] : [])];
  const problems: HeaderProblem[] = [];
  for (const w of want) {
    const got = headers.filter((h) => h.name.toLowerCase() === w.name.toLowerCase()).map((h) => h.value.trim());
    if (got.length === 0) problems.push({ name: w.name, expected: w.value });
    else if (!got.some((g) => g === w.value || isRedacted(g))) problems.push({ name: w.name, expected: w.value, got: got[0]! });
  }
  return problems;
}

/**
 * The headers with the program's required ones set: an existing header of the
 * same name (any case) is replaced, so nothing is sent twice.
 */
export function applyTestingHeaders<T extends Header>(rules: TestingRules | undefined, headers: T[]): Header[] {
  if (!rules) return headers.map((h) => ({ name: h.name, value: h.value }));
  const want: Header[] = [...rules.requiredHeaders, ...(rules.userAgent ? [{ name: 'User-Agent', value: rules.userAgent }] : [])];
  const names = new Set(want.map((w) => w.name.toLowerCase()));
  return [...headers.filter((h) => !names.has(h.name.toLowerCase())).map((h) => ({ name: h.name, value: h.value })), ...want.map((w) => ({ ...w }))];
}

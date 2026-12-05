import { z } from 'zod';
import type { HarEntry } from '../har/schema.ts';

/**
 * Watch rules: declarative checks that run over traffic ScopeLace already
 * stores (redacted), on every import and on demand. A rule is data, never
 * code: a person or the local model writes it, ScopeLace evaluates it, and
 * nothing in it can execute or reach a target.
 */

export const RULE_TARGETS = [
  'request.url',
  'request.path',
  'request.method',
  'request.headers',
  'request.body',
  'response.status',
  'response.headers',
  'response.body',
  /** How long the answer took, in milliseconds, as the proxy or browser recorded it. */
  'response.time',
  /** Size of the answer body in bytes. */
  'response.size',
] as const;
export const RULE_OPS = ['contains', 'not-contains', 'equals', 'not-equals', 'regex', 'exists', 'missing', 'gt', 'lt', 'in'] as const;

const MAX_PATTERN = 200;
/** Nested quantifiers like (a+)+ can take exponential time; refuse them. Overlapping choices like (a|a)* are not detected. */
const NESTED_QUANTIFIER = /\((?:[^()\\]|\\.)*[+*}](?:[^()\\]|\\.)*\)\s*[+*{?]/;

export function safeRegex(pattern: string, flags = 'i'): RegExp {
  if (pattern.length > MAX_PATTERN) throw new Error(`Patterns are limited to ${MAX_PATTERN} characters`);
  if (NESTED_QUANTIFIER.test(pattern)) throw new Error('Nested repetition like (a+)+ is not allowed: it can make matching hang');
  if (/\\[1-9]/.test(pattern)) throw new Error('Back-references are not allowed');
  return new RegExp(pattern, flags);
}

const Condition = z
  .object({
    target: z.enum(RULE_TARGETS),
    /** For headers: one header by name; without it, all headers as "Name: value" lines. */
    header: z.string().min(1).max(100).optional(),
    op: z.enum(RULE_OPS),
    value: z.union([z.string().max(MAX_PATTERN), z.number(), z.array(z.union([z.string().max(100), z.number()])).max(50)]).optional(),
    caseSensitive: z.boolean().optional(),
  })
  .superRefine((c, ctx) => {
    if (!['exists', 'missing'].includes(c.op) && c.value === undefined) ctx.addIssue({ code: 'custom', message: `"${c.op}" needs a value` });
    if (c.op === 'regex') {
      try {
        safeRegex(String(c.value));
      } catch (e) {
        ctx.addIssue({ code: 'custom', message: (e as Error).message });
      }
    }
    if ((c.op === 'gt' || c.op === 'lt') && typeof c.value !== 'number') ctx.addIssue({ code: 'custom', message: `"${c.op}" compares numbers` });
    if (c.op === 'in' && !Array.isArray(c.value)) ctx.addIssue({ code: 'custom', message: '"in" needs a list' });
  });
export type RuleCondition = z.infer<typeof Condition>;

export const RuleDefinition = z.object({
  /** exchange: every stored request/response; new-endpoint: once, the first time an endpoint is seen. */
  on: z.enum(['exchange', 'new-endpoint']).default('exchange'),
  scope: z
    .object({
      methods: z.array(z.string().regex(/^[A-Z]{3,7}$/)).max(10).optional(),
      /** Path pattern: * matches within a segment, ** across segments. Endpoint templates like /orders/{id} match too. */
      path: z.string().max(200).optional(),
      hosts: z.array(z.string().max(253)).max(20).optional(),
    })
    .default({}),
  /** All of these must hold. */
  all: z.array(Condition).max(12).default([]),
  /** At least one of these must hold (if any are given). */
  any: z.array(Condition).max(12).default([]),
});
export type RuleDefinition = z.infer<typeof RuleDefinition>;

export const RuleMeta = z.object({
  name: z.string().min(3).max(100),
  description: z.string().max(500).optional(),
  severity: z.enum(['info', 'low', 'medium', 'high', 'critical']).default('low'),
});

export function parseRule(input: unknown): { meta: z.infer<typeof RuleMeta>; definition: RuleDefinition } {
  const o = (input ?? {}) as Record<string, unknown>;
  const meta = RuleMeta.parse(o);
  const definition = RuleDefinition.parse(o['definition'] ?? o);
  if (definition.all.length + definition.any.length === 0 && definition.on === 'exchange') {
    throw new z.ZodError([{ code: 'custom', path: ['all'], message: 'A rule needs at least one condition', input }]);
  }
  return { meta, definition };
}

const MAX_TEXT = 64 * 1024;

export function pathGlob(pattern: string): RegExp {
  const re = pattern
    .split('**')
    .map((part) => part.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*'))
    .join('.*');
  return new RegExp(`^${re}$`, 'i');
}

export interface RuleSubject {
  method: string;
  host: string;
  path: string;
  /** The endpoint template, e.g. /orders/{id}; scope paths match either. */
  pathTemplate?: string;
  entry?: HarEntry;
}

function inScope(def: RuleDefinition, s: RuleSubject): boolean {
  const sc = def.scope;
  if (sc.methods?.length && !sc.methods.includes(s.method.toUpperCase())) return false;
  if (sc.hosts?.length && !sc.hosts.some((h) => h.toLowerCase() === s.host.toLowerCase())) return false;
  if (sc.path) {
    const g = pathGlob(sc.path);
    if (!g.test(s.path) && !(s.pathTemplate && g.test(s.pathTemplate))) return false;
  }
  return true;
}

function field(c: RuleCondition, s: RuleSubject): string | number | undefined {
  const e = s.entry;
  const headerText = (hs: { name: string; value: string }[] | undefined) => {
    if (!hs) return undefined;
    if (c.header) return hs.find((h) => h.name.toLowerCase() === c.header!.toLowerCase())?.value;
    return hs.map((h) => `${h.name}: ${h.value}`).join('\n');
  };
  switch (c.target) {
    case 'request.url':
      return e?.request.url;
    case 'request.path':
      return s.path;
    case 'request.method':
      return s.method;
    case 'request.headers':
      return headerText(e?.request.headers);
    case 'request.body':
      return e?.request.postData?.text?.slice(0, MAX_TEXT);
    case 'response.status':
      return e?.response.status;
    case 'response.headers':
      return headerText(e?.response.headers);
    case 'response.body':
      return e?.response.content.text?.slice(0, MAX_TEXT);
    case 'response.time':
      return e?.time;
    case 'response.size': {
      const c = e?.response.content;
      if (!c) return undefined;
      return c.size !== undefined && c.size > 0 ? c.size : c.text !== undefined ? new TextEncoder().encode(c.text).length : undefined;
    }
  }
}

export function conditionHolds(c: RuleCondition, s: RuleSubject): { ok: boolean; snippet?: string } {
  const v = field(c, s);
  if (c.op === 'exists') return { ok: v !== undefined && v !== '' };
  if (c.op === 'missing') return { ok: v === undefined || v === '' };
  if (v === undefined) return { ok: c.op === 'not-contains' || c.op === 'not-equals' };
  const fold = (x: unknown) => (c.caseSensitive ? String(x) : String(x).toLowerCase());
  switch (c.op) {
    case 'contains': {
      const i = fold(v).indexOf(fold(c.value));
      return i === -1 ? { ok: false } : { ok: true, snippet: String(v).slice(Math.max(0, i - 40), i + String(c.value).length + 40) };
    }
    case 'not-contains':
      return { ok: !fold(v).includes(fold(c.value)) };
    case 'equals':
      return { ok: fold(v) === fold(c.value) };
    case 'not-equals':
      return { ok: fold(v) !== fold(c.value) };
    case 'regex': {
      const m = safeRegex(String(c.value), c.caseSensitive ? '' : 'i').exec(String(v));
      return m ? { ok: true, snippet: String(v).slice(Math.max(0, m.index - 40), m.index + m[0].length + 40) } : { ok: false };
    }
    case 'gt':
      return { ok: Number(v) > Number(c.value) };
    case 'lt':
      return { ok: Number(v) < Number(c.value) };
    case 'in':
      return { ok: (c.value as (string | number)[]).map(fold).includes(fold(v)) };
  }
}

/** Does the rule match this exchange (or new endpoint)? Returns what matched, for the reader. */
export function evaluateRule(def: RuleDefinition, s: RuleSubject): { matched: boolean; reasons: string[] } {
  if (!inScope(def, s)) return { matched: false, reasons: [] };
  const reasons: string[] = [];
  const describe = (c: RuleCondition, snippet?: string) =>
    `${c.target}${c.header ? `[${c.header}]` : ''} ${c.op}${c.value !== undefined ? ` ${JSON.stringify(c.value)}` : ''}${snippet ? `: …${snippet.replace(/\s+/g, ' ')}…` : ''}`;
  for (const c of def.all) {
    const r = conditionHolds(c, s);
    if (!r.ok) return { matched: false, reasons: [] };
    reasons.push(describe(c, r.snippet));
  }
  if (def.any.length) {
    const hit = def.any.map((c) => ({ c, r: conditionHolds(c, s) })).find((x) => x.r.ok);
    if (!hit) return { matched: false, reasons: [] };
    reasons.push(describe(hit.c, hit.r.snippet));
  }
  return { matched: true, reasons: reasons.length ? reasons : ['new endpoint in scope of the rule'] };
}

/** Ready-made rules people can turn on with one click. */
export const STARTER_RULES: { name: string; description: string; severity: 'info' | 'low' | 'medium' | 'high'; definition: RuleDefinition }[] = [
  {
    name: 'Stack trace or debug output in a response',
    description: 'Framework errors, stack frames or SQL errors returned to the client.',
    severity: 'low',
    definition: RuleDefinition.parse({ any: [{ target: 'response.body', op: 'regex', value: '(Traceback \\(most recent|at [\\w.$]+\\([\\w./]+:\\d+\\)|SQLSTATE|SQLITE_ERROR|ORA-\\d{5}|NullPointerException|Exception in thread)' }] }),
  },
  {
    name: 'New admin or internal endpoint',
    description: 'The first time an endpoint under an admin, internal or debug path shows up.',
    severity: 'medium',
    definition: RuleDefinition.parse({ on: 'new-endpoint', any: [{ target: 'request.path', op: 'regex', value: '/(admin|internal|debug|actuator|_debug|manage)(/|$)' }] }),
  },
  {
    name: 'Personal data without no-store',
    description: 'A response with an email address or phone field but no Cache-Control: no-store.',
    severity: 'low',
    definition: RuleDefinition.parse({
      all: [{ target: 'response.headers', header: 'cache-control', op: 'not-contains', value: 'no-store' }],
      any: [{ target: 'response.body', op: 'contains', value: '[REDACTED:email:' }, { target: 'response.body', op: 'regex', value: '"(phone|address|dob|birth)\\w*"\\s*:' }],
    }),
  },
  {
    name: 'Server version in headers',
    description: 'Server or X-Powered-By headers that name a version.',
    severity: 'info',
    definition: RuleDefinition.parse({ any: [{ target: 'response.headers', header: 'server', op: 'regex', value: '\\d+\\.\\d+' }, { target: 'response.headers', header: 'x-powered-by', op: 'exists' }] }),
  },
  {
    name: 'Price or role sent by the client',
    description: 'Request bodies that carry fields the server should decide: price, role, isAdmin, discount.',
    severity: 'medium',
    definition: RuleDefinition.parse({ all: [{ target: 'request.body', op: 'regex', value: '"(price|amount_due|role|is_?admin|discount|balance)"\\s*:' }] }),
  },
  {
    name: 'Server error (5xx)',
    description: 'Any 5xx answer: often an input the server did not expect.',
    severity: 'info',
    definition: RuleDefinition.parse({ all: [{ target: 'response.status', op: 'gt', value: 499 }] }),
  },
];

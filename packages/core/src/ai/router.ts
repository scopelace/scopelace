import { z } from 'zod';
import { replaceBetween } from '../adapters/xml-text.ts';

/**
 * Chooses a LOCAL model for each analysis task and records why.
 * Cloud models are not routable: Claude is reached only through a manual,
 * user-reviewed handoff, never by this router.
 */

export type AiTask = 'triage' | 'deep' | 'second-opinion';

export interface ModelRoles {
  triage: string;
  deep: string;
  secondOpinion?: string | undefined;
}

export interface RouteDecision {
  model: string;
  reason: string;
}

export class RoutingError extends Error {}

export function routeTask(
  task: AiTask,
  roles: ModelRoles,
  installed: ReadonlySet<string>,
  override?: string,
): RouteDecision {
  const has = (m: string | undefined): m is string => !!m && installed.has(m);
  if (override) {
    if (!has(override)) throw new RoutingError(`Model "${override}" is not installed in the local Ollama`);
    return { model: override, reason: `Manual override to ${override}` };
  }
  switch (task) {
    case 'triage':
      if (has(roles.triage)) return { model: roles.triage, reason: 'Routine triage goes to the fast model' };
      if (has(roles.deep)) return { model: roles.deep, reason: `Fast model ${roles.triage} not installed; using ${roles.deep}` };
      break;
    case 'deep':
      if (has(roles.deep)) return { model: roles.deep, reason: 'Code and API reasoning goes to the coder model' };
      break;
    case 'second-opinion':
      if (has(roles.secondOpinion)) return { model: roles.secondOpinion, reason: 'Second opinion from the broad reasoning model' };
      if (has(roles.deep)) return { model: roles.deep, reason: `Second-opinion model not installed; using ${roles.deep}` };
      break;
  }
  throw new RoutingError(`No installed local model can run "${task}"`);
}

/** Triage results that deserve a deeper look by the larger model. */
export function shouldEscalate(result: TriageResult, threshold = 0.5): boolean {
  return result.hypotheses.some((h) => h.confidence >= threshold) || ['auth', 'access-control', 'business-logic'].includes(result.category);
}

export const CATEGORIES = [
  'static',
  'read-api',
  'write-api',
  'auth',
  'access-control',
  'business-logic',
  'file-handling',
  'admin',
  'other',
] as const;

/*
 * Local models often answer close to the format but not exactly: a list as one
 * text, a field a little too long, too many steps, an OWASP name instead of its
 * code. Those answers are tidied (trimmed, split, cut to size) rather than
 * thrown away, and one malformed idea is dropped on its own instead of failing
 * the whole analysis. What cannot be read at all still fails.
 */
const cut = (max: number) => (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, max) : typeof v === 'number' ? String(v) : v);
const text = (max: number, min = 0) => z.preprocess(cut(max), z.string().min(min).max(max));
const optText = (max: number) => z.preprocess((v) => (v === null || v === '' ? undefined : cut(max)(v)), z.string().max(max).optional().catch(undefined));
/** A list from an array, or from one text with one item per line ("1. …", "- …"). */
const list = (maxItems: number, maxLen: number, minLen: number) =>
  z.preprocess((v) => {
    const items = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/\r?\n|(?:^|\s)(?=\d+[.)]\s)/) : [];
    return items
      .map((x) => (typeof x === 'string' ? x : x && typeof x === 'object' ? Object.values(x).filter((y) => typeof y === 'string').join(': ') : ''))
      .map((x) => x.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim().slice(0, maxLen))
      .filter((x) => x.length >= minLen)
      .slice(0, maxItems);
  }, z.array(z.string()));
/** The OWASP code when the model gives one (A01:2025, API1:2023), else its words cut to size. */
const owasp = z.preprocess((v) => {
  if (typeof v !== 'string' || !v.trim()) return undefined;
  const code = /\b(API\d{1,2}:\d{4}|A\d{2}:\d{4})\b/i.exec(v);
  return code ? code[1]!.toUpperCase() : v.trim().slice(0, 40);
}, z.string().max(40).optional().catch(undefined));

const Hypothesis = z.object({
  title: text(160, 3),
  rationale: text(1200, 3),
  /** Kept for older replies; the app shows evidence strength, not this number. */
  confidence: z.preprocess((v) => (typeof v === 'string' ? Number(v) : v), z.number().min(0).max(1)).catch(0.5).default(0.5),
  /** Facts quoted from the captured traffic that the idea rests on. Checked against it. */
  observed: list(6, 300, 2).default([]),
  /** What the traffic does not show and the idea assumes. */
  unknown: list(4, 300, 2).default([]),
  verify: list(8, 300, 3).pipe(z.array(z.string()).min(1)),
  /** What the check would show if the weakness is real (the opposite of "secure"). */
  ifNot: optText(400),
  /** What a secure application would answer, so "not vulnerable" is clear too. */
  secure: optText(400),
  /** OWASP category if the model names one (A01:2025 … or API1:2023 …). */
  owasp,
  /** How bad it would be IF the check proves it real: the model's estimate, never a finding's severity. Anything else is dropped. */
  severity: z.preprocess((v) => (typeof v === 'string' ? v.toLowerCase().trim() : v), z.enum(['critical', 'high', 'medium', 'low']).optional().catch(undefined)),
});

export const TriageResult = z.object({
  category: z.preprocess((v) => (typeof v === 'string' ? v.toLowerCase().trim().replace(/[\s_]+/g, '-') : v), z.enum(CATEGORIES)).catch('other'),
  summary: text(600, 1),
  riskSignals: list(10, 200, 1).default([]),
  /** Each idea is checked on its own: a malformed one is left out, the others are kept (five at most). */
  hypotheses: z
    .array(z.unknown())
    .catch([])
    .default([])
    .transform((items) => items.flatMap((h) => { const r = Hypothesis.safeParse(h); return r.success ? [r.data] : []; }).slice(0, 5)),
});
export type TriageResult = z.infer<typeof TriageResult>;

/** Pull the first JSON object out of a model reply and validate it. */
export function parseTriage(raw: string): TriageResult {
  const text = replaceBetween(raw, '<think>', '</think>', () => '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('The model did not return a JSON object');
  return TriageResult.parse(JSON.parse(text.slice(start, end + 1)));
}

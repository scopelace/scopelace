import { z } from 'zod';

/**
 * Scores ScopeLace against a target whose bugs are known: a demo lab's
 * answer key, or a private ground-truth list of endpoints. Teaches that
 * AI routing must be measured, not assumed.
 */

const EndpointLine = z.string().regex(/^[A-Z]+ \/\S*$/, { message: 'Use "METHOD /path/template"' });

export const AnswerKey = z.object({
  schemaVersion: z.literal(1),
  lab: z.string().min(1).max(80),
  description: z.string().max(500).optional(),
  bugs: z
    .array(
      z.object({
        id: z.string().min(1).max(40),
        title: z.string().min(3).max(200),
        class: z.string().min(1).max(60),
        severity: z.enum(['info', 'low', 'medium', 'high', 'critical']),
        method: z.string().regex(/^[A-Z]+$/),
        pathTemplate: z.string().startsWith('/'),
        keywords: z.array(z.string().min(2).max(60)).min(1).max(20),
        hint: z.string().max(300).optional(),
      }),
    )
    .max(200)
    .default([]),
  endpoints: z.array(EndpointLine).max(5000).default([]),
});
export type AnswerKey = z.infer<typeof AnswerKey>;

export interface ScoredEndpoint {
  method: string;
  pathTemplate: string;
}

export interface ScoredHypothesis {
  id: string;
  title: string;
  rationale: string;
  status: string;
  source: string;
  model: string | null;
  endpoint: ScoredEndpoint;
}

const key = (e: ScoredEndpoint) => `${e.method} ${e.pathTemplate}`;

export function scorecard(answer: AnswerKey, endpoints: ScoredEndpoint[], hypotheses: ScoredHypothesis[]) {
  const seen = new Set(endpoints.map(key));
  const bugKeys = new Map(answer.bugs.map((b) => [`${b.method} ${b.pathTemplate}`, b]));
  const matches = (h: ScoredHypothesis) => {
    const bug = bugKeys.get(key(h.endpoint));
    if (!bug) return undefined;
    const text = `${h.title} ${h.rationale}`.toLowerCase();
    return bug.keywords.some((k) => text.includes(k.toLowerCase())) ? bug : undefined;
  };

  const bugs = answer.bugs.map((b) => {
    const hs = hypotheses.filter((h) => key(h.endpoint) === `${b.method} ${b.pathTemplate}`);
    const matched = hs.filter((h) => matches(h) === b);
    return {
      id: b.id,
      title: b.title,
      severity: b.severity,
      class: b.class,
      endpoint: `${b.method} ${b.pathTemplate}`,
      hint: b.hint ?? null,
      endpointSeen: seen.has(`${b.method} ${b.pathTemplate}`),
      detected: matched.length > 0,
      confirmed: matched.some((h) => h.status === 'confirmed'),
      detectedBy: [...new Set(matched.map((h) => (h.source === 'ai' ? (h.model ?? 'ai') : 'manual')))],
    };
  });

  const byModel = new Map<string, { hypotheses: number; matched: number; refuted: number }>();
  for (const h of hypotheses) {
    const who = h.source === 'ai' ? (h.model ?? 'ai') : 'manual';
    const m = byModel.get(who) ?? { hypotheses: 0, matched: 0, refuted: 0 };
    m.hypotheses++;
    if (matches(h)) m.matched++;
    if (h.status === 'refuted') m.refuted++;
    byModel.set(who, m);
  }

  const expected = answer.endpoints;
  const found = expected.filter((e) => seen.has(e));
  const detected = bugs.filter((b) => b.detected).length;
  return {
    lab: answer.lab,
    bugs,
    summary: {
      bugs: bugs.length,
      endpointsSeen: bugs.filter((b) => b.endpointSeen).length,
      detected,
      confirmed: bugs.filter((b) => b.confirmed).length,
      recall: bugs.length ? detected / bugs.length : null,
    },
    models: [...byModel].map(([model, m]) => ({ model, ...m, precision: m.hypotheses ? m.matched / m.hypotheses : null })),
    coverage: {
      expected: expected.length,
      found: found.length,
      missing: expected.filter((e) => !seen.has(e)),
      unexpected: [...seen].filter((e) => expected.length > 0 && !expected.includes(e)),
    },
  };
}

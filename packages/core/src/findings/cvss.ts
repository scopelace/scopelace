/**
 * CVSS v3.1 base score from a vector string, following the FIRST
 * specification (section 7.1 and Appendix A for rounding).
 */

const W = {
  AV: { N: 0.85, A: 0.62, L: 0.55, P: 0.2 },
  AC: { L: 0.77, H: 0.44 },
  UI: { N: 0.85, R: 0.62 },
  CIA: { H: 0.56, L: 0.22, N: 0 },
} as const;

export const CVSS_METRICS = {
  AV: { label: 'Attack vector', values: { N: 'Network', A: 'Adjacent', L: 'Local', P: 'Physical' } },
  AC: { label: 'Attack complexity', values: { L: 'Low', H: 'High' } },
  PR: { label: 'Privileges required', values: { N: 'None', L: 'Low', H: 'High' } },
  UI: { label: 'User interaction', values: { N: 'None', R: 'Required' } },
  S: { label: 'Scope', values: { U: 'Unchanged', C: 'Changed' } },
  C: { label: 'Confidentiality', values: { H: 'High', L: 'Low', N: 'None' } },
  I: { label: 'Integrity', values: { H: 'High', L: 'Low', N: 'None' } },
  A: { label: 'Availability', values: { H: 'High', L: 'Low', N: 'None' } },
} as const;

export type CvssMetric = keyof typeof CVSS_METRICS;
export type CvssVector = { [K in CvssMetric]: keyof (typeof CVSS_METRICS)[K]['values'] };
export type CvssRating = 'none' | 'low' | 'medium' | 'high' | 'critical';

const ORDER: CvssMetric[] = ['AV', 'AC', 'PR', 'UI', 'S', 'C', 'I', 'A'];

/** Parses "CVSS:3.1/AV:N/AC:L/…"; null when any base metric is missing or invalid. */
export function parseCvss(vector: string): CvssVector | null {
  const parts = vector.trim().split('/');
  if (!/^CVSS:3\.[01]$/.test(parts[0] ?? '')) return null;
  const out: Partial<Record<CvssMetric, string>> = {};
  for (const p of parts.slice(1)) {
    const [k, v] = p.split(':');
    if (!k || !v || !(k in CVSS_METRICS)) continue;
    const metric = k as CvssMetric;
    if (out[metric] !== undefined || !(v in CVSS_METRICS[metric].values)) return null;
    out[metric] = v;
  }
  return ORDER.every((m) => out[m] !== undefined) ? (out as CvssVector) : null;
}

export function formatCvss(v: CvssVector): string {
  return `CVSS:3.1/${ORDER.map((m) => `${m}:${v[m]}`).join('/')}`;
}

function roundup(x: number): number {
  const i = Math.round(x * 100_000);
  return i % 10_000 === 0 ? i / 100_000 : (Math.floor(i / 10_000) + 1) / 10;
}

export function cvssScore(v: CvssVector): number {
  const changed = v.S === 'C';
  const pr = v.PR === 'N' ? 0.85 : v.PR === 'L' ? (changed ? 0.68 : 0.62) : changed ? 0.5 : 0.27;
  const iss = 1 - (1 - W.CIA[v.C]) * (1 - W.CIA[v.I]) * (1 - W.CIA[v.A]);
  const impact = changed ? 7.52 * (iss - 0.029) - 3.25 * (iss - 0.02) ** 15 : 6.42 * iss;
  const exploit = 8.22 * W.AV[v.AV] * W.AC[v.AC] * pr * W.UI[v.UI];
  if (impact <= 0) return 0;
  return changed ? roundup(Math.min(1.08 * (impact + exploit), 10)) : roundup(Math.min(impact + exploit, 10));
}

export function cvssRating(score: number): CvssRating {
  if (score === 0) return 'none';
  if (score < 4) return 'low';
  if (score < 7) return 'medium';
  if (score < 9) return 'high';
  return 'critical';
}

/** Score and rating for a vector string, or null if it does not parse. */
export function scoreCvss(vector: string): { vector: string; score: number; rating: CvssRating } | null {
  const v = parseCvss(vector);
  if (!v) return null;
  const score = cvssScore(v);
  return { vector: formatCvss(v), score, rating: cvssRating(score) };
}

import type { HarEntry } from '../har/schema.ts';

/*
 * Run results: when you send a list of values through your proxy (Caido
 * Automate, Burp Intruder, ZAP Fuzzer) and import what came back, the
 * requests arrive as a burst to one endpoint where one value changes. This
 * finds those bursts, names the value that changed, and marks what deserves
 * a look: where rate limiting or lockout began, answers whose size or status
 * differs from the rest, and a success where most were refused. It only reads
 * imported traffic; it never sends anything.
 */

export interface RunExchange { id: string; endpointId: string; startedAt: Date | string; entry: HarEntry }
export type RunFlag = 'rate-limited' | 'first-limit' | 'different-size' | 'different-status' | 'allowed-where-refused';
export interface RunRow {
  id: string;
  n: number;
  at: string;
  /** The value(s) that differ from the first request, as name=value. */
  value: string;
  status: number;
  length: number;
  ms: number;
  flags: RunFlag[];
}
export interface Run {
  key: string;
  endpointId: string;
  start: string;
  end: string;
  count: number;
  /** Where the value changes: query or body parameter names, path segments, headers. */
  varies: string[];
  statuses: Record<string, number>;
  /** Plain sentences: rate limit onset, what stands out. */
  summary: string[];
  rows: RunRow[];
}

/** A run needs this many requests, each within GAP_MS of the one before. */
export const RUN_MIN = 5;
const GAP_MS = 15_000;
const LIMIT_TEXT = /(too many requests|rate.?limit|try again (later|in)|temporarily (locked|blocked)|account (is )?locked|slow down|throttl)/i;
const NOISE_HEADERS = new Set(['content-length', 'date', 'cookie', 'x-request-id', 'traceparent', 'sentry-trace', 'if-none-match', 'if-modified-since', 'user-agent', 'accept-encoding']);

const time = (d: Date | string) => (d instanceof Date ? d : new Date(d)).getTime();
const bodyLength = (e: HarEntry) => e.response.content.size && e.response.content.size > 0 ? e.response.content.size : (e.response.content.text ?? '').length;

/** Request parts by name, so two requests can be compared value by value. */
function partsOf(e: HarEntry): Map<string, string> {
  const out = new Map<string, string>();
  let u: URL | null = null;
  try { u = new URL(e.request.url); } catch { /* keep empty */ }
  if (u) {
    u.pathname.split('/').forEach((seg, i) => seg && out.set(`path[${i}]`, decodeURIComponent(seg)));
    for (const [k, v] of u.searchParams) out.set(`?${k}`, v);
  }
  for (const h of e.request.headers) {
    const n = h.name.toLowerCase();
    if (!NOISE_HEADERS.has(n) && !n.startsWith(':')) out.set(`header ${n}`, h.value);
  }
  const text = e.request.postData?.text ?? '';
  if (text) {
    let parsed = false;
    try {
      const v = JSON.parse(text) as unknown;
      if (v && typeof v === 'object') {
        const walk = (x: unknown, p: string) => {
          if (x && typeof x === 'object') for (const [k, y] of Object.entries(x)) walk(y, p ? `${p}.${k}` : k);
          else out.set(`body ${p}`, String(x));
        };
        walk(v, '');
        parsed = true;
      }
    } catch { /* not JSON */ }
    if (!parsed && /=/.test(text) && !/\s/.test(text.trim())) {
      for (const [k, v] of new URLSearchParams(text)) out.set(`body ${k}`, v);
      parsed = true;
    }
    if (!parsed) out.set('body', text.slice(0, 200));
  }
  return out;
}


export function findRuns(exchanges: RunExchange[]): Run[] {
  const byEp = new Map<string, RunExchange[]>();
  for (const x of exchanges) byEp.set(x.endpointId, [...(byEp.get(x.endpointId) ?? []), x]);
  const runs: Run[] = [];
  for (const [endpointId, list] of byEp) {
    list.sort((a, b) => time(a.startedAt) - time(b.startedAt));
    // Bursts: consecutive requests close in time.
    let burst: RunExchange[] = [];
    const flush = () => {
      if (burst.length >= RUN_MIN) {
        const run = analyse(endpointId, burst);
        if (run) runs.push(run);
      }
      burst = [];
    };
    for (const x of list) {
      const last = burst[burst.length - 1];
      if (last && time(x.startedAt) - time(last.startedAt) > GAP_MS) flush();
      burst.push(x);
    }
    flush();
  }
  return runs.sort((a, b) => time(b.start) - time(a.start));
}

function analyse(endpointId: string, xs: RunExchange[]): Run | null {
  const parts = xs.map((x) => partsOf(x.entry));
  const base = parts[0]!;
  const names = new Set<string>();
  for (const p of parts) for (const k of new Set([...p.keys(), ...base.keys()])) if (p.get(k) !== base.get(k)) names.add(k);
  // A run changes one or a few values; requests that differ everywhere are ordinary browsing.
  if (!names.size || names.size > 4) return null;
  const distinct = new Set(parts.map((p) => [...names].map((k) => p.get(k) ?? '').join('\u0000'))).size;
  if (distinct < Math.min(3, xs.length)) return null;

  let basePath: string[] = [];
  try { basePath = new URL(xs[0]!.entry.request.url).pathname.split('/'); } catch { /* keep empty */ }
  const label = (part: string) => {
    const m = /^path\[(\d+)\]$/.exec(part);
    return m ? `path after ${basePath.slice(0, Number(m[1])).join('/') || '/'}` : part.replace(/^\?/, '');
  };
  const show = (k: string, v: string | undefined) => `${label(k)}${k.startsWith('path[') ? ': ' : '='}${v ?? '∅'}`;
  const statuses: Record<string, number> = {};
  for (const x of xs) statuses[x.entry.response.status] = (statuses[x.entry.response.status] ?? 0) + 1;
  const [topStatus] = Object.entries(statuses).sort((a, b) => b[1] - a[1])[0]!;
  const lengths = xs.map((x) => bodyLength(x.entry));
  const sorted = [...lengths].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  const tol = Math.max(16, median * 0.05);
  const refusedMostly = ['401', '403', '404'].includes(topStatus) && statuses[topStatus]! / xs.length >= 0.6;
  const limited = (x: RunExchange) => x.entry.response.status === 429 || (x.entry.response.status >= 400 && LIMIT_TEXT.test(x.entry.response.content.text ?? ''));
  const firstLimit = xs.findIndex(limited);

  const rows: RunRow[] = xs.map((x, i) => {
    const s = x.entry.response.status;
    const flags: RunFlag[] = [];
    if (i === firstLimit) flags.push('first-limit');
    else if (limited(x)) flags.push('rate-limited');
    if (String(s) !== topStatus && !limited(x)) flags.push('different-status');
    if (Math.abs(lengths[i]! - median) > tol && !limited(x)) flags.push('different-size');
    if (refusedMostly && s >= 200 && s < 300) flags.push('allowed-where-refused');
    return {
      id: x.id, n: i + 1, at: new Date(time(x.startedAt)).toISOString(),
      value: [...names].map((k) => show(k, parts[i]!.get(k))).join(', ').slice(0, 200),
      status: s, length: lengths[i]!, ms: Math.round(x.entry.time), flags,
    };
  });

  const t0 = time(xs[0]!.startedAt);
  const secs = (t: number) => ((t - t0) / 1000).toFixed(1);
  const span = Math.max(0.001, (time(xs[xs.length - 1]!.startedAt) - t0) / 1000);
  const summary: string[] = [];
  if (firstLimit >= 0) {
    const at = time(xs[firstLimit]!.startedAt);
    const rate = firstLimit > 0 ? (firstLimit / Math.max(0.001, (at - t0) / 1000)).toFixed(1) : null;
    summary.push(`Limiting began at request ${firstLimit + 1}, after ${secs(at)} s${rate ? ` (about ${rate} requests per second until then)` : ''}.`);
    const after = xs.slice(firstLimit + 1).filter((x) => !limited(x)).length;
    if (after) summary.push(`${after} request${after === 1 ? '' : 's'} after that point still got a normal answer.`);
  } else summary.push(`No rate limit or lockout seen across ${xs.length} requests in ${span.toFixed(1)} s (${(xs.length / span).toFixed(1)} per second).`);
  const allowed = rows.filter((r) => r.flags.includes('allowed-where-refused')).length;
  if (allowed) summary.push(`${allowed} request${allowed === 1 ? '' : 's'} succeeded where most were refused (${topStatus}).`);
  const odd = rows.filter((r) => r.flags.includes('different-size') || r.flags.includes('different-status')).length;
  if (odd) summary.push(`${odd} answer${odd === 1 ? '' : 's'} differ${odd === 1 ? 's' : ''} in status or size from the rest.`);

  return {
    key: `${endpointId}@${new Date(t0).toISOString()}`,
    endpointId,
    start: new Date(t0).toISOString(),
    end: new Date(time(xs[xs.length - 1]!.startedAt)).toISOString(),
    count: xs.length,
    varies: [...names].map(label),
    statuses,
    summary,
    rows,
  };
}

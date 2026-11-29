import { credentialsOf } from '../graph/relations.ts';
import type { HarEntry } from '../har/schema.ts';
import { sharedFields } from './proof.ts';

/*
 * Retest: after a fix, the researcher (or QA) sends the proof request again
 * from their proxy. ScopeLace never sends it. Among the captures that came
 * back later, the newest one with the same method, URL and credential as the
 * proof is compared with the proof (and the baseline, when there is one).
 */

export type RetestVerdict = 'fixed' | 'open' | 'changed' | 'not-retested';

export interface RetestResult {
  verdict: RetestVerdict;
  reason: string;
}

const sent = (e: HarEntry) => new Set(credentialsOf(e).filter((c) => c.use === 'sent').map((c) => c.fingerprint));
const target = (e: HarEntry) => {
  try {
    const u = new URL(e.request.url);
    return `${e.request.method} ${u.host}${u.pathname}${u.search}`;
  } catch {
    return `${e.request.method} ${e.request.url}`;
  }
};

/** The same request as the proof, with the same credential (or none, if the proof had none). */
export function isRetestOf(proof: HarEntry, candidate: HarEntry): boolean {
  if (target(proof) !== target(candidate)) return false;
  const a = sent(proof);
  const b = sent(candidate);
  if (a.size === 0) return b.size === 0;
  return [...a].some((fp) => b.has(fp));
}

/** The newest capture after the proof that repeats it, if any. */
export function latestRetest(proof: HarEntry, captures: HarEntry[]): HarEntry | null {
  const after = Date.parse(proof.startedDateTime);
  return captures
    .filter((c) => Date.parse(c.startedDateTime) > after && isRetestOf(proof, c))
    .sort((x, y) => Date.parse(y.startedDateTime) - Date.parse(x.startedDateTime))[0] ?? null;
}

const keysOf = (e: HarEntry): string[] => {
  try {
    const v = JSON.parse(e.response.content.text ?? '') as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v) : [];
  } catch {
    return [];
  }
};

/** Identifier-like field names: id, userId, order_id, uuid… */
const ID_FIELD = /^(id|uuid|guid)$|(_id|Id|ID)$/;

const list = (xs: string[]) => xs.slice(0, 5).join(', ') + (xs.length > 5 ? ' …' : '');

/** Judges one retest capture against the proof, in plain words. */
export function retestVerdict(proof: HarEntry, baseline: HarEntry | null, candidate: HarEntry | null): RetestResult {
  if (!candidate) return { verdict: 'not-retested', reason: 'No capture of the proof request since it was recorded: send it again from your proxy, as the same user.' };
  const ps = proof.response.status;
  const cs = candidate.response.status;
  if (ps < 400 && cs >= 400) return { verdict: 'fixed', reason: `Now answers ${cs}; the proof got ${ps}.` };
  if (Math.floor(ps / 100) !== Math.floor(cs / 100)) return { verdict: 'changed', reason: `Answers ${cs} instead of ${ps}: look at the response.` };
  if (baseline) {
    // An id echoed back is not leaked data: judge by the other shared fields when there are any.
    const shared = sharedFields(baseline, proof);
    const data = shared.filter((k) => !ID_FIELD.test(k));
    const leaked = data.length ? data : shared;
    if (leaked.length) {
      const still = sharedFields(baseline, candidate).filter((k) => leaked.includes(k));
      return still.length >= Math.ceil(leaked.length / 2)
        ? { verdict: 'open', reason: `Still answers ${cs} with the same ${list(still)} as the baseline.` }
        : { verdict: 'changed', reason: `Answers ${cs} but no longer returns the baseline's ${list(leaked)}: check it is fixed.` };
    }
  }
  const proofBody = proof.response.content.text ?? '';
  const keys = keysOf(proof);
  const same = sharedFields(proof, candidate);
  if (proofBody === (candidate.response.content.text ?? '') || (keys.length > 0 && same.length >= Math.ceil(keys.length * 0.8))) {
    return { verdict: 'open', reason: `Answers ${cs}, as the proof did.` };
  }
  return { verdict: 'changed', reason: `Answers ${cs} with a different body: look at the response.` };
}

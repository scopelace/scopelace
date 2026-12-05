/*
 * Keeps model ideas honest. Each idea quotes what it saw ("observed"); those
 * quotes are looked up in the very samples the model was given. An idea with
 * no quote found in the traffic is dropped, and ideas about static files with
 * no user input are dropped unless strongly supported. What remains carries
 * an evidence strength instead of the model's own confidence number.
 */

export type EvidenceStrength = 'strong' | 'some' | 'limited';

export interface GroundedFact { text: string; found: boolean }
export interface Grounding {
  strength: EvidenceStrength;
  observed: GroundedFact[];
  /** Why an idea was not kept, when it was not. */
  dropped?: 'no-evidence' | 'static-asset';
}

const norm = (t: string) => t.toLowerCase().replace(/\s+/g, ' ').trim();
const STATIC = /\.(svg|png|jpe?g|gif|webp|avif|ico|bmp|css|map|woff2?|ttf|otf|eot|mp4|webm|mp3|wav|pdf)$/i;
const STATIC_DIR = /^\/(static|assets|resources|images|img|fonts|css|media|public)\//i;

/** A GET for a file that takes no input: nothing a user controls reaches it. */
export function isStaticAsset(e: { method: string; pathTemplate: string; queryParams: string[]; bodyParams: string[] }): boolean {
  if (e.method !== 'GET' || e.queryParams.length || e.bodyParams.length) return false;
  const path = e.pathTemplate.split('?')[0]!;
  return STATIC.test(path) || (STATIC_DIR.test(path) && !path.includes('{'));
}

/** Whether a quoted fact appears in the traffic: the quote itself, a fragment in quotes, or most of its distinctive words. */
export function factFound(fact: string, haystack: string): boolean {
  const h = norm(haystack);
  const f = norm(fact);
  if (f.length >= 3 && h.includes(f)) return true;
  const quoted = [...fact.matchAll(/["'`“]([^"'`”]{3,120})["'`”]/g)].map((m) => norm(m[1]!));
  if (quoted.some((q) => h.includes(q))) return true;
  // Distinctive tokens: header names, field names, paths, values with digits or punctuation.
  const tokens = [...new Set(f.split(/[\s,;()]+/).map((t) => t.replace(/^[^\w/$[{]+|(?<![^\w/}\]])[^\w/}\]]+$/g, '')).filter((t) => t.length >= 4 && /[\d_\-/:.[\]{}$]|^[a-z]+-[a-z]+$/.test(t)))];
  if (tokens.length >= 1) return tokens.filter((t) => h.includes(t)).length / tokens.length >= 0.7;
  return false;
}

export function groundIdea(observed: string[], samples: string, endpoint: { method: string; pathTemplate: string; queryParams: string[]; bodyParams: string[] }): Grounding {
  const facts = observed.map((text) => ({ text, found: factFound(text, samples) }));
  const n = facts.filter((x) => x.found).length;
  const strength: EvidenceStrength = n >= 2 ? 'strong' : n === 1 ? 'some' : 'limited';
  if (n === 0) return { strength, observed: facts, dropped: 'no-evidence' };
  if (isStaticAsset(endpoint) && strength !== 'strong') return { strength, observed: facts, dropped: 'static-asset' };
  return { strength, observed: facts };
}

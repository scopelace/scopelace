import type { HarEntry } from '../har/schema.ts';

/** Shared helpers for the tool result readers. Not part of the public API. */

export const MAX_LINES = 100_000;
export const SEVERITIES = ['info', 'low', 'medium', 'high', 'critical'] as const;
export type Obj = Record<string, unknown>;

export const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
export const str = (v: unknown, max = 2000): string | undefined => (typeof v === 'string' && v.length > 0 ? v.slice(0, max) : undefined);
export const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/**
 * One JSON array, or several written one after another into the same file
 * (dalfox -o adds a new array to an existing file: "[{}][{…}]"): all their
 * items, in order. Undefined when the text is not that.
 */
export function jsonArrays(t: string): unknown[] | undefined {
  try {
    const v = JSON.parse(t) as unknown;
    return Array.isArray(v) ? v : undefined;
  } catch {
    /* maybe several arrays */
  }
  const parts: string[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === '[' || c === '{') {
      if (depth === 0) {
        if (c !== '[') return undefined;
        start = i;
      }
      depth++;
    } else if (c === ']' || c === '}') {
      depth--;
      if (depth < 0) return undefined;
      if (depth === 0) parts.push(t.slice(start, i + 1));
    } else if (depth === 0 && !/\s/.test(c!)) return undefined;
  }
  if (depth !== 0 || parts.length < 2) return undefined;
  try {
    return parts.flatMap((p) => JSON.parse(p) as unknown[]);
  } catch {
    return undefined;
  }
}

export function firstJson(text: string): Obj | undefined {
  const t = text.trimStart();
  if (t.startsWith('{')) {
    const line = t.split('\n', 1)[0]!;
    try {
      const v = JSON.parse(line) as unknown;
      if (isObj(v)) return v;
    } catch {
      // not one-object-per-line; try the whole text
    }
    try {
      const v = JSON.parse(t) as unknown;
      if (isObj(v)) return v;
    } catch {
      return undefined;
    }
  }
  if (t.startsWith('[')) {
    const v = jsonArrays(t.trimEnd());
    // The first item with content: a tool that found nothing writes [{}] first.
    return (v?.find((x) => isObj(x) && Object.keys(x).length > 0) ?? v?.find(isObj)) as Obj | undefined;
  }
  return undefined;
}

/** JSON lines, or one JSON array of objects (nuclei -json-export). */
export function records(text: string): Obj[] {
  const t = text.trim();
  if (t.startsWith('[')) {
    const v = jsonArrays(t);
    if (!v) throw new Error('expected a JSON array');
    return v.filter(isObj).slice(0, MAX_LINES);
  }
  const out: Obj[] = [];
  for (const [i, line] of t.split(/\r?\n/).entries()) {
    if (out.length >= MAX_LINES) break;
    if (!line.trim()) continue;
    let v: unknown;
    try {
      v = JSON.parse(line);
    } catch {
      throw new Error(`line ${i + 1} is not JSON`);
    }
    if (isObj(v)) out.push(v);
  }
  return out;
}

export function httpUrl(raw: unknown): URL | undefined {
  const s = str(raw, 4000);
  if (!s) return undefined;
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u : undefined;
  } catch {
    return undefined;
  }
}

export const when = (v: unknown): string => {
  const s = str(v, 64);
  const d = s ? new Date(s) : new Date();
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
};

/** A minimal entry for a result that has a URL and maybe a status, but no raw exchange. */
export function bare(method: string, url: URL, status: number, at: string, headers: { name: string; value: string }[] = []): HarEntry {
  return {
    startedDateTime: at,
    time: 0,
    request: { method, url: url.toString(), headers: [] },
    response: { status, headers, content: {} },
  };
}


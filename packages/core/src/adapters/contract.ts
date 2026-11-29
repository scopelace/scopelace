/*
 * The API contract from an OpenAPI or Swagger document: for each operation,
 * the JSON schema of the answer per status code. Stored answers are checked
 * against it (statuses the document does not list, fields missing, of the
 * wrong type or not allowed) without sending anything.
 *
 * A small validator on purpose: types, required, properties,
 * additionalProperties: false, items, enum, nullable, oneOf/anyOf/allOf.
 * Formats and patterns are not checked.
 */

export type Schema = {
  type?: string | string[];
  properties?: Record<string, Schema>;
  required?: string[];
  additionalProperties?: boolean | Schema;
  items?: Schema;
  enum?: unknown[];
  nullable?: boolean;
  oneOf?: Schema[];
  anyOf?: Schema[];
  allOf?: Schema[];
};

/** Status code ("200", "4XX", "default") → schema of a JSON answer, or null when the answer has no JSON body. */
export type Contract = Record<string, Schema | null>;

const MAX_DEPTH = 12;
const MAX_NODES = 4_000;

/** Resolves local $refs (#/components/schemas/X, #/definitions/X) into a plain tree, with depth and size limits and loop guards. */
export function resolveSchema(doc: Record<string, unknown>, schema: unknown): Schema | null {
  let nodes = 0;
  const walk = (s: unknown, depth: number, seen: Set<string>): Schema | null => {
    if (!s || typeof s !== 'object' || depth > MAX_DEPTH || ++nodes > MAX_NODES) return null;
    const o = s as Record<string, unknown>;
    if (typeof o['$ref'] === 'string') {
      const ref = o['$ref'];
      if (!ref.startsWith('#/') || seen.has(ref)) return null;
      const target = ref.slice(2).split('/').reduce<unknown>((at, k) => (at && typeof at === 'object' ? (at as Record<string, unknown>)[k.replace(/~1/g, '/').replace(/~0/g, '~')] : undefined), doc);
      return walk(target, depth + 1, new Set([...seen, ref]));
    }
    const out: Schema = {};
    if (typeof o['type'] === 'string' || Array.isArray(o['type'])) out.type = o['type'] as string | string[];
    if (o['nullable'] === true) out.nullable = true;
    if (Array.isArray(o['enum'])) out.enum = (o['enum'] as unknown[]).slice(0, 200);
    if (Array.isArray(o['required'])) out.required = (o['required'] as unknown[]).filter((x): x is string => typeof x === 'string');
    if (o['properties'] && typeof o['properties'] === 'object') {
      out.properties = {};
      for (const [k, v] of Object.entries(o['properties'] as Record<string, unknown>).slice(0, 300)) out.properties[k] = walk(v, depth + 1, seen) ?? {};
    }
    if (o['additionalProperties'] === false) out.additionalProperties = false;
    else if (o['additionalProperties'] && typeof o['additionalProperties'] === 'object') out.additionalProperties = walk(o['additionalProperties'], depth + 1, seen) ?? true;
    if (o['items']) out.items = walk(o['items'], depth + 1, seen) ?? {};
    for (const k of ['oneOf', 'anyOf', 'allOf'] as const) {
      if (Array.isArray(o[k])) out[k] = (o[k] as unknown[]).slice(0, 20).map((x) => walk(x, depth + 1, seen) ?? {});
    }
    return out;
  };
  return walk(schema, 0, new Set());
}

/** The contract of one operation object (OpenAPI 3 or Swagger 2). */
export function operationContract(doc: Record<string, unknown>, op: Record<string, unknown>): Contract | undefined {
  const responses = op['responses'];
  if (!responses || typeof responses !== 'object') return undefined;
  const out: Contract = {};
  for (const [status, raw] of Object.entries(responses as Record<string, unknown>).slice(0, 40)) {
    if (!/^([1-5](\d\d|XX)|default)$/i.test(status)) continue;
    const r = (raw && typeof raw === 'object' && typeof (raw as Record<string, unknown>)['$ref'] === 'string' ? resolveRef(doc, (raw as Record<string, string>)['$ref']!) : raw) as Record<string, unknown> | undefined;
    if (!r) continue;
    const content = r['content'] as Record<string, { schema?: unknown }> | undefined;
    const json = content ? Object.entries(content).find(([type]) => /json/i.test(type))?.[1]?.schema : r['schema'];
    out[status.toUpperCase()] = json ? resolveSchema(doc, json) : null;
  }
  return Object.keys(out).length ? out : undefined;
}

function resolveRef(doc: Record<string, unknown>, ref: string): unknown {
  if (!ref.startsWith('#/')) return undefined;
  return ref.slice(2).split('/').reduce<unknown>((at, k) => (at && typeof at === 'object' ? (at as Record<string, unknown>)[k] : undefined), doc);
}

/** The schema for a status: exact ("404"), then its class ("4XX"), then "default". `undefined` = the status is not documented. */
export function schemaForStatus(c: Contract, status: number): Schema | null | undefined {
  const s = String(status);
  if (s in c) return c[s];
  if (`${s[0]}XX` in c) return c[`${s[0]}XX`];
  if ('DEFAULT' in c) return c['DEFAULT'];
  return undefined;
}

export interface ContractProblem {
  /** Where in the answer: "$.items[].price". */
  at: string;
  problem: string;
}

const typeOf = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const fits = (want: string, got: string) => want === got || (want === 'number' && got === 'integer');

/** Problems of a JSON value against a schema; at most `max`. */
export function checkJson(schema: Schema, value: unknown, max = 20): ContractProblem[] {
  const out: ContractProblem[] = [];
  const add = (at: string, problem: string) => out.length < max && out.push({ at, problem });
  const visit = (s: Schema, v: unknown, at: string): void => {
    if (out.length >= max) return;
    if (s.allOf) for (const x of s.allOf) visit(x, v, at);
    for (const k of ['oneOf', 'anyOf'] as const) {
      const alts = s[k];
      if (alts?.length && !alts.some((x) => checkJson(x, v, 1).length === 0)) add(at, `matches none of the ${alts.length} allowed shapes`);
    }
    const got = typeOf(v);
    if (got === 'null') {
      if (s.nullable || s.type === 'null' || (Array.isArray(s.type) && s.type.includes('null'))) return;
      if (s.type) add(at, `is null, expected ${Array.isArray(s.type) ? s.type.join(' or ') : s.type}`);
      return;
    }
    if (s.type) {
      const types = Array.isArray(s.type) ? s.type : [s.type];
      if (!types.some((t) => fits(t, got))) {
        add(at, `is ${got === 'integer' ? 'number' : got}, expected ${types.join(' or ')}`);
        return;
      }
    }
    if (s.enum && !s.enum.some((e) => JSON.stringify(e) === JSON.stringify(v))) add(at, `has a value outside the documented list`);
    if (got === 'object' && v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      for (const r of s.required ?? []) if (!(r in o)) add(`${at}.${r}`, 'is missing (required)');
      for (const [k, val] of Object.entries(o)) {
        const p = s.properties?.[k];
        if (p) visit(p, val, `${at}.${k}`);
        else if (s.additionalProperties === false) add(`${at}.${k}`, 'is not in the document');
        else if (s.additionalProperties && typeof s.additionalProperties === 'object') visit(s.additionalProperties, val, `${at}.${k}`);
      }
    }
    if (got === 'array' && s.items) (v as unknown[]).slice(0, 50).forEach((x) => visit(s.items!, x, `${at}[]`));
  };
  visit(schema, value, '$');
  // One line per place and problem: arrays repeat the same one.
  const seen = new Set<string>();
  return out.filter((p) => !seen.has(`${p.at} ${p.problem}`) && seen.add(`${p.at} ${p.problem}`));
}

/* ---------- one difference, explained: kind, expected, observed ---------- */

export type DifferenceKind = 'missing' | 'wrong-type' | 'not-documented' | 'unexpected-value' | 'shape' | 'null';

/** The kind of a difference, from the wording checkJson uses. */
export function differenceKind(problem: string): DifferenceKind {
  if (problem.startsWith('is missing')) return 'missing';
  if (problem === 'is not in the document') return 'not-documented';
  if (problem.startsWith('has a value outside')) return 'unexpected-value';
  if (problem.startsWith('matches none')) return 'shape';
  if (problem.startsWith('is null')) return 'null';
  return 'wrong-type';
}

const steps = (at: string): string[] => at.replace(/^\$/, '').split(/\.|(?=\[\])/).filter(Boolean);

/** The schema at a checkJson path ("$.items[].sku"), following properties, items and allOf. */
export function schemaAt(schema: Schema, at: string): Schema | undefined {
  let s: Schema | undefined = schema;
  for (const step of steps(at)) {
    if (!s) return undefined;
    const pick = (x: Schema): Schema | undefined => (step === '[]' ? x.items : x.properties?.[step] ?? (typeof x.additionalProperties === 'object' ? x.additionalProperties : undefined));
    s = pick(s) ?? s.allOf?.map(pick).find(Boolean);
  }
  return s;
}

/** The first value found at a checkJson path in a parsed body; arrays give their first item that has it. */
export function valueAt(value: unknown, at: string): { found: boolean; value?: unknown } {
  const walk = (v: unknown, rest: string[]): { found: boolean; value?: unknown } => {
    if (!rest.length) return { found: true, value: v };
    const [step, ...more] = rest as [string, ...string[]];
    if (step === '[]') {
      if (!Array.isArray(v)) return { found: false };
      for (const x of v.slice(0, 50)) {
        const r = walk(x, more);
        if (r.found) return r;
      }
      return { found: false };
    }
    if (v && typeof v === 'object' && !Array.isArray(v) && step in (v as object)) return walk((v as Record<string, unknown>)[step], more);
    return { found: false };
  };
  return walk(value, steps(at));
}

/** A short, readable statement of what the document allows at a path. */
export function describeSchema(s: Schema | undefined): string {
  if (!s) return 'Not described in the document';
  const parts: string[] = [];
  if (s.type) parts.push(Array.isArray(s.type) ? s.type.join(' or ') : s.type);
  if (s.enum?.length) parts.push(`one of ${s.enum.slice(0, 8).map((e) => JSON.stringify(e)).join(', ')}${s.enum.length > 8 ? ', …' : ''}`);
  if (s.nullable) parts.push('may be null');
  if (s.properties) {
    const keys = Object.keys(s.properties);
    parts.push(`fields ${keys.slice(0, 12).join(', ')}${keys.length > 12 ? ', …' : ''}`);
    if (s.required?.length) parts.push(`required ${s.required.join(', ')}`);
    if (s.additionalProperties === false) parts.push('no other fields');
  }
  if (s.oneOf || s.anyOf) parts.push(`${(s.oneOf ?? s.anyOf)!.length} allowed shapes`);
  return parts.join(' · ') || 'any value';
}

/**
 * For one difference: what the document expects there and what the answer
 * had. "Not documented" fields are explained by their parent (the fields it
 * does allow); "missing" ones by their own schema.
 */
export function explainDifference(schema: Schema, body: unknown, at: string, problem: string): { kind: DifferenceKind; expected: string; observed: string } {
  const kind = differenceKind(problem);
  const parentAt = at.replace(/(\.[^.[\]]+|\[\])$/, '') || '$';
  const expected = kind === 'not-documented' ? `Not allowed here. ${describeSchema(schemaAt(schema, parentAt))}` : describeSchema(schemaAt(schema, at));
  const got = valueAt(body, at);
  let observed = 'absent';
  if (got.found) {
    const text = JSON.stringify(got.value);
    observed = text === undefined ? String(got.value) : text.length > 160 ? `${text.slice(0, 159)}…` : text;
  }
  return { kind, expected, observed };
}

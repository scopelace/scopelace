// A very small GraphQL engine for the lab: queries and mutations, aliases,
// arguments, variables, nested selections and __typename. No fragments,
// directives or validation. Enough to behave like a real endpoint, nothing more.

const PUNCT = new Set(['!', '$', '(', ')', ':', '=', '@', '[', ']', '{', '|', '}']);

function tokenize(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/[\s,]/.test(c) || c.charCodeAt(0) === 0xfeff) i++;
    else if (c === '#') while (i < src.length && src[i] !== '\n') i++;
    else if (src.startsWith('...', i)) throw new GraphQLError('Fragments are not supported by this lab server');
    else if (PUNCT.has(c)) {
      out.push({ t: c, v: c });
      i++;
    }
    else if (c === '"') {
      let s = '';
      i++;
      while (i < src.length && src[i] !== '"') {
        if (src[i] === '\\') {
          const n = src[i + 1];
          s += n === 'n' ? '\n' : n === 't' ? '\t' : n;
          i += 2;
        } else s += src[i++];
      }
      if (src[i] !== '"') throw new GraphQLError('Unterminated string');
      i++;
      out.push({ t: 'str', v: s });
    } else if (/[-0-9]/.test(c)) {
      const m = /^-?\d+(\.\d+)?([eE][+-]?\d+)?/.exec(src.slice(i));
      if (!m) throw new GraphQLError(`Unexpected character "${c}"`);
      out.push({ t: 'num', v: Number(m[0]) });
      i += m[0].length;
    } else if (/[_A-Za-z]/.test(c)) {
      const m = /^[_0-9A-Za-z]+/.exec(src.slice(i));
      out.push({ t: 'name', v: m[0] });
      i += m[0].length;
    } else throw new GraphQLError(`Unexpected character "${c}"`);
  }
  return out;
}

export class GraphQLError extends Error {}

export function parse(src) {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const next = () => toks[p++];
  const expect = (t) => {
    const k = next();
    if (!k || k.t !== t) throw new GraphQLError(`Expected "${t}"`);
    return k;
  };
  const value = () => {
    const k = next();
    if (!k) throw new GraphQLError('Unexpected end of query');
    if (k.t === '$') return { var: expect('name').v };
    if (k.t === 'str' || k.t === 'num') return k.v;
    if (k.t === 'name') return k.v === 'true' ? true : k.v === 'false' ? false : k.v === 'null' ? null : k.v;
    if (k.t === '[') {
      const list = [];
      while (peek() && peek().t !== ']') list.push(value());
      expect(']');
      return list;
    }
    if (k.t === '{') {
      const obj = {};
      while (peek() && peek().t !== '}') {
        const key = expect('name').v;
        expect(':');
        obj[key] = value();
      }
      expect('}');
      return obj;
    }
    throw new GraphQLError(`Unexpected "${k.v}"`);
  };
  const selectionSet = () => {
    expect('{');
    const fields = [];
    while (peek() && peek().t !== '}') {
      let name = expect('name').v;
      let alias = name;
      if (peek()?.t === ':') {
        next();
        name = expect('name').v;
      }
      const args = {};
      if (peek()?.t === '(') {
        next();
        while (peek() && peek().t !== ')') {
          const k = expect('name').v;
          expect(':');
          args[k] = value();
        }
        expect(')');
      }
      const sub = peek()?.t === '{' ? selectionSet() : null;
      fields.push({ alias, name, args, sub });
    }
    expect('}');
    return fields;
  };
  let type = 'query';
  if (peek()?.t === 'name') {
    type = next().v;
    if (!['query', 'mutation', 'subscription'].includes(type)) throw new GraphQLError(`Unknown operation "${type}"`);
    if (peek()?.t === 'name') next();
    if (peek()?.t === '(') while (next().t !== ')');
  }
  const fields = selectionSet();
  return { type, fields };
}

const resolveArgs = (args, vars) => {
  const r = (v) => (v && typeof v === 'object' && 'var' in v ? vars[v.var] : Array.isArray(v) ? v.map(r) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, r(x)])) : v);
  return Object.fromEntries(Object.entries(args).map(([k, v]) => [k, r(v)]));
};

/**
 * Runs an operation against resolver maps. A resolver is a value or a
 * function (args, ctx, parent). Objects may name their type in __typename.
 */
export async function execute({ query, variables = {} }, roots, ctx) {
  let doc;
  try {
    doc = parse(String(query ?? ''));
  } catch (e) {
    return { errors: [{ message: e.message }] };
  }
  const root = roots[doc.type];
  if (!root) return { errors: [{ message: `${doc.type} is not supported` }] };
  const errors = [];
  const run = async (obj, fields, path) => {
    const out = {};
    for (const f of fields) {
      const here = [...path, f.alias];
      try {
        let v = f.name === '__typename' ? (obj.__typename ?? 'Query') : obj[f.name];
        if (v === undefined && !(f.name in obj)) throw new GraphQLError(`Cannot query field "${f.name}"`);
        if (typeof v === 'function') v = await v(resolveArgs(f.args, variables), ctx, obj);
        out[f.alias] = await shape(v, f.sub, here);
      } catch (e) {
        errors.push({ message: e.message, path: here, ...(e.extensions && { extensions: e.extensions }) });
        out[f.alias] = null;
      }
    }
    return out;
  };
  const shape = async (v, sub, path) => {
    if (v === null || v === undefined) return null;
    if (Array.isArray(v)) return Promise.all(v.map((x, i) => shape(x, sub, [...path, i])));
    if (typeof v === 'object') {
      if (!sub) throw new GraphQLError(`Field "${path.at(-1)}" needs a selection of subfields`);
      return run(v, sub, path);
    }
    return v;
  };
  const data = await run(root, doc.fields, []);
  return errors.length ? { data, errors } : { data };
}

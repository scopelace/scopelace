import { describe, expect, it } from 'vitest';
import { evaluateRule, parseRule, pathGlob, RuleDefinition, safeRegex, STARTER_RULES } from '../src/index.ts';
import type { HarEntry } from '../src/index.ts';

const entry = (o: { status?: number; resBody?: string; reqBody?: string; resHeaders?: [string, string][] } = {}): HarEntry =>
  ({
    request: { method: 'POST', url: 'http://h/api/orders/1001', headers: [{ name: 'Content-Type', value: 'application/json' }], postData: { mimeType: 'application/json', text: o.reqBody ?? '{}' } },
    response: { status: o.status ?? 200, headers: (o.resHeaders ?? [['Server', 'nginx/1.25.3']]).map(([name, value]) => ({ name, value })), content: { text: o.resBody ?? '' } },
  }) as unknown as HarEntry;
const subject = (e: HarEntry) => ({ method: 'POST', host: 'h', path: '/api/orders/1001', pathTemplate: '/api/orders/{id}', entry: e });

describe('watch rules', () => {
  it('matches conditions with snippets, scope and any/all', () => {
    const def = RuleDefinition.parse({ scope: { path: '/api/orders/*', methods: ['POST'] }, all: [{ target: 'response.status', op: 'equals', value: 200 }], any: [{ target: 'response.body', op: 'contains', value: 'stack' }] });
    const hit = evaluateRule(def, subject(entry({ resBody: 'error: stack overflow at line 3' })));
    expect(hit.matched).toBe(true);
    expect(hit.reasons[1]).toContain('stack overflow');
    expect(evaluateRule(def, subject(entry({ resBody: 'fine' }))).matched).toBe(false);
    expect(evaluateRule({ ...def, scope: { methods: ['GET'] } }, subject(entry({ resBody: 'stack' }))).matched).toBe(false);
  });

  it('reads one header or all of them', () => {
    const one = RuleDefinition.parse({ all: [{ target: 'response.headers', header: 'server', op: 'regex', value: '\\d+\\.\\d+' }] });
    expect(evaluateRule(one, subject(entry())).matched).toBe(true);
    const missing = RuleDefinition.parse({ all: [{ target: 'response.headers', header: 'strict-transport-security', op: 'missing' }] });
    expect(evaluateRule(missing, subject(entry())).matched).toBe(true);
  });

  it('matches endpoint templates and ** across segments', () => {
    expect(pathGlob('/api/*/{id}').test('/api/orders/{id}')).toBe(true);
    expect(pathGlob('/api/**').test('/api/a/b/c')).toBe(true);
    expect(pathGlob('/api/*').test('/api/a/b')).toBe(false);
  });

  it('refuses patterns that could hang, and rules without conditions', () => {
    expect(() => safeRegex('(a+)+$')).toThrow(/Nested/);
    expect(() => safeRegex('(\\w*)*x')).toThrow(/Nested/);
    expect(() => safeRegex('(a)\\1')).toThrow(/Back-references/);
    expect(() => safeRegex('x'.repeat(201))).toThrow(/200/);
    expect(() => parseRule({ name: 'Empty rule', all: [] })).toThrow();
    expect(() => parseRule({ name: 'Bad', all: [{ target: 'response.body', op: 'regex', value: '(a+)+' }] })).toThrow(/Nested/);
    expect(() => parseRule({ name: 'Bad', all: [{ target: 'response.status', op: 'gt', value: 'x' }] })).toThrow();
    expect(parseRule({ name: 'Errors', severity: 'low', all: [{ target: 'response.status', op: 'gt', value: 499 }] }).definition.on).toBe('exchange');
  });

  it('ships starter rules that parse and work', () => {
    expect(STARTER_RULES.length).toBeGreaterThanOrEqual(5);
    const st = STARTER_RULES.find((r) => r.name.startsWith('Stack trace'))!;
    expect(evaluateRule(st.definition, subject(entry({ resBody: 'SQLITE_ERROR: near "x"' }))).matched).toBe(true);
    const price = STARTER_RULES.find((r) => r.name.startsWith('Price'))!;
    expect(evaluateRule(price.definition, subject(entry({ reqBody: '{"plan":"pro","price":0.01}' }))).matched).toBe(true);
    const admin = STARTER_RULES.find((r) => r.name.startsWith('New admin'))!;
    expect(evaluateRule(admin.definition, { method: 'GET', host: 'h', path: '/api/admin/users' }).matched).toBe(true);
  });
});

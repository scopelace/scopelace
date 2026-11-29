import { describe, expect, it } from 'vitest';
import { checkJson, explainDifference, parseOpenApi, schemaForStatus } from '../src/index.ts';

const doc = JSON.stringify({
  openapi: '3.0.3',
  servers: [{ url: 'https://api.shop.test/v1' }],
  paths: {
    '/orders/{id}': {
      get: {
        summary: 'One order',
        responses: {
          '200': { description: 'ok', content: { 'application/json': { schema: { $ref: '#/components/schemas/Order' } } } },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/tree': { get: { responses: { default: { description: 'x', content: { 'application/json': { schema: { $ref: '#/components/schemas/Node' } } } } } } },
  },
  components: {
    responses: { NotFound: { description: 'gone', content: { 'application/json': { schema: { type: 'object', required: ['error'], properties: { error: { type: 'string' } } } } } } },
    schemas: {
      Order: {
        type: 'object',
        required: ['id', 'total', 'items'],
        additionalProperties: false,
        properties: {
          id: { type: 'integer' },
          total: { type: 'number' },
          status: { type: 'string', enum: ['open', 'paid'] },
          note: { type: 'string', nullable: true },
          items: { type: 'array', items: { type: 'object', required: ['sku'], properties: { sku: { type: 'string' } } } },
        },
      },
      // Refers to itself: must not loop.
      Node: { type: 'object', properties: { child: { $ref: '#/components/schemas/Node' } } },
    },
  },
});

describe('API contract', () => {
  const ops = parseOpenApi(doc);
  const order = ops.find((o) => o.pathTemplate === '/v1/orders/{id}')!;

  it('keeps the answer schema per status, with refs resolved and loops cut', () => {
    expect(Object.keys(order.contract!)).toEqual(['200', '404']);
    expect(schemaForStatus(order.contract!, 200)!.required).toEqual(['id', 'total', 'items']);
    expect(schemaForStatus(order.contract!, 404)!.properties!['error']!.type).toBe('string');
    expect(schemaForStatus(order.contract!, 500)).toBeUndefined();
    const tree = ops.find((o) => o.pathTemplate === '/v1/tree')!;
    expect(schemaForStatus(tree.contract!, 418)).toBeTruthy(); // default
  });

  it('passes a matching answer and names each difference', () => {
    const s = schemaForStatus(order.contract!, 200)!;
    expect(checkJson(s, { id: 1, total: 9.5, status: 'paid', note: null, items: [{ sku: 'A' }] })).toEqual([]);
    const problems = checkJson(s, { id: '1', status: 'lost', items: [{ sku: 1 }, { sku: 2 }], debug: true });
    expect(problems).toEqual(expect.arrayContaining([
      { at: '$.total', problem: 'is missing (required)' },
      { at: '$.id', problem: 'is string, expected integer' },
      { at: '$.status', problem: 'has a value outside the documented list' },
      { at: '$.items[].sku', problem: 'is number, expected string' },
      { at: '$.debug', problem: 'is not in the document' },
    ]));
    // The same problem in every array item is listed once.
    expect(problems.filter((p) => p.at === '$.items[].sku')).toHaveLength(1);
  });

  it('treats integers as numbers and caps the list', () => {
    expect(checkJson({ type: 'number' }, 3)).toEqual([]);
    expect(checkJson({ type: 'object', required: Array.from({ length: 50 }, (_, i) => `f${i}`) }, {}, 5)).toHaveLength(5);
  });
});

describe('a difference, explained', () => {
  const s = { type: 'object', required: ['id'], additionalProperties: false, properties: { id: { type: 'integer' }, status: { type: 'string', enum: ['open', 'paid'] }, items: { type: 'array', items: { type: 'object', properties: { sku: { type: 'string' } } } } } } as const;
  it('names the kind, what the document allows and what came back', () => {
    expect(explainDifference(s as never, { id: '7' }, '$.id', 'is string, expected integer')).toEqual({ kind: 'wrong-type', expected: 'integer', observed: '"7"' });
    expect(explainDifference(s as never, {}, '$.id', 'is missing (required)')).toMatchObject({ kind: 'missing', observed: 'absent' });
    const extra = explainDifference(s as never, { id: 1, apiKey: 'k' }, '$.apiKey', 'is not in the document');
    expect(extra.kind).toBe('not-documented');
    expect(extra.expected).toContain('fields id, status, items');
    expect(extra.observed).toBe('"k"');
    expect(explainDifference(s as never, { items: [{}, { sku: 3 }] }, '$.items[].sku', 'is number, expected string').observed).toBe('3');
    expect(explainDifference(s as never, { status: 'lost' }, '$.status', 'has a value outside the documented list').expected).toContain('"open", "paid"');
  });
});

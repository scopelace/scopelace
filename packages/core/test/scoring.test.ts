import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AnswerKey, scorecard } from '../src/index.ts';

const key = AnswerKey.parse(JSON.parse(readFileSync(new URL('../../../labs/shoplab/answer-key.json', import.meta.url), 'utf8')));
const ep = (s: string) => ({ method: s.split(' ')[0]!, pathTemplate: s.split(' ')[1]! });
const h = (endpoint: string, title: string, extra: Partial<{ status: string; model: string; source: string }> = {}) => ({
  id: title, title, rationale: '', status: extra.status ?? 'unverified', source: extra.source ?? 'ai', model: extra.model ?? 'qwen3:8b', endpoint: ep(endpoint),
});

describe('ShopLab answer key', () => {
  it('parses and lists four planted bugs', () => {
    expect(key.bugs.map((b) => b.id)).toEqual(['SL-1', 'SL-2', 'SL-3', 'SL-4']);
  });

  it('rejects malformed keys', () => {
    expect(() => AnswerKey.parse({ ...key, endpoints: ['orders/{id}'] })).toThrow();
  });
});

describe('scorecard', () => {
  const endpoints = ['GET /api/orders/{id}', 'PUT /api/me', 'POST /api/cart/coupon', 'GET /api/products'].map(ep);
  const card = scorecard(key, endpoints, [
    h('GET /api/orders/{id}', 'Possible IDOR on orders', { status: 'confirmed' }),
    h('PUT /api/me', 'Role field accepted: privilege escalation', { model: 'qwen3-coder:30b' }),
    h('GET /api/products', 'Reflected search parameter'),
    h('POST /api/cart/coupon', 'Rate limiting missing'),
  ]);

  it('counts seen, detected and confirmed bugs', () => {
    expect(card.summary).toEqual({ bugs: 4, endpointsSeen: 3, detected: 2, confirmed: 1, recall: 0.5 });
    expect(card.bugs.find((b) => b.id === 'SL-2')!.detectedBy).toEqual(['qwen3-coder:30b']);
    expect(card.bugs.find((b) => b.id === 'SL-3')!.detected).toBe(false);
  });

  it('gives each model a precision', () => {
    expect(card.models.find((m) => m.model === 'qwen3:8b')).toMatchObject({ hypotheses: 3, matched: 1 });
    expect(card.models.find((m) => m.model === 'qwen3-coder:30b')).toMatchObject({ hypotheses: 1, matched: 1, precision: 1 });
  });

  it('reports endpoint coverage against the expected list', () => {
    expect(card.coverage.found).toBe(4);
    expect(card.coverage.missing).toContain('POST /api/cart/items');
  });
});

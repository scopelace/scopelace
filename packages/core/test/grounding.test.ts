import { describe, expect, it } from 'vitest';
import { factFound, groundIdea, isStaticAsset, parseTriage } from '../src/index.ts';

const traffic = [
  'GET https://shop.test/api/orders/1002',
  'Authorization: Bearer [REDACTED:jwt:ab12cd34]',
  '=> 200',
  'Content-Type: application/json',
  '{"id":1002,"owner":"u-77","total":19.5,"apiKey":"[REDACTED:field:99aa]"}',
].join('\n');
const api = { method: 'GET', pathTemplate: '/api/orders/{id}', queryParams: [], bodyParams: [] };
const svg = { method: 'GET', pathTemplate: '/resources/images/check-circle.svg', queryParams: [], bodyParams: [] };

describe('evidence check for model ideas', () => {
  it('finds quoted facts in the traffic, and not invented ones', () => {
    expect(factFound('"owner":"u-77"', traffic)).toBe(true);
    expect(factFound('The response includes the field "apiKey"', traffic)).toBe(true);
    expect(factFound('path takes a numeric order id /api/orders/1002', traffic)).toBe(true);
    expect(factFound('Content-Security-Policy: script-src *', traffic)).toBe(false);
    expect(factFound('The SVG may contain scripts', traffic)).toBe(false);
  });

  it('rates strength by how many facts were found and drops unsupported ideas', () => {
    expect(groundIdea(['"owner":"u-77"', '/api/orders/1002'], traffic, api)).toMatchObject({ strength: 'strong' });
    expect(groundIdea(['"owner":"u-77"', 'admin role in token'], traffic, api)).toMatchObject({ strength: 'some' });
    expect(groundIdea(['SVG files can contain scripts'], traffic, api)).toMatchObject({ strength: 'limited', dropped: 'no-evidence' });
    expect(groundIdea([], traffic, api).dropped).toBe('no-evidence');
  });

  it('keeps static files out unless the evidence is strong', () => {
    expect(isStaticAsset(svg)).toBe(true);
    expect(isStaticAsset(api)).toBe(false);
    expect(isStaticAsset({ ...svg, queryParams: ['name'] })).toBe(false);
    const t = 'GET https://shop.test/resources/images/check-circle.svg\n=> 200\nContent-Type: image/svg+xml';
    expect(groundIdea(['Content-Type: image/svg+xml'], t, svg).dropped).toBe('static-asset');
  });

  it('reads the new fields and still accepts older replies without them', () => {
    const r = parseTriage(JSON.stringify({ category: 'read-api', summary: 'orders', hypotheses: [{ title: 'Order of another user', rationale: 'id in path', observed: ['"owner":"u-77"'], unknown: ['whose order 1002 is'], verify: ['Ask for 1002 as user B'], secure: '403 for B', ifNot: '200 with the order' }] }));
    expect(r.hypotheses[0]).toMatchObject({ observed: ['"owner":"u-77"'], unknown: ['whose order 1002 is'], ifNot: '200 with the order', confidence: 0.5 });
    expect(parseTriage(JSON.stringify({ category: 'read-api', summary: 's', hypotheses: [{ title: 'Old style', rationale: 'from an older reply', confidence: 0.4, verify: ['check'] }] })).hypotheses[0]!.observed).toEqual([]);
  });
});

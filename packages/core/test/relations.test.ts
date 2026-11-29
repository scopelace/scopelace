import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  Har,
  checkScope,
  computeRelations,
  createRedactor,
  credentialsOf,
  endpointOf,
  parseProgram,
  pathIdentifiers,
  SAME_CREDENTIAL_MAX,
  type HarEntry,
} from '../src/index.ts';

const read = (rel: string) => JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf8')) as unknown;
const program = parseProgram(read('../../../examples/scopes/shoplab.scope.json'));
const har = Har.parse(read('../../../examples/synthetic-traffic/shoplab-basic.har'));
const r = createRedactor({ fingerprintKey: 'relations-key-FAKE-EXAMPLE-00000' });

const kept = har.log.entries
  .filter((e) => checkScope(program, e.request.url, { now: new Date('2026-11-19') }).inScope)
  .map((e) => r.entry(e));
const id = (e: HarEntry) => {
  const k = endpointOf(e.request.method, e.request.url);
  return `${k.method} ${k.pathTemplate}`;
};
const exchanges = kept.map((entry) => ({
  endpointId: id(entry),
  startedAt: new Date(entry.startedDateTime),
  path: new URL(entry.request.url).pathname,
  entry,
}));

describe('credentialsOf', () => {
  it('sees the login response issuing a token and a cookie', () => {
    const login = kept.find((e) => e.request.url.endsWith('/api/login'))!;
    const creds = credentialsOf(login);
    expect(creds.filter((c) => c.use === 'issued').map((c) => c.kind).sort()).toEqual(['cookie', 'jwt']);
  });
});

describe('pathIdentifiers', () => {
  it('returns templated values of at least 3 characters', () => {
    expect(pathIdentifiers('/api/orders/1001')).toEqual(['1001']);
    expect(pathIdentifiers('/api/products/7')).toEqual([]);
    expect(pathIdentifiers('/api/products')).toEqual([]);
  });
});

describe('computeRelations on the ShopLab capture', () => {
  const rel = computeRelations(exchanges);
  const edge = (kind: string, a: string, b: string) =>
    rel.edges.some((e) => e.kind === kind && ((e.source === a && e.target === b) || (kind !== 'issues' && e.source === b && e.target === a)));

  it('links login to the endpoints that use what it issued', () => {
    expect(edge('issues', 'POST /api/login', 'GET /api/orders/{id}')).toBe(true);
    expect(edge('issues', 'POST /api/login', 'POST /api/cart/coupon')).toBe(true);
  });

  it('groups tokens by who issues them into flows', () => {
    const lane = rel.tokenFlows.find((f) => f.issuers.includes('POST /api/login'));
    expect(lane).toBeDefined();
    expect(lane!.usedBy.map((u) => u.endpointId)).toEqual(expect.arrayContaining(['GET /api/orders/{id}', 'POST /api/cart/coupon']));
    expect(lane!.tokens).toBeGreaterThan(0);
    expect(lane!.users).toEqual([]);
    // Named test users: the lane says whose tokens it carries.
    const named = computeRelations(exchanges, new Map(lane!.fingerprints.map((fp) => [fp, 'Alice'])));
    expect(named.tokenFlows.find((f) => f.issuers.includes('POST /api/login'))!.users).toEqual(['Alice']);
  });

  it('links endpoints called with the same token', () => {
    expect(edge('same-credential', 'GET /api/orders/{id}', 'POST /api/cart/coupon')).toBe(true);
    expect(rel.widelyShared).toEqual([]);
  });

  it('summarises a session sent everywhere instead of linking every pair', () => {
    const many = Array.from({ length: SAME_CREDENTIAL_MAX + 10 }, (_, i) => ({
      endpointId: `GET /api/r${i}`,
      startedAt: new Date(Date.UTC(2026, 10, 20, 10, 0, i)),
      path: `/api/r${i}`,
      entry: {
        startedDateTime: new Date(Date.UTC(2026, 10, 20, 10, 0, i)).toISOString(), time: 1,
        request: { method: 'GET', url: `https://a.test/api/r${i}`, httpVersion: 'HTTP/1.1', headers: [{ name: 'Authorization', value: 'Bearer [REDACTED:jwt:1a2b3c4d]' }], queryString: [] },
        response: { status: 200, statusText: '', httpVersion: 'HTTP/1.1', headers: [], content: { size: 2, mimeType: 'application/json', text: '{}' } },
      } as HarEntry,
    }));
    const big = computeRelations(many);
    expect(big.edges.filter((e) => e.kind === 'same-credential')).toEqual([]);
    expect(big.widelyShared).toEqual([{ fingerprint: '1a2b3c4d', kind: expect.any(String), endpoints: SAME_CREDENTIAL_MAX + 10 }]);
    // A session brought in from outside is still one lane, with no issuer.
    expect(big.tokenFlows).toHaveLength(1);
    expect(big.tokenFlows[0]).toMatchObject({ issuers: [], tokens: 1 });
    expect(big.tokenFlows[0]!.usedBy).toHaveLength(SAME_CREDENTIAL_MAX + 10);
  });

  it('never links unauthenticated pages', () => {
    expect(rel.edges.some((e) => e.source === 'GET /' || e.target === 'GET /')).toBe(false);
  });

  it('reconstructs the token flow in time order', () => {
    const jwt = rel.flows.find((f) => f.kind === 'jwt')!;
    expect(jwt.steps.map((s) => `${s.endpointId} x${s.count}`)).toEqual([
      'POST /api/login x1',
      'GET /api/orders/{id} x2',
      'POST /api/cart/coupon x1',
    ]);
  });

  it('finds an object ID shared between endpoints', () => {
    const extra = {
      endpointId: 'GET /api/invoices',
      startedAt: new Date('2026-11-19T10:10:00Z'),
      path: '/api/invoices',
      entry: { ...kept[0]!, response: { ...kept[0]!.response, content: { mimeType: 'application/json', text: '{"orderId":1001}' } } },
    };
    const withInvoice = computeRelations([...exchanges, extra]);
    const shared = withInvoice.edges.find((e) => e.kind === 'shares-id');
    expect(shared?.evidence).toEqual(['1001']);
  });
});

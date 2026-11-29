import { describe, expect, it } from 'vitest';
import { encodeChain, findEncodedIds, idHint, smartDecode } from '../src/index.ts';

const b64 = (s: string) => Buffer.from(s).toString('base64');

describe('smartDecode', () => {
  it('peels base64 off an opaque ID and offers encoded neighbours', () => {
    const r = smartDecode(b64('user:1002'));
    expect(r.steps.map((s) => s.encoding)).toEqual(['base64']);
    expect(r.plain).toBe('user:1002');
    expect(r.hint).toMatchObject({ kind: 'prefixed-number', value: '1002' });
    expect(r.reencoded.map((x) => x.plain)).toEqual(['user:1001', 'user:1003', 'user:1004']);
    expect(r.reencoded[0]!.encoded).toBe(b64('user:1001'));
  });

  it('unwraps URL then base64, and re-encodes in the same order', () => {
    const raw = encodeURIComponent(b64('{"id":7}'));
    const r = smartDecode(raw);
    expect(r.steps.map((s) => s.encoding)).toEqual(['url', 'base64']);
    expect(r.hint?.kind).toBe('json-id');
    const n = r.reencoded.find((x) => x.plain.includes('"id":8'))!;
    expect(smartDecode(n.encoded).plain).toBe(n.plain);
  });

  it('reads a JWT header and payload and stops there', () => {
    const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const r = smartDecode(`${part({ alg: 'HS256' })}.${part({ sub: 'FAKE-user-EXAMPLE' })}.sig`);
    expect(r.steps[0]!.encoding).toBe('jwt');
    expect(r.plain).toContain('FAKE-user-EXAMPLE');
    expect(r.reencoded).toEqual([]);
  });

  it('handles hex, entities and escapes, and leaves plain words alone', () => {
    expect(smartDecode(Buffer.from('order-55').toString('hex')).plain).toBe('order-55');
    expect(smartDecode('&lt;b&gt;').plain).toBe('<b>');
    expect(smartDecode('\\u0041').plain).toBe('A');
    expect(smartDecode('orders').steps).toEqual([]);
    expect(smartDecode('123456').steps).toEqual([]);
  });

  it('knows IDs when it sees them', () => {
    expect(idHint('42')?.neighbours).toEqual(['41', '43', '44']);
    expect(idHint('0')?.neighbours).toEqual(['1', '2']);
    expect(idHint('0b2e4c1a-1111-4222-8333-944455556666')?.kind).toBe('uuid');
    expect(idHint('hello world')).toBeNull();
    expect(encodeChain('x', ['jwt'])).toBeNull();
  });
});

describe('findEncodedIds', () => {
  it('finds encoded IDs in the path, the query and JSON, never in masked values', () => {
    const url = `https://api.example.test/api/invoices/${b64('invoice:31')}?ref=${encodeURIComponent(b64('77'))}&t=[REDACTED:jwt:abcd1234]`;
    const body = JSON.stringify({ items: [{ owner: b64('acct_9') }], name: 'plain' });
    const found = findEncodedIds(url, body);
    expect(found.map((f) => f.where)).toEqual(['path', 'query ref', 'json owner']);
    expect(found[0]!.decoded).toBe('invoice:31');
  });
});

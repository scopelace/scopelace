import { describe, expect, it } from 'vitest';
import { applyAccount, describeValue, parseAccount } from '../src/redaction/test-account.ts';

describe('test accounts', () => {
  it('takes only the session headers from a pasted request', () => {
    const pasted = 'GET /me HTTP/1.1\r\nHost: shop.test\r\nUser-Agent: x\r\nCookie: sid=abc; theme=dark\r\nAuthorization: Bearer tok123\r\nX-CSRF-Token: c1\r\n\r\n{"x-api-key: no":1}';
    expect(parseAccount(pasted)).toEqual([
      { name: 'Cookie', value: 'sid=abc; theme=dark' },
      { name: 'Authorization', value: 'Bearer tok123' },
      { name: 'X-CSRF-Token', value: 'c1' },
    ]);
  });

  it('reads header lines, a bare cookie string and a bare token', () => {
    expect(parseAccount('Cookie: a=1\nX-Api-Key: k')).toHaveLength(2);
    expect(parseAccount('sid=abc; csrf=1')).toEqual([{ name: 'Cookie', value: 'sid=abc; csrf=1' }]);
    expect(parseAccount('Bearer abc.def')).toEqual([{ name: 'Authorization', value: 'Bearer abc.def' }]);
    expect(parseAccount('eyJhbGciOi.eyJzdWIiOi.sig')).toEqual([{ name: 'Authorization', value: 'Bearer eyJhbGciOi.eyJzdWIiOi.sig' }]);
    expect(parseAccount('hello world')).toEqual([]);
  });

  it('never keeps a masked value as an account value', () => {
    expect(parseAccount('Cookie: sid=[REDACTED:cookie:0a1b2c3d]')).toEqual([]);
  });

  it('fill: replaces only headers that are still masked', () => {
    const raw = 'GET /a HTTP/1.1\r\nHost: s.test\r\nCookie: sid=[REDACTED:cookie:0a1b2c3d]\r\nAuthorization: Bearer real\r\n\r\n';
    const out = applyAccount(raw, [{ name: 'Cookie', value: 'sid=mine' }, { name: 'Authorization', value: 'Bearer other' }], 'fill');
    expect(out.applied).toBe(1);
    expect(out.raw).toBe('GET /a HTTP/1.1\r\nHost: s.test\r\nCookie: sid=mine\r\nAuthorization: Bearer real\r\n\r\n');
  });

  it('as: swaps the session and adds the headers the request lacks, body untouched', () => {
    const raw = 'POST /a HTTP/1.1\nHost: s.test\nCookie: sid=alice\n\n{"id":1}';
    const out = applyAccount(raw, [{ name: 'Cookie', value: 'sid=bob' }, { name: 'X-CSRF-Token', value: 'b' }], 'as');
    expect(out.applied).toBe(2);
    expect(out.raw).toBe('POST /a HTTP/1.1\nHost: s.test\nCookie: sid=bob\nX-CSRF-Token: b\n\n{"id":1}');
  });

  it('describes a value by its shape only', () => {
    expect(describeValue('Bearer eyJa.eyJb.c')).toBe('Bearer JWT, 11 chars');
    expect(describeValue('a=1; b=2')).toBe('2 cookies, 8 chars');
    expect(describeValue('k-123')).not.toContain('k-123');
  });
});

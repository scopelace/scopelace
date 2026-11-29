import { describe, expect, it } from 'vitest';
import { compareRequests, compareShapes, requestParamsOf, shapeOf, type HarEntry } from '../src/index.ts';

const res = (status: number, body: unknown, headers: [string, string][] = []): HarEntry => ({
  startedDateTime: '2026-11-20T10:00:00Z', time: 5,
  request: { method: 'GET', url: 'https://api.shop.test/api/me', httpVersion: 'HTTP/1.1', headers: [], queryString: [] },
  response: { status, statusText: '', httpVersion: 'HTTP/1.1', headers: [['Content-Type', 'application/json'], ...headers].map(([name, value]) => ({ name, value })), content: { size: 0, mimeType: 'application/json', text: JSON.stringify(body) } },
} as HarEntry);

const diff = (a: HarEntry, b: HarEntry) => compareShapes(shapeOf(a), shapeOf(b)).map((c) => `${c.attention}: ${c.text}`);

describe('change watch', () => {
  it('raises access that opened up, and notes access that closed', () => {
    expect(diff(res(403, {}), res(200, { id: 1 }))).toEqual(['high: Was refused (403), now answers 200']);
    expect(diff(res(200, { id: 1 }), res(401, {}))).toEqual(['low: Answered 200, now refused (401)']);
    expect(diff(res(200, { id: 1 }), res(500, { id: 1 }))).toEqual(['medium: Status 200 → 500']);
  });

  it('ranks new fields by how much they may expose', () => {
    expect(diff(res(200, { id: 1, name: 'a' }), res(200, { id: 1, name: 'a', isAdmin: false, nickname: 'b' }))).toEqual(['high: New field that may expose data: isAdmin', 'low: New field: nickname']);
    expect(diff(res(200, { id: 1, name: 'a' }), res(200, { id: 1 }))).toEqual(['low: Field gone: name']);
    expect(diff(res(200, [{ id: 1 }]), res(200, [{ id: 1, passwordHash: 'x' }]))).toEqual(['high: New field that may expose data: passwordHash']);
  });

  it('watches security headers, CORS and cookie flags', () => {
    expect(diff(res(200, {}, [['Strict-Transport-Security', 'max-age=31536000']]), res(200, {}))).toEqual(['medium: Lost Strict-Transport-Security']);
    expect(diff(res(200, {}), res(200, {}, [['Access-Control-Allow-Origin', '*']]))).toEqual(['high: CORS now allows any origin (*)']);
    expect(diff(res(200, {}, [['Set-Cookie', 'sid=[REDACTED:cookie:aa11bb22]; Secure; HttpOnly']]), res(200, {}, [['Set-Cookie', 'sid=[REDACTED:cookie:cc33dd44]; Secure']]))).toEqual(['medium: Cookies lost the httponly flag']);
  });

  it('says nothing when only values changed', () => {
    expect(diff(res(200, { id: 1, total: 5 }), res(200, { id: 2, total: 9 }))).toEqual([]);
  });

  it('notes request parameters the client now sends or dropped, never their values', () => {
    const req = (url: string, body?: unknown, mimeType = 'application/json'): HarEntry => ({
      ...res(200, {}),
      request: { method: 'POST', url, httpVersion: 'HTTP/1.1', headers: [], queryString: [], ...(body !== undefined && { postData: { mimeType, text: typeof body === 'string' ? body : JSON.stringify(body) } }) },
    } as HarEntry);
    expect(requestParamsOf(req('https://a.test/api/cart?page=2&sort=asc', { item: 1, qty: 2 }))).toEqual(['item', 'page', 'qty', 'sort']);
    expect(requestParamsOf(req('https://a.test/login', 'user=a&pass=b', 'application/x-www-form-urlencoded'))).toEqual(['pass', 'user']);
    expect(requestParamsOf(req('https://a.test/x', 'not json', 'text/plain'))).toEqual([]);
    const d = compareRequests(['item', 'qty'], ['item', 'note', 'price']).map((c) => `${c.attention}: ${c.text}`);
    expect(d).toEqual(['medium: Now sends a parameter worth a look: price', 'low: Now sends: note', 'low: No longer sends: qty']);
    expect(compareRequests(['a'], ['a'])).toEqual([]);
  });
});

describe('no recorded answer', () => {
  it('status 0 (a scanner result without a response) is not an answer change', () => {
    const shape = (status: number) => ({ status, type: null, keys: [], headers: {} });
    expect(compareShapes(shape(401), shape(0))).toEqual([]);
    expect(compareShapes(shape(0), shape(200))).toEqual([]);
    expect(compareShapes(shape(401), shape(200)).map((c) => c.attention)).toEqual(['high']);
  });
});

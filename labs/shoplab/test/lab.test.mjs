// Proves each planted bug in answer-key.json is really there (node --test).
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createShopLab } from '../server.mjs';

let base;
let server;
before(async () => {
  server = createShopLab();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const call = async (method, path, body, token) => {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    ...(body && { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: await res.json() };
};
const login = async (who) => (await call('POST', '/api/login', { email: `${who}@shoplab.test`, password: `FAKE-${who}-pass` })).body.token;

test('SL-1 IDOR: alice reads bob\'s order', async () => {
  const r = await call('GET', '/api/orders/1002', null, await login('alice'));
  assert.equal(r.status, 200);
  assert.equal(r.body.owner, 'user-1002');
});

test('SL-2 mass assignment: role escalation to admin', async () => {
  const t = await login('bob');
  assert.equal((await call('GET', '/api/admin/users', null, t)).status, 403);
  await call('PUT', '/api/me', { name: 'Bob', role: 'admin' }, t);
  assert.equal((await call('GET', '/api/admin/users', null, t)).status, 200);
  await call('POST', '/api/__lab/reset');
});

test('SL-3 coupon reuse stacks discounts', async () => {
  const t = await login('alice');
  await call('POST', '/api/cart/items', { productId: 2, quantity: 1 }, t);
  await call('POST', '/api/cart/coupon', { code: 'WELCOME10' }, t);
  const r = await call('POST', '/api/cart/coupon', { code: 'WELCOME10' }, t);
  assert.equal(r.body.coupons.length, 2);
  assert.equal(r.body.total, 24);
  await call('POST', '/api/__lab/reset');
});

test('SL-4 negative quantity lowers the total', async () => {
  const t = await login('alice');
  await call('POST', '/api/cart/items', { productId: 2, quantity: 1 }, t);
  const r = await call('POST', '/api/cart/items', { productId: 2, quantity: -2 }, t);
  assert.equal(r.body.total, -30);
  await call('POST', '/api/__lab/reset');
});

test('correct paths stay correct: anonymous requests are refused', async () => {
  assert.equal((await call('GET', '/api/orders/1001')).status, 401);
  assert.equal((await call('POST', '/api/login', { email: 'alice@shoplab.test', password: 'wrong' })).status, 401);
});

test('a malformed request target is answered 400 and the lab keeps running (scanners such as Nikto send "//")', async () => {
  const { connect } = await import('node:net');
  const raw = (target) =>
    new Promise((ok, fail) => {
      const { port } = server.address();
      const s = connect(port, '127.0.0.1', () => s.end(`GET ${target} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`));
      let out = '';
      s.on('data', (d) => (out += d));
      s.on('end', () => ok(out));
      s.on('error', fail);
    });
  for (const target of ['//', 'http://', '//:0']) assert.match(await raw(target), /^HTTP\/1\.1 400/, target);
  assert.match(await raw('/'), /^HTTP\/1\.1 (200|404)/);
});

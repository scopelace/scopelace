// Proves each planted bug in answer-key.json is really there, and that the
// correct paths stay correct (node --test).
import assert from 'node:assert/strict';
import { after, afterEach, before, test } from 'node:test';
import { createWalletLab } from '../server.mjs';

let base;
let server;
before(async () => {
  server = createWalletLab();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
afterEach(() => fetch(base + '/api/__lab/reset', { method: 'POST' }));

const call = async (method, path, body, token) => {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, ...(body && { body: JSON.stringify(body) }) });
  return { status: res.status, body: await res.json() };
};
const login = async (who) => (await call('POST', '/api/login', { email: `${who}@walletlab.test`, password: `FAKE-${who}-pass` })).body.token;
const balances = async (t) => (await call('GET', '/api/wallet', null, t)).body.balances;

test('WL-1 a negative transfer takes money from the recipient', async () => {
  const alice = await login('alice');
  const r = await call('POST', '/api/transfers', { to: 'bob@walletlab.test', amount: -30, currency: 'EUR' }, alice);
  assert.equal(r.status, 201);
  assert.equal((await balances(alice)).EUR, 130);
  assert.equal((await balances(await login('bob'))).EUR, 20);
});

test('WL-2 parallel withdrawals overdraw the balance', async () => {
  const bob = await login('bob');
  const rs = await Promise.all([1, 2, 3].map(() => call('POST', '/api/withdrawals', { amount: 50, currency: 'EUR', iban: 'XX00FAKE0000' }, bob)));
  assert.equal(rs.filter((x) => x.status === 201).length, 3);
  assert.equal((await balances(bob)).EUR, -100);
});

test('WL-3 rounding: 0.01 USD → 0.01 EUR → 0.02 USD', async () => {
  const bob = await login('bob');
  const before = await balances(bob);
  for (let i = 0; i < 5; i++) {
    await call('POST', '/api/exchange', { from: 'USD', to: 'EUR', amount: 0.01 }, bob);
    await call('POST', '/api/exchange', { from: 'EUR', to: 'USD', amount: 0.01 }, bob);
  }
  const after = await balances(bob);
  assert.equal(Math.round((after.USD - before.USD) * 100), 5);
  assert.equal(after.EUR, before.EUR);
});

test('WL-4 the same voucher in other letter cases pays again', async () => {
  const alice = await login('alice');
  assert.equal((await call('POST', '/api/vouchers/redeem', { code: 'WELCOME5' }, alice)).status, 201);
  assert.equal((await call('POST', '/api/vouchers/redeem', { code: 'WELCOME5' }, alice)).status, 409);
  assert.equal((await call('POST', '/api/vouchers/redeem', { code: 'welcome5' }, alice)).status, 201);
  assert.equal((await call('POST', '/api/vouchers/redeem', { code: 'Welcome5' }, alice)).status, 201);
  assert.equal((await balances(alice)).EUR, 115);
});

test('WL-5 a user can claim their own referral code', async () => {
  const alice = await login('alice');
  assert.equal((await call('POST', '/api/referrals/claim', { code: 'ALICE-REF' }, alice)).status, 201);
  assert.equal((await balances(alice)).EUR, 110);
});

test('WL-6 the client chooses the price of a plan', async () => {
  const alice = await login('alice');
  const r = await call('POST', '/api/subscriptions', { plan: 'pro', price: 0.01 }, alice);
  assert.equal(r.status, 201);
  assert.equal((await call('GET', '/api/me', null, alice)).body.plan, 'pro');
  assert.equal((await balances(alice)).EUR, 99.99);
});

test('correct paths stay correct', async () => {
  const [alice, bob] = await Promise.all([login('alice'), login('bob')]);
  assert.equal((await call('POST', '/api/transfers', { to: 'bob@walletlab.test', amount: 1000, currency: 'EUR' }, alice)).status, 400);
  assert.equal((await call('POST', '/api/withdrawals', { amount: -5, currency: 'EUR', iban: 'XX00FAKE0000' }, alice)).status, 400);
  const tx = (await call('POST', '/api/transfers', { to: 'bob@walletlab.test', amount: 1, currency: 'EUR' }, alice)).body;
  assert.equal((await call('GET', `/api/transactions/${tx.id}`, null, bob)).status, 404);
  assert.equal((await call('POST', '/api/referrals/claim', { code: 'ALICE-REF' }, bob)).status, 201);
  assert.equal((await call('POST', '/api/referrals/claim', { code: 'ALICE-REF' }, bob)).status, 409);
  assert.equal((await call('GET', '/api/wallet')).status, 401);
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

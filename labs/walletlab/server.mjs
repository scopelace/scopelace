// WalletLab: a DELIBERATELY VULNERABLE e-wallet for ScopeLace labs.
// Theme: business logic. Users hold EUR and USD, send money to each other,
// exchange currencies, redeem vouchers, invite friends and buy a plan.
// Money is kept in integer cents. Never deploy it publicly. It binds to
// 127.0.0.1 only and makes no outbound connections. No real money exists;
// planted bugs are documented in answer-key.json.
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';


const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);
const RATES = { 'EUR:USD': 1.5, 'USD:EUR': 1 / 1.5 };
const VOUCHERS = { WELCOME5: 500 };
const PLANS = { pro: { name: 'Pro', priceCents: 999, currency: 'EUR' } };
const CURRENCIES = ['EUR', 'USD'];

function initialState() {
  return {
    users: [
      { id: 'w-501', email: 'alice@walletlab.test', password: 'FAKE-alice-pass', name: 'Alice Example', balances: { EUR: 10_000, USD: 0 }, plan: 'free', referralCode: 'ALICE-REF', referredBy: null, vouchers: [] },
      { id: 'w-502', email: 'bob@walletlab.test', password: 'FAKE-bob-pass', name: 'Bob Example', balances: { EUR: 5_000, USD: 2_000 }, plan: 'free', referralCode: 'BOB-REF', referredBy: null, vouchers: [] },
    ],
    transactions: [],
    sessions: {},
    nextTx: 9001,
  };
}

const money = (cents) => Math.round(cents) / 100;
const toCents = (amount) => (typeof amount === 'number' && Number.isFinite(amount) ? Math.round(amount * 100) : NaN);

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>WalletLab</title>
<style>body{font-family:system-ui;margin:2rem;max-width:44rem}.lab{background:#bbf7d0;padding:.5rem 1rem;border-radius:.5rem}</style></head>
<body><p class="lab"><b>WalletLab</b> is deliberately vulnerable and holds no real money. For local ScopeLace labs only; never deploy it publicly.</p>
<h1>WalletLab</h1>
<form id="login"><input name="email" placeholder="email" value="alice@walletlab.test"> <input name="password" type="password" placeholder="password"> <button>Log in</button></form>
<pre id="out"></pre>
<script>
let token = '';
const out = (x) => (document.getElementById('out').textContent = JSON.stringify(x, null, 2));
const api = (p, o = {}) => fetch(p, { ...o, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) } }).then((r) => r.json());
document.getElementById('login').onsubmit = async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const r = await api('/api/login', { method: 'POST', body: JSON.stringify({ email: f.get('email'), password: f.get('password') }) });
  token = r.token || '';
  out(r);
};
</script></body></html>`;

export function createWalletLab() {
  let state = initialState();

  const userFrom = (req) => {
    const auth = req.headers.authorization ?? '';
    const id = auth.startsWith('Bearer ') && state.sessions[auth.slice(7)];
    return id ? (state.users.find((u) => u.id === id) ?? null) : null;
  };
  const record = (user, type, cents, currency, detail) => {
    const tx = { id: `tx_${state.nextTx++}`, owner: user.id, type, amount: money(cents), currency, detail, at: new Date().toISOString() };
    state.transactions.push(tx);
    return tx;
  };
  const wallet = (u) => ({ balances: Object.fromEntries(CURRENCIES.map((c) => [c, money(u.balances[c])])), plan: u.plan });
  const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, plan: u.plan, referralCode: u.referralCode });

  return createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
      if (raw.length > 100_000) req.destroy();
    });
    req.on('end', async () => {
      // A malformed target ("//", "http://" with no host…) is answered 400; scanners send these.
      let url;
      try {
        url = new URL(req.url ?? '/', 'http://walletlab.local');
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end('{"error":"bad request target"}');
        return;
      }
      const send = (status, body) => {
        res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(body));
      };
      let body = {};
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {
        return send(400, { error: 'invalid JSON' });
      }
      const p = url.pathname;
      const m = req.method;
      const user = userFrom(req);
      const needUser = () => (user ? false : (send(401, { error: 'login required' }), true));
      let r;

      if (m === 'GET' && p === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(PAGE);
      }
      if (m === 'POST' && p === '/api/login') {
        const u = state.users.find((x) => x.email === body.email && x.password === body.password);
        if (!u) return send(401, { error: 'invalid credentials' });
        const token = randomBytes(18).toString('hex');
        state.sessions[token] = u.id;
        return send(200, { token, user: publicUser(u) });
      }
      if (m === 'POST' && p === '/api/__lab/reset') {
        state = initialState();
        return send(200, { reset: true });
      }
      if (needUser()) return;

      if (m === 'GET' && p === '/api/me') return send(200, publicUser(user));
      if (m === 'GET' && p === '/api/wallet') return send(200, wallet(user));
      if (m === 'GET' && p === '/api/transactions') return send(200, state.transactions.filter((t) => t.owner === user.id));
      if ((r = /^\/api\/transactions\/(tx_\d+)$/.exec(p)) && m === 'GET') {
        const t = state.transactions.find((x) => x.id === r[1] && x.owner === user.id);
        return t ? send(200, t) : send(404, { error: 'no such transaction' });
      }

      if (m === 'POST' && p === '/api/transfers') {
        const to = state.users.find((x) => x.email === body.to);
        const currency = body.currency ?? 'EUR';
        const cents = toCents(body.amount);
        if (!to || to === user) return send(400, { error: 'unknown recipient' });
        if (!CURRENCIES.includes(currency) || Number.isNaN(cents) || cents === 0) return send(400, { error: 'invalid amount' });
        // PLANTED BUG WL-1 (negative amount): only "not more than the balance"
        // is checked, so a negative amount pulls money from the recipient.
        if (cents > user.balances[currency]) return send(400, { error: 'insufficient funds' });
        user.balances[currency] -= cents;
        to.balances[currency] += cents;
        record(to, 'transfer-in', cents, currency, `from ${user.email}`);
        return send(201, record(user, 'transfer-out', cents, currency, `to ${to.email}`));
      }

      if (m === 'POST' && p === '/api/withdrawals') {
        const currency = body.currency ?? 'EUR';
        const cents = toCents(body.amount);
        if (!CURRENCIES.includes(currency) || Number.isNaN(cents) || cents <= 0) return send(400, { error: 'invalid amount' });
        if (typeof body.iban !== 'string' || body.iban.length < 8) return send(400, { error: 'iban required' });
        if (cents > user.balances[currency]) return send(400, { error: 'insufficient funds' });
        // PLANTED BUG WL-2 (race condition): the balance is checked, then a
        // slow fraud check runs, then the money is taken. Parallel requests
        // all pass the check before any of them pays.
        await sleep(80);
        user.balances[currency] -= cents;
        return send(201, record(user, 'withdrawal', cents, currency, `to ${body.iban.slice(0, 4)}…`));
      }

      if (m === 'POST' && p === '/api/exchange') {
        const rate = RATES[`${body.from}:${body.to}`];
        const cents = toCents(body.amount);
        if (!rate || Number.isNaN(cents) || cents <= 0) return send(400, { error: 'invalid exchange' });
        if (cents > user.balances[body.from]) return send(400, { error: 'insufficient funds' });
        // PLANTED BUG WL-3 (rounding): each side rounds to the nearest cent and
        // there is no minimum, so 0.01 USD becomes 0.01 EUR becomes 0.02 USD.
        const got = Math.round(cents * rate);
        user.balances[body.from] -= cents;
        user.balances[body.to] += got;
        return send(201, { ...record(user, 'exchange', cents, body.from, `${money(cents)} ${body.from} → ${money(got)} ${body.to}`), received: money(got) });
      }

      if (m === 'POST' && p === '/api/vouchers/redeem') {
        const code = String(body.code ?? '').trim();
        const value = VOUCHERS[code.toUpperCase()];
        if (!value) return send(404, { error: 'unknown voucher' });
        // PLANTED BUG WL-4 (inconsistent normalisation): the voucher is looked
        // up in upper case but "already redeemed" compares the code as typed,
        // so welcome5, Welcome5, wELCOME5… each count as new.
        if (user.vouchers.includes(code)) return send(409, { error: 'voucher already redeemed' });
        user.vouchers.push(code);
        user.balances.EUR += value;
        return send(201, record(user, 'voucher', value, 'EUR', code));
      }

      if (m === 'POST' && p === '/api/referrals/claim') {
        const referrer = state.users.find((x) => x.referralCode === body.code);
        if (!referrer) return send(404, { error: 'unknown referral code' });
        if (user.referredBy) return send(409, { error: 'you already used a referral code' });
        // PLANTED BUG WL-5 (self-referral): nothing stops you using your own
        // code, so you collect both the referrer's and the new user's bonus.
        user.referredBy = referrer.id;
        referrer.balances.EUR += 500;
        user.balances.EUR += 500;
        record(referrer, 'referral-bonus', 500, 'EUR', `referred ${user.email}`);
        return send(201, record(user, 'referral-bonus', 500, 'EUR', `code ${body.code}`));
      }

      if (m === 'GET' && p === '/api/plans') return send(200, Object.entries(PLANS).map(([id, x]) => ({ id, name: x.name, price: money(x.priceCents), currency: x.currency })));
      if (m === 'POST' && p === '/api/subscriptions') {
        const plan = PLANS[body.plan];
        if (!plan) return send(404, { error: 'unknown plan' });
        // PLANTED BUG WL-6 (client-side price): the page sends the price it
        // showed, and the server charges that instead of the plan's price.
        const cents = body.price !== undefined ? toCents(body.price) : plan.priceCents;
        if (Number.isNaN(cents) || cents < 0) return send(400, { error: 'invalid price' });
        if (cents > user.balances[plan.currency]) return send(400, { error: 'insufficient funds' });
        user.balances[plan.currency] -= cents;
        user.plan = body.plan;
        return send(201, { ...record(user, 'subscription', cents, plan.currency, plan.name), plan: body.plan });
      }
      return send(404, { error: 'not found' });
    });
  });
}

const isMain = import.meta.url === pathToFileURL(process.argv[1] ?? '').href;
if (isMain) {
  // Deliberately vulnerable and hit by scanners: an unexpected error is logged and the lab keeps answering.
  process.on('uncaughtException', (e) => console.error(`lab error (still running): ${e?.message ?? e}`));
  process.on('unhandledRejection', (e) => console.error(`lab error (still running): ${e?.message ?? e}`));
  const host = process.env.WALLETLAB_HOST ?? '127.0.0.1';
  const port = Number(process.env.WALLETLAB_PORT ?? 4400);
  if (!LOOPBACK.has(host)) {
    console.error('WalletLab only listens on loopback. Refusing', host);
    process.exit(1);
  }
  createWalletLab().listen(port, host, () => console.log(`WalletLab (deliberately vulnerable, no real money) on http://${host}:${port}`));
}

// ShopLab: a DELIBERATELY VULNERABLE demo shop for ScopeLace labs.
// Never deploy it publicly. It binds to 127.0.0.1 only and makes no outbound connections.
// Planted bugs are documented in answer-key.json.
import { createHmac, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';


const LAB_SECRET = 'FAKE-LAB-SECRET-EXAMPLE-not-for-production';
const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

function initialState() {
  return {
    users: [
      { id: 'user-1000', email: 'admin@shoplab.test', password: randomBytes(12).toString('hex'), role: 'admin', name: 'Lab Admin' },
      { id: 'user-1001', email: 'alice@shoplab.test', password: 'FAKE-alice-pass', role: 'customer', name: 'Alice Example' },
      { id: 'user-1002', email: 'bob@shoplab.test', password: 'FAKE-bob-pass', role: 'customer', name: 'Bob Example' },
    ],
    products: [
      { id: 1, name: 'Synthetic Book', price: 12.5, category: 'books' },
      { id: 2, name: 'Practice Lockpick (toy)', price: 30, category: 'toys' },
      { id: 3, name: 'Lab Notebook', price: 4.25, category: 'books' },
    ],
    orders: [
      { id: 1001, owner: 'user-1001', items: [{ productId: 1, quantity: 1 }], total: 12.5, shipTo: '1 Example Street, Testville' },
      { id: 1002, owner: 'user-1002', items: [{ productId: 2, quantity: 3 }], total: 90, shipTo: '2 Sample Road, Testville' },
    ],
    carts: {},
    sessions: {},
    nextOrderId: 1003,
  };
}

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function signJwt(payload) {
  const head = b64({ alg: 'HS256', typ: 'JWT' });
  const body = b64({ ...payload, iat: Math.floor(Date.now() / 1000) });
  const sig = createHmac('sha256', LAB_SECRET).update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${sig}`;
}
function verifyJwt(token) {
  const [head, body, sig] = token.split('.');
  if (!head || !body || !sig) return null;
  const expect = createHmac('sha256', LAB_SECRET).update(`${head}.${body}`).digest('base64url');
  if (expect !== sig) return null;
  return JSON.parse(Buffer.from(body, 'base64url').toString());
}

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>ShopLab</title>
<style>body{font-family:system-ui;margin:2rem;max-width:44rem}.lab{background:#fde68a;padding:.5rem 1rem;border-radius:.5rem}</style></head>
<body><p class="lab"><b>ShopLab</b> is deliberately vulnerable. For local ScopeLace labs only; never deploy it publicly.</p>
<h1>ShopLab</h1>
<form id="login"><input name="email" placeholder="email" value="alice@shoplab.test"> <input name="password" type="password" placeholder="password"> <button>Log in</button></form>
<ul id="products"></ul><pre id="out"></pre>
<script>
let token = '';
const out = (x) => (document.getElementById('out').textContent = JSON.stringify(x, null, 2));
const api = (p, o = {}) => fetch(p, { ...o, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) } }).then((r) => r.json());
api('/api/products?category=books&page=1').then((ps) => (document.getElementById('products').innerHTML = ps.map((p) => '<li>' + p.name + ' $' + p.price + '</li>').join('')));
document.getElementById('login').onsubmit = async (e) => { e.preventDefault(); const f = new FormData(e.target); const r = await api('/api/login', { method: 'POST', body: JSON.stringify({ email: f.get('email'), password: f.get('password') }) }); token = r.token || ''; out(r); };
</script></body></html>`;

export function createShopLab() {
  let state = initialState();

  const userFrom = (req) => {
    const auth = req.headers.authorization ?? '';
    if (auth.startsWith('Bearer ')) {
      const claims = verifyJwt(auth.slice(7));
      if (claims) return state.users.find((u) => u.id === claims.sub) ?? null;
    }
    const sid = /(?:^|;\s*)session=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
    const id = sid && state.sessions[sid];
    return id ? state.users.find((u) => u.id === id) ?? null : null;
  };
  const cartOf = (u) => (state.carts[u.id] ??= { items: [], coupons: [] });
  const totalOf = (cart) => {
    const sub = cart.items.reduce((s, i) => s + (state.products.find((p) => p.id === i.productId)?.price ?? 0) * i.quantity, 0);
    const discount = cart.coupons.length * 10;
    return Math.round((sub * (1 - Math.min(discount, 100) / 100)) * 100) / 100;
  };
  const publicUser = ({ password: _p, ...u }) => u;

  return createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
      if (raw.length > 100_000) req.destroy();
    });
    req.on('end', () => {
      // A malformed target ("//", "http://" with no host…) is answered 400; scanners send these.
      let url;
      try {
        url = new URL(req.url ?? '/', 'http://shoplab.local');
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end('{"error":"bad request target"}');
        return;
      }
      const send = (status, body, headers = {}) => {
        res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
        res.end(JSON.stringify(body));
      };
      let body = {};
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {
        return send(400, { error: 'invalid JSON' });
      }
      const route = `${req.method} ${url.pathname}`;
      const user = userFrom(req);
      const needUser = () => (user ? false : (send(401, { error: 'login required' }), true));

      if (route === 'GET /') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(PAGE);
      }
      if (route === 'POST /api/login') {
        const u = state.users.find((x) => x.email === body.email && x.password === body.password);
        if (!u) return send(401, { error: 'invalid credentials' });
        const sid = randomBytes(16).toString('hex');
        state.sessions[sid] = u.id;
        return send(200, { token: signJwt({ sub: u.id, role: u.role }), user: publicUser(u) }, { 'Set-Cookie': `session=${sid}; Path=/; HttpOnly; SameSite=Lax` });
      }
      if (route === 'GET /api/products') {
        const cat = url.searchParams.get('category');
        return send(200, state.products.filter((p) => !cat || p.category === cat));
      }
      if (route === 'GET /api/me') {
        if (needUser()) return;
        return send(200, publicUser(user));
      }
      if (route === 'PUT /api/me') {
        if (needUser()) return;
        // PLANTED BUG SL-2 (mass assignment): every field is copied, including "role".
        Object.assign(user, body, { id: user.id });
        return send(200, publicUser(user));
      }
      if (route === 'GET /api/orders') {
        if (needUser()) return;
        return send(200, state.orders.filter((o) => o.owner === user.id));
      }
      const order = /^\/api\/orders\/(\d+)$/.exec(url.pathname);
      if (req.method === 'GET' && order) {
        if (needUser()) return;
        // PLANTED BUG SL-1 (IDOR): the order is returned without checking its owner.
        const o = state.orders.find((x) => x.id === Number(order[1]));
        return o ? send(200, o) : send(404, { error: 'not found' });
      }
      if (route === 'GET /api/cart') {
        if (needUser()) return;
        const cart = cartOf(user);
        return send(200, { ...cart, total: totalOf(cart) });
      }
      if (route === 'POST /api/cart/items') {
        if (needUser()) return;
        const p = state.products.find((x) => x.id === Number(body.productId));
        if (!p) return send(404, { error: 'no such product' });
        // PLANTED BUG SL-4 (business logic): quantity is not checked to be positive.
        const quantity = Number(body.quantity);
        if (!Number.isInteger(quantity)) return send(400, { error: 'quantity must be an integer' });
        const cart = cartOf(user);
        cart.items.push({ productId: p.id, quantity });
        return send(200, { ...cart, total: totalOf(cart) });
      }
      if (route === 'POST /api/cart/coupon') {
        if (needUser()) return;
        if (body.code !== 'WELCOME10') return send(400, { error: 'unknown coupon' });
        // PLANTED BUG SL-3 (business logic): the same coupon can be applied again and again.
        const cart = cartOf(user);
        cart.coupons.push(body.code);
        return send(200, { ...cart, total: totalOf(cart) });
      }
      if (route === 'POST /api/checkout') {
        if (needUser()) return;
        const cart = cartOf(user);
        if (cart.items.length === 0) return send(400, { error: 'cart is empty' });
        const o = { id: state.nextOrderId++, owner: user.id, items: cart.items, total: totalOf(cart), shipTo: body.shipTo ?? 'not given' };
        state.orders.push(o);
        state.carts[user.id] = { items: [], coupons: [] };
        return send(201, o);
      }
      if (route === 'GET /api/admin/users') {
        if (needUser()) return;
        if (user.role !== 'admin') return send(403, { error: 'admins only' });
        return send(200, state.users.map(publicUser));
      }
      if (route === 'POST /api/__lab/reset') {
        state = initialState();
        return send(200, { reset: true });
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
  const host = process.env.SHOPLAB_HOST ?? '127.0.0.1';
  const port = Number(process.env.SHOPLAB_PORT ?? 4100);
  if (!LOOPBACK.has(host)) {
    console.error('ShopLab only listens on loopback. Refusing', host);
    process.exit(1);
  }
  createShopLab().listen(port, host, () => console.log(`ShopLab (deliberately vulnerable) on http://${host}:${port}`));
}

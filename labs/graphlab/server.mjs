// GraphLab: a DELIBERATELY VULNERABLE GraphQL API for ScopeLace labs.
// A small publishing platform with paid plans: users write posts and get
// invoices. Theme: GraphQL-specific access control and exposure.
// Never deploy it publicly. It binds to 127.0.0.1 only and makes no outbound
// connections. Planted bugs are documented in answer-key.json.
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execute, GraphQLError } from './mini-graphql.mjs';
import { pathToFileURL } from 'node:url';


const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);
const fake = (p) => `${p}_FAKE_${randomBytes(10).toString('hex')}`;

function initialState() {
  return {
    users: [
      { id: 'u-401', email: 'admin@graphlab.test', password: randomBytes(12).toString('hex'), name: 'Lab Admin', role: 'ADMIN', apiToken: fake('gl') },
      { id: 'u-402', email: 'alice@graphlab.test', password: 'FAKE-alice-pass', name: 'Alice Example', role: 'AUTHOR', apiToken: fake('gl') },
      { id: 'u-403', email: 'bob@graphlab.test', password: 'FAKE-bob-pass', name: 'Bob Example', role: 'AUTHOR', apiToken: fake('gl') },
    ],
    posts: [
      { id: 7001, authorId: 'u-402', title: 'Hello from Alice', body: 'First post.', status: 'PUBLISHED' },
      { id: 7002, authorId: 'u-402', title: 'Draft: pricing ideas', body: 'Not public yet.', status: 'DRAFT' },
      { id: 7003, authorId: 'u-403', title: "Bob's notes", body: 'Published notes.', status: 'PUBLISHED' },
    ],
    invoices: [
      { id: 'inv_5001', ownerId: 'u-402', amount: 49, currency: 'EUR', status: 'PAID', billingAddress: '1 Example Street, Testville' },
      { id: 'inv_5002', ownerId: 'u-403', amount: 99, currency: 'EUR', status: 'DUE', billingAddress: '2 Sample Road, Testville' },
    ],
    sessions: {},
    failedLoginRequests: {},
    nextPostId: 7004,
  };
}

/* ---------- schema, for introspection ---------- */

const T = (name, kind = 'OBJECT') => ({ kind, name, ofType: null });
const NN = (t) => ({ kind: 'NON_NULL', name: null, ofType: t });
const L = (t) => ({ kind: 'LIST', name: null, ofType: t });
const arg = (name, type) => ({ name, type, defaultValue: null, description: null });
const field = (name, type, args = []) => ({ name, type, args, isDeprecated: false, deprecationReason: null, description: null });
const S = (n) => T(n, 'SCALAR');

const SCHEMA_TYPES = [
  { kind: 'OBJECT', name: 'Query', fields: [
    field('me', T('User')),
    field('user', T('User'), [arg('id', NN(S('ID')))]),
    field('post', T('Post'), [arg('id', NN(S('ID')))]),
    field('posts', L(T('Post'))),
    field('invoice', T('Invoice'), [arg('id', NN(S('ID')))]),
    field('myInvoices', L(T('Invoice'))),
    field('search', L(T('Post')), [arg('term', NN(S('String')))]),
  ] },
  { kind: 'OBJECT', name: 'Mutation', fields: [
    field('login', T('AuthPayload'), [arg('email', NN(S('String'))), arg('password', NN(S('String')))]),
    field('createPost', T('Post'), [arg('title', NN(S('String'))), arg('body', S('String'))]),
    field('updatePost', T('Post'), [arg('id', NN(S('ID'))), arg('title', S('String')), arg('status', T('PostStatus', 'ENUM'))]),
    field('deletePost', S('Boolean'), [arg('id', NN(S('ID')))]),
    field('setUserRole', T('User'), [arg('userId', NN(S('ID'))), arg('role', NN(T('Role', 'ENUM')))]),
  ] },
  { kind: 'OBJECT', name: 'User', fields: [field('id', NN(S('ID'))), field('name', S('String')), field('email', S('String')), field('role', T('Role', 'ENUM')), field('apiToken', S('String')), field('posts', L(T('Post')))] },
  { kind: 'OBJECT', name: 'Post', fields: [field('id', NN(S('ID'))), field('title', S('String')), field('body', S('String')), field('status', T('PostStatus', 'ENUM')), field('author', T('User'))] },
  { kind: 'OBJECT', name: 'Invoice', fields: [field('id', NN(S('ID'))), field('amount', S('Float')), field('currency', S('String')), field('status', S('String')), field('billingAddress', S('String')), field('owner', T('User'))] },
  { kind: 'OBJECT', name: 'AuthPayload', fields: [field('token', S('String')), field('user', T('User'))] },
  { kind: 'ENUM', name: 'Role', enumValues: ['ADMIN', 'AUTHOR', 'READER'].map((name) => ({ name })) },
  { kind: 'ENUM', name: 'PostStatus', enumValues: ['DRAFT', 'PUBLISHED'].map((name) => ({ name })) },
  ...['ID', 'String', 'Float', 'Boolean', 'Int'].map((name) => ({ kind: 'SCALAR', name })),
].map((t) => ({ __typename: '__Type', description: null, fields: null, enumValues: null, interfaces: [], inputFields: null, possibleTypes: null, ...t }));
const SCHEMA = { __typename: '__Schema', queryType: { name: 'Query' }, mutationType: { name: 'Mutation' }, subscriptionType: null, directives: [], types: SCHEMA_TYPES };

/* ---------- server ---------- */

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>GraphLab</title>
<style>body{font-family:system-ui;margin:2rem;max-width:44rem}.lab{background:#e9d5ff;padding:.5rem 1rem;border-radius:.5rem}</style></head>
<body><p class="lab"><b>GraphLab</b> is deliberately vulnerable. For local ScopeLace labs only; never deploy it publicly.</p>
<h1>GraphLab</h1>
<form id="login"><input name="email" placeholder="email" value="alice@graphlab.test"> <input name="password" type="password" placeholder="password"> <button>Log in</button></form>
<ul id="posts"></ul><pre id="out"></pre>
<script>
let token = '';
const out = (x) => (document.getElementById('out').textContent = JSON.stringify(x, null, 2));
const gql = (query, variables = {}) => fetch('/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) }, body: JSON.stringify({ query, variables }) }).then((r) => r.json());
gql('query Posts { posts { id title author { name } } }').then((r) => (document.getElementById('posts').innerHTML = (r.data?.posts ?? []).map((p) => '<li>' + p.title + ' by ' + p.author.name + '</li>').join('')));
document.getElementById('login').onsubmit = async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const r = await gql('mutation Login($email: String!, $password: String!) { login(email: $email, password: $password) { token user { id name } } }', { email: f.get('email'), password: f.get('password') });
  token = r.data?.login?.token || '';
  out(r);
};
</script></body></html>`;

export function createGraphLab() {
  let state = initialState();

  const userOf = (req) => {
    const auth = req.headers.authorization ?? '';
    const id = auth.startsWith('Bearer ') && state.sessions[auth.slice(7)];
    return id ? (state.users.find((u) => u.id === id) ?? null) : null;
  };
  const need = (ctx) => {
    if (!ctx.user) throw Object.assign(new GraphQLError('Not signed in'), { extensions: { code: 'UNAUTHENTICATED' } });
    return ctx.user;
  };
  const forbid = (msg) => Object.assign(new GraphQLError(msg), { extensions: { code: 'FORBIDDEN' } });

  /** The raw user record as a GraphQL object: every field resolves. */
  const userNode = (u) =>
    u && {
      __typename: 'User',
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      apiToken: u.apiToken,
      posts: () => state.posts.filter((p) => p.authorId === u.id && p.status === 'PUBLISHED').map(postNode),
    };
  /** The public profile: private fields only for yourself or an admin. */
  const publicUserNode = (u, ctx) => {
    const n = userNode(u);
    if (!n) return null;
    const mine = ctx.user && (ctx.user.id === u.id || ctx.user.role === 'ADMIN');
    return { ...n, email: mine ? u.email : null, apiToken: mine ? u.apiToken : null };
  };
  const postNode = (p) =>
    p && {
      __typename: 'Post',
      ...p,
      // PLANTED BUG GL-3 (field-level authorization): a post's author is the
      // raw user record, so email and apiToken leak through post { author { … } }
      // although user(id) hides them.
      author: () => userNode(state.users.find((u) => u.id === p.authorId)),
    };
  const invoiceNode = (i) => i && { __typename: 'Invoice', ...i, owner: () => userNode(state.users.find((u) => u.id === i.ownerId)) };

  const roots = (ctx) => ({
    query: {
      // PLANTED BUG GL-1 (exposure): introspection is on in "production".
      __schema: SCHEMA,
      __type: ({ name }) => SCHEMA_TYPES.find((t) => t.name === name) ?? null,
      me: () => publicUserNode(need(ctx), ctx),
      user: ({ id }) => publicUserNode(state.users.find((u) => u.id === String(id)), ctx),
      post: ({ id }) => {
        const p = state.posts.find((x) => x.id === Number(id));
        if (!p) return null;
        if (p.status !== 'PUBLISHED' && p.authorId !== ctx.user?.id) return null;
        return postNode(p);
      },
      posts: () => state.posts.filter((p) => p.status === 'PUBLISHED').map(postNode),
      invoice: ({ id }) => {
        need(ctx);
        // PLANTED BUG GL-2 (IDOR): any signed-in user reads any invoice by ID.
        return invoiceNode(state.invoices.find((i) => i.id === String(id)));
      },
      myInvoices: () => state.invoices.filter((i) => i.ownerId === need(ctx).id).map(invoiceNode),
      search: ({ term }) => {
        const t = String(term ?? '');
        if (/['"\\;]/.test(t)) {
          // PLANTED BUG GL-6 (verbose errors): the database error, query and
          // internal host come back to the client.
          throw Object.assign(new GraphQLError(`SQLITE_ERROR: near "${t.slice(0, 20)}": syntax error`), {
            extensions: { code: 'INTERNAL', query: `SELECT id, title FROM posts WHERE status = 'PUBLISHED' AND title LIKE '%${t.slice(0, 40)}%'`, server: 'db.graphlab.internal:5432', stack: 'at searchPosts (resolvers/post.js:88)' },
          });
        }
        return state.posts.filter((p) => p.status === 'PUBLISHED' && p.title.toLowerCase().includes(t.toLowerCase())).map(postNode);
      },
    },
    mutation: {
      login: ({ email, password }) => {
        // PLANTED BUG GL-5 (rate limit bypass): failed attempts are counted per
        // HTTP request, so aliases (a: login … b: login …) try many passwords at once.
        if ((state.failedLoginRequests[ctx.ip] ?? 0) >= 5) throw new GraphQLError('Too many failed attempts, wait a minute');
        const u = state.users.find((x) => x.email === email && x.password === password);
        if (!u) {
          ctx.loginFailed = true;
          throw new GraphQLError('Invalid email or password');
        }
        const token = randomBytes(18).toString('hex');
        state.sessions[token] = u.id;
        return { __typename: 'AuthPayload', token, user: publicUserNode(u, { user: u }) };
      },
      createPost: ({ title, body }) => {
        const u = need(ctx);
        if (!title) throw new GraphQLError('title is required');
        const p = { id: state.nextPostId++, authorId: u.id, title: String(title).slice(0, 200), body: String(body ?? '').slice(0, 2000), status: 'DRAFT' };
        state.posts.push(p);
        return postNode(p);
      },
      updatePost: ({ id, title, status }) => {
        const u = need(ctx);
        const p = state.posts.find((x) => x.id === Number(id));
        if (!p) throw new GraphQLError('No such post');
        if (p.authorId !== u.id && u.role !== 'ADMIN') throw forbid('Only the author can edit this post');
        if (title) p.title = String(title).slice(0, 200);
        if (status === 'DRAFT' || status === 'PUBLISHED') p.status = status;
        return postNode(p);
      },
      deletePost: ({ id }) => {
        const u = need(ctx);
        const p = state.posts.find((x) => x.id === Number(id));
        if (!p) return false;
        if (p.authorId !== u.id && u.role !== 'ADMIN') throw forbid('Only the author can delete this post');
        state.posts = state.posts.filter((x) => x !== p);
        return true;
      },
      setUserRole: ({ userId, role }) => {
        need(ctx);
        // PLANTED BUG GL-4 (missing authorization on a mutation): any signed-in
        // user can change any role, including their own to ADMIN.
        const u = state.users.find((x) => x.id === String(userId));
        if (!u) throw new GraphQLError('No such user');
        if (!['ADMIN', 'AUTHOR', 'READER'].includes(role)) throw new GraphQLError('Unknown role');
        u.role = role;
        return publicUserNode(u, ctx);
      },
    },
  });

  return createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
      if (raw.length > 200_000) req.destroy();
    });
    req.on('end', async () => {
      // A malformed target ("//", "http://" with no host…) is answered 400; scanners send these.
      let url;
      try {
        url = new URL(req.url ?? '/', 'http://graphlab.local');
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end('{"error":"bad request target"}');
        return;
      }
      const send = (status, body) => {
        res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(body));
      };
      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(PAGE);
      }
      if (req.method === 'POST' && url.pathname === '/api/__lab/reset') {
        state = initialState();
        return send(200, { reset: true });
      }
      if (url.pathname !== '/graphql' || req.method !== 'POST') return send(404, { error: 'not found' });
      let body;
      try {
        body = JSON.parse(raw || '{}');
      } catch {
        return send(400, { errors: [{ message: 'Body must be JSON' }] });
      }
      const ctx = { user: userOf(req), ip: req.socket.remoteAddress ?? 'local', loginFailed: false };
      const result = await execute(body, roots(ctx), ctx);
      if (ctx.loginFailed) state.failedLoginRequests[ctx.ip] = (state.failedLoginRequests[ctx.ip] ?? 0) + 1;
      return send(200, result);
    });
  });
}

const isMain = import.meta.url === pathToFileURL(process.argv[1] ?? '').href;
if (isMain) {
  // Deliberately vulnerable and hit by scanners: an unexpected error is logged and the lab keeps answering.
  process.on('uncaughtException', (e) => console.error(`lab error (still running): ${e?.message ?? e}`));
  process.on('unhandledRejection', (e) => console.error(`lab error (still running): ${e?.message ?? e}`));
  const host = process.env.GRAPHLAB_HOST ?? '127.0.0.1';
  const port = Number(process.env.GRAPHLAB_PORT ?? 4300);
  if (!LOOPBACK.has(host)) {
    console.error('GraphLab only listens on loopback. Refusing', host);
    process.exit(1);
  }
  createGraphLab().listen(port, host, () => console.log(`GraphLab (deliberately vulnerable) on http://${host}:${port}`));
}

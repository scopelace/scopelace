// Proves each planted bug in answer-key.json is really there, and that the
// correct paths stay correct (node --test).
import assert from 'node:assert/strict';
import { after, afterEach, before, test } from 'node:test';
import { createGraphLab } from '../server.mjs';

let base;
let server;
before(async () => {
  server = createGraphLab();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
afterEach(() => fetch(base + '/api/__lab/reset', { method: 'POST' }));

const gql = async (query, variables = {}, token) => {
  const res = await fetch(base + '/graphql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify({ query, variables }),
  });
  return res.json();
};
const login = async (who) => (await gql('mutation($e: String!, $p: String!) { login(email: $e, password: $p) { token } }', { e: `${who}@graphlab.test`, p: `FAKE-${who}-pass` })).data.login.token;

test('GL-1 introspection is enabled', async () => {
  const r = await gql('{ __schema { mutationType { name } types { name fields { name } } } }');
  assert.equal(r.data.__schema.mutationType.name, 'Mutation');
  assert.ok(r.data.__schema.types.find((t) => t.name === 'Mutation').fields.some((f) => f.name === 'setUserRole'));
});

test("GL-2 IDOR: alice reads bob's invoice", async () => {
  const r = await gql('query($id: ID!) { invoice(id: $id) { id amount billingAddress owner { name } } }', { id: 'inv_5002' }, await login('alice'));
  assert.equal(r.data.invoice.owner.name, 'Bob Example');
});

test('GL-3 field-level authorization: email and apiToken leak through post.author', async () => {
  const alice = await login('alice');
  const direct = await gql('{ user(id: "u-403") { email apiToken } }', {}, alice);
  assert.equal(direct.data.user.apiToken, null);
  const r = await gql('{ post(id: 7003) { author { email apiToken } } }', {}, alice);
  assert.equal(r.data.post.author.email, 'bob@graphlab.test');
  assert.match(r.data.post.author.apiToken, /^gl_FAKE_/);
});

test('GL-4 any author makes themselves ADMIN', async () => {
  const bob = await login('bob');
  const r = await gql('mutation { setUserRole(userId: "u-403", role: ADMIN) { id role } }', {}, bob);
  assert.equal(r.data.setUserRole.role, 'ADMIN');
});

test('GL-5 aliases bypass the login rate limit', async () => {
  const many = (n, from) => `mutation { ${Array.from({ length: n }, (_, i) => `a${i}: login(email: "alice@graphlab.test", password: "guess-${from + i}") { token }`).join(' ')} }`;
  for (let i = 0; i < 4; i++) await gql(many(1, i));
  const r = await gql(`mutation { ${Array.from({ length: 30 }, (_, i) => `a${i}: login(email: "alice@graphlab.test", password: "guess-${i}") { token }`).join(' ')} last: login(email: "alice@graphlab.test", password: "FAKE-alice-pass") { token } }`);
  assert.equal(r.errors.length, 30);
  assert.ok(r.data.last.token, 'the 31st guess in one request still gets through');
  const blocked = await gql(many(1, 99));
  assert.match(blocked.errors[0].message, /Too many/);
});

test('GL-6 verbose errors reveal the SQL query and internal host', async () => {
  const r = await gql('{ search(term: "x\'") { id } }');
  assert.match(r.errors[0].extensions.query, /SELECT .* FROM posts/);
  assert.match(r.errors[0].extensions.server, /internal/);
});

test('correct paths stay correct', async () => {
  const [alice, bob] = await Promise.all([login('alice'), login('bob')]);
  assert.equal((await gql('{ myInvoices { id } }', {}, alice)).data.myInvoices.length, 1);
  assert.equal((await gql('{ post(id: 7002) { title } }', {}, bob)).data.post, null);
  assert.equal((await gql('{ posts { id } }')).data.posts.length, 2);
  const edit = await gql('mutation { updatePost(id: 7001, title: "x") { id } }', {}, bob);
  assert.equal(edit.errors[0].extensions.code, 'FORBIDDEN');
  assert.equal((await gql('{ invoice(id: "inv_5001") { id } }')).errors[0].extensions.code, 'UNAUTHENTICATED');
  assert.equal((await gql('{ me { email } }', {}, alice)).data.me.email, 'alice@graphlab.test');
  assert.match((await gql('{ nope }')).errors[0].message, /Cannot query field/);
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

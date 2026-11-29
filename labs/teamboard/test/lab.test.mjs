// Proves each planted bug in answer-key.json is really there, and that the
// correct paths stay correct (node --test).
import assert from 'node:assert/strict';
import { after, afterEach, before, test } from 'node:test';
import { createTeamBoard } from '../server.mjs';

let base;
let server;
before(async () => {
  server = createTeamBoard();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
afterEach(() => call('POST', '/api/__lab/reset'));

const call = async (method, path, body, token) => {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    ...(body && { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  let parsed = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    /* CSV */
  }
  return { status: res.status, body: parsed, type: res.headers.get('content-type') };
};
const login = async (who) => (await call('POST', '/api/login', { email: `${who}@teamboard.test`, password: `FAKE-${who}-pass` })).body.token;

test('TB-1 cross-tenant IDOR: carol (Globex) reads an Acme salary task through her own workspace', async () => {
  const carol = await login('carol');
  assert.equal((await call('GET', '/api/workspaces/ws-101/tasks/5002', null, carol)).status, 404);
  const r = await call('GET', '/api/workspaces/ws-102/tasks/5002', null, carol);
  assert.equal(r.status, 200);
  assert.match(r.body.title, /salary/i);
});

test('TB-2 a viewer removes a member', async () => {
  const dave = await login('dave');
  const r = await call('DELETE', '/api/workspaces/ws-101/members/u-202', null, dave);
  assert.equal(r.status, 200);
});

test('TB-3 a viewer edits a task', async () => {
  const dave = await login('dave');
  assert.equal((await call('POST', '/api/workspaces/ws-101/tasks', { projectId: 'p-311', title: 'x' }, dave)).status, 403);
  const r = await call('PATCH', '/api/tasks/5001', { status: 'done' }, dave);
  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'done');
});

test('TB-4 a member invites an owner and the invite works', async () => {
  const bob = await login('bob');
  const inv = await call('POST', '/api/workspaces/ws-101/invites', { email: 'carol@teamboard.test', role: 'owner' }, bob);
  assert.equal(inv.status, 201);
  const carol = await login('carol');
  const r = await call('POST', `/api/invites/${inv.body.code}/accept`, null, carol);
  assert.deepEqual(r.body, { workspaceId: 'ws-101', role: 'owner' });
});

test('TB-5 any user sees another company\'s user API key', async () => {
  const carol = await login('carol');
  const r = await call('GET', '/api/users/u-201', null, carol);
  assert.equal(r.status, 200);
  assert.match(r.body.apiKey, /^tb_FAKE_/);
});

test('TB-6 CSV export without login', async () => {
  assert.equal((await call('GET', '/api/workspaces/ws-101/export')).status, 401);
  const r = await call('GET', '/api/workspaces/ws-101/export?format=csv');
  assert.equal(r.status, 200);
  assert.match(r.type, /text\/csv/);
  assert.match(r.body, /salary/i);
});

test('correct paths stay correct', async () => {
  const [alice, bob, carol, dave] = await Promise.all(['alice', 'bob', 'carol', 'dave'].map(login));
  assert.equal((await call('GET', '/api/workspaces/ws-101/tasks')).status, 401);
  assert.equal((await call('GET', '/api/workspaces/ws-101/tasks', null, carol)).status, 404);
  assert.equal((await call('GET', '/api/workspaces/ws-101/export', null, bob)).status, 403);
  assert.equal((await call('GET', '/api/workspaces/ws-101/export', null, alice)).status, 200);
  assert.equal((await call('PUT', '/api/workspaces/ws-101/settings', { name: 'x' }, bob)).status, 403);
  assert.equal((await call('PATCH', '/api/tasks/5001', { status: 'done' }, carol)).status, 404);
  assert.equal((await call('GET', '/api/workspaces', null, dave)).body.length, 1);
  assert.equal((await call('POST', '/api/login', { email: 'alice@teamboard.test', password: 'wrong' })).status, 401);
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

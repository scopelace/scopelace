// Proves each planted bug in answer-key.json is really there, and that the
// correct paths stay correct (node --test).
import assert from 'node:assert/strict';
import { after, afterEach, before, test } from 'node:test';
import { createFileHub } from '../server.mjs';

let base;
let server;
before(async () => {
  server = createFileHub();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
afterEach(() => fetch(base + '/api/__lab/reset', { method: 'POST' }));

const call = async (method, path, body, token) => {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, ...(body && { body: JSON.stringify(body) }) });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  return { status: res.status, body: json, text, type: res.headers.get('content-type'), nosniff: res.headers.get('x-content-type-options') };
};
const login = async (who) => (await call('POST', '/api/login', { email: `${who}@filehub.test`, password: `FAKE-${who}-pass` })).body.token;

test('FH-1 path traversal reads outside the user folder', async () => {
  const alice = await login('alice');
  assert.equal((await call('GET', '/api/files/download?name=report.pdf', null, alice)).status, 200);
  const r = await call('GET', '/api/files/download?name=../../config/app.env', null, alice);
  assert.equal(r.status, 200);
  assert.match(r.text, /DB_PASSWORD=FAKE/);
  assert.match((await call('GET', '/api/files/download?name=../f-702/contract.txt', null, alice)).text, /contract/);
});

test('FH-2 an uploaded "png" is served as HTML from the app origin', async () => {
  const bob = await login('bob');
  const up = await call('POST', '/api/files', { name: 'cute.png', contentType: 'text/html', dataBase64: Buffer.from('<script>alert(document.domain)</script>').toString('base64') }, bob);
  assert.equal(up.status, 201);
  const r = await call('GET', `/api/files/${up.body.id}/content`, null, bob);
  assert.match(r.type, /text\/html/);
  assert.equal(r.nosniff, null);
  assert.match(r.text, /<script>/);
});

test('FH-3 share links are the file ID in base64', async () => {
  const bob = await login('bob');
  const r = await call('GET', `/s/${Buffer.from('share:file_8101').toString('base64')}`, null, bob);
  assert.equal(r.status, 200);
  assert.match(r.text, /Alice/);
});

test('FH-4 anyone can delete anyone else\'s file', async () => {
  const bob = await login('bob');
  assert.equal((await call('GET', '/api/files/file_8101', null, bob)).status, 404);
  assert.equal((await call('DELETE', '/api/files/file_8101', null, bob)).status, 200);
  assert.equal((await call('GET', '/api/files', null, await login('alice'))).body.length, 1);
});

test('FH-5 signed links can be extended by editing exp', async () => {
  const alice = await login('alice');
  const { url } = (await call('POST', '/api/files/file_8101/signed-url', null, alice)).body;
  const expired = url.replace(/exp=\d+/, 'exp=1000');
  assert.equal((await call('GET', expired)).status, 403);
  const forever = url.replace(/exp=\d+/, 'exp=9999999999');
  assert.equal((await call('GET', forever)).status, 200);
});

test('FH-6 the quota trusts the declared size', async () => {
  const bob = await login('bob');
  const big = Buffer.alloc(100 * 1024, 65).toString('base64');
  assert.equal((await call('POST', '/api/files', { name: 'big.txt', contentType: 'text/plain', dataBase64: big }, bob)).status, 413);
  assert.equal((await call('POST', '/api/files', { name: 'big.txt', contentType: 'text/plain', dataBase64: big, size: 1 }, bob)).status, 201);
});

test('correct paths stay correct', async () => {
  const [alice, bob] = await Promise.all([login('alice'), login('bob')]);
  assert.equal((await call('GET', '/api/files/file_8103/content', null, alice)).status, 404);
  assert.equal((await call('POST', '/api/files', { name: 'x.html', dataBase64: '' }, bob)).status, 400);
  assert.equal((await call('GET', '/api/signed/file_8101?exp=9999999999&sig=wrong')).status, 403);
  assert.equal((await call('GET', '/api/files')).status, 401);
  assert.equal((await call('GET', '/api/files', null, alice)).body.length, 2);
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

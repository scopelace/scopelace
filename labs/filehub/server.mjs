// FileHub: a DELIBERATELY VULNERABLE file sharing app for ScopeLace labs.
// Theme: file handling. Every file lives in memory (a small virtual disk);
// nothing is ever read from or written to the real file system.
// Never deploy it publicly. It binds to 127.0.0.1 only and makes no outbound
// connections. Planted bugs are documented in answer-key.json.
import { createHmac, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { posix } from 'node:path';
import { pathToFileURL } from 'node:url';


const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);
const LAB_KEY = 'FAKE-filehub-signing-key-EXAMPLE';
const QUOTA = 64 * 1024;
const ALLOWED = ['.png', '.jpg', '.pdf', '.txt'];
const b64 = (s) => Buffer.from(s).toString('base64');

function initialState() {
  const file = (id, owner, name, contentType, text) => ({ id, owner, name, contentType, data: Buffer.from(text), size: Buffer.byteLength(text), at: new Date().toISOString() });
  return {
    users: [
      { id: 'f-701', email: 'alice@filehub.test', password: 'FAKE-alice-pass', name: 'Alice Example', dir: '/srv/files/f-701' },
      { id: 'f-702', email: 'bob@filehub.test', password: 'FAKE-bob-pass', name: 'Bob Example', dir: '/srv/files/f-702' },
    ],
    files: [
      file('file_8101', 'f-701', 'report.pdf', 'application/pdf', '%PDF-1.4 FAKE quarterly report for Alice'),
      file('file_8102', 'f-701', 'avatar.png', 'image/png', 'FAKE-PNG-BYTES'),
      file('file_8103', 'f-702', 'contract.txt', 'text/plain', "Bob's FAKE contract: salary 1234 EXAMPLE"),
    ],
    /** The virtual disk outside users' folders: what path traversal can reach. */
    system: {
      '/srv/config/app.env': 'DB_PASSWORD=FAKE-EXAMPLE-db-pass\nSIGNING_KEY=FAKE-EXAMPLE-key\n',
      '/etc/passwd': 'root:x:0:0:FAKE EXAMPLE:/root:/bin/sh\n',
    },
    sessions: {},
    nextFile: 8104,
  };
}

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>FileHub</title>
<style>body{font-family:system-ui;margin:2rem;max-width:44rem}.lab{background:#fed7aa;padding:.5rem 1rem;border-radius:.5rem}</style></head>
<body><p class="lab"><b>FileHub</b> is deliberately vulnerable. Files live in memory only. For local ScopeLace labs only; never deploy it publicly.</p>
<h1>FileHub</h1>
<form id="login"><input name="email" placeholder="email" value="alice@filehub.test"> <input name="password" type="password" placeholder="password"> <button>Log in</button></form>
<pre id="out"></pre>
<script>
let token = '';
const out = (x) => (document.getElementById('out').textContent = JSON.stringify(x, null, 2));
const api = (p, o = {}) => fetch(p, { ...o, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) } }).then(async (r) => (r.headers.get('content-type') || '').includes('json') ? r.json() : { status: r.status, text: await r.text() });
document.getElementById('login').onsubmit = async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const r = await api('/api/login', { method: 'POST', body: JSON.stringify({ email: f.get('email'), password: f.get('password') }) });
  token = r.token || '';
  out(r);
};
</script></body></html>`;

export function createFileHub() {
  let state = initialState();
  const userFrom = (req) => {
    const auth = req.headers.authorization ?? '';
    const id = auth.startsWith('Bearer ') && state.sessions[auth.slice(7)];
    return id ? (state.users.find((u) => u.id === id) ?? null) : null;
  };
  const meta = ({ data: _d, ...f }) => f;
  const used = (u) => state.files.filter((f) => f.owner === u.id).reduce((a, f) => a + f.size, 0);
  const sign = (id) => createHmac('sha256', LAB_KEY).update(id).digest('hex').slice(0, 32);

  return createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
      if (raw.length > 512 * 1024) req.destroy();
    });
    req.on('end', () => {
      // A malformed target ("//", "http://" with no host…) is answered 400; scanners send these.
      let url;
      try {
        url = new URL(req.url ?? '/', 'http://filehub.local');
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end('{"error":"bad request target"}');
        return;
      }
      const send = (status, body) => {
        res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(body));
      };
      const sendFile = (f, disposition = 'inline') => {
        // PLANTED BUG FH-2 (content type chosen by the uploader): the file is
        // served with whatever type the upload claimed, inline, without
        // nosniff, from the app's own origin. "x.png" sent as text/html runs.
        res.writeHead(200, { 'Content-Type': f.contentType, 'Content-Disposition': `${disposition}; filename="${f.name.replace(/"/g, '')}"`, 'Cache-Control': 'no-store' });
        res.end(f.data);
      };
      let body = {};
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {
        return send(400, { error: 'invalid JSON' });
      }
      const p = url.pathname;
      const m = req.method;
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
        return send(200, { token, user: { id: u.id, name: u.name, email: u.email } });
      }
      if (m === 'POST' && p === '/api/__lab/reset') {
        state = initialState();
        return send(200, { reset: true });
      }
      // Public share links.
      if ((r = /^\/s\/([A-Za-z0-9+/=_-]+)$/.exec(p)) && m === 'GET') {
        // PLANTED BUG FH-3 (guessable share links): the token is just
        // "share:<file ID>" in base64, so anyone can make a link to any file.
        const id = Buffer.from(r[1], 'base64').toString().replace(/^share:/, '');
        const f = state.files.find((x) => x.id === id);
        return f ? sendFile(f, 'attachment') : send(404, { error: 'no such link' });
      }
      if ((r = /^\/api\/signed\/(file_\d+)$/.exec(p)) && m === 'GET') {
        const exp = Number(url.searchParams.get('exp'));
        // PLANTED BUG FH-5 (expiry not signed): the signature covers the file
        // ID only, so changing "exp" keeps an expired link valid forever.
        if (url.searchParams.get('sig') !== sign(r[1])) return send(403, { error: 'bad signature' });
        if (!Number.isFinite(exp) || exp < Date.now() / 1000) return send(403, { error: 'link expired' });
        const f = state.files.find((x) => x.id === r[1]);
        return f ? sendFile(f, 'attachment') : send(404, { error: 'no such file' });
      }

      const user = userFrom(req);
      if (!user) return send(401, { error: 'login required' });

      if (m === 'GET' && p === '/api/me') return send(200, { id: user.id, name: user.name, email: user.email });
      if (m === 'GET' && p === '/api/quota') return send(200, { used: used(user), limit: QUOTA });
      if (m === 'GET' && p === '/api/files') return send(200, state.files.filter((f) => f.owner === user.id).map(meta));
      if (m === 'POST' && p === '/api/files') {
        const name = String(body.name ?? '');
        const ext = posix.extname(name).toLowerCase();
        if (!ALLOWED.includes(ext)) return send(400, { error: `only ${ALLOWED.join(', ')} files` });
        const data = Buffer.from(String(body.dataBase64 ?? ''), 'base64');
        // PLANTED BUG FH-6 (quota trusts the client): the declared "size" is
        // checked against the quota, not the bytes actually sent.
        const declared = Number(body.size ?? data.length);
        if (!Number.isFinite(declared) || used(user) + declared > QUOTA) return send(413, { error: 'quota exceeded' });
        const f = { id: `file_${state.nextFile++}`, owner: user.id, name: posix.basename(name), contentType: String(body.contentType ?? 'application/octet-stream'), data, size: declared, at: new Date().toISOString() };
        state.files.push(f);
        return send(201, meta(f));
      }
      if (m === 'GET' && p === '/api/files/download') {
        // PLANTED BUG FH-1 (path traversal): the name is joined to the user's
        // folder and normalised, but never checked to stay inside it.
        const path = posix.normalize(posix.join(user.dir, String(url.searchParams.get('name') ?? '')));
        const own = state.files.find((f) => `${state.users.find((u) => u.id === f.owner)?.dir}/${f.name}` === path);
        if (own) return sendFile(own, 'attachment');
        if (path in state.system) {
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
          return res.end(state.system[path]);
        }
        return send(404, { error: 'no such file' });
      }
      if ((r = /^\/api\/files\/(file_\d+)(\/content|\/share|\/signed-url)?$/.exec(p))) {
        const f = state.files.find((x) => x.id === r[1]);
        if (!f) return send(404, { error: 'no such file' });
        if (m === 'DELETE' && !r[2]) {
          // PLANTED BUG FH-4 (IDOR): any signed-in user can delete any file.
          state.files = state.files.filter((x) => x !== f);
          return send(200, { deleted: f.id });
        }
        if (f.owner !== user.id) return send(404, { error: 'no such file' });
        if (m === 'GET' && !r[2]) return send(200, meta(f));
        if (m === 'GET' && r[2] === '/content') return sendFile(f);
        if (m === 'POST' && r[2] === '/share') return send(201, { url: `/s/${b64(`share:${f.id}`)}` });
        if (m === 'POST' && r[2] === '/signed-url') {
          const exp = Math.floor(Date.now() / 1000) + 60;
          return send(201, { url: `/api/signed/${f.id}?exp=${exp}&sig=${sign(f.id)}`, expires: exp });
        }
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
  const host = process.env.FILEHUB_HOST ?? '127.0.0.1';
  const port = Number(process.env.FILEHUB_PORT ?? 4500);
  if (!LOOPBACK.has(host)) {
    console.error('FileHub only listens on loopback. Refusing', host);
    process.exit(1);
  }
  createFileHub().listen(port, host, () => console.log(`FileHub (deliberately vulnerable, in-memory files) on http://${host}:${port}`));
}

// TeamBoard: a DELIBERATELY VULNERABLE team task board for ScopeLace labs.
// Theme: access control. Two companies (workspaces) share one app; each user
// has a role per workspace: owner > admin > member > viewer.
// Never deploy it publicly. It binds to 127.0.0.1 only and makes no outbound
// connections. Planted bugs are documented in answer-key.json.
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';


const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);
const RANK = { viewer: 0, member: 1, admin: 2, owner: 3 };
const fakeKey = () => `tb_FAKE_${randomBytes(10).toString('hex')}`;

function initialState() {
  const users = [
    { id: 'u-201', email: 'alice@teamboard.test', password: 'FAKE-alice-pass', name: 'Alice Example', apiKey: fakeKey() },
    { id: 'u-202', email: 'bob@teamboard.test', password: 'FAKE-bob-pass', name: 'Bob Example', apiKey: fakeKey() },
    { id: 'u-203', email: 'dave@teamboard.test', password: 'FAKE-dave-pass', name: 'Dave Example', apiKey: fakeKey() },
    { id: 'u-301', email: 'carol@teamboard.test', password: 'FAKE-carol-pass', name: 'Carol Example', apiKey: fakeKey() },
  ];
  return {
    users,
    workspaces: [
      { id: 'ws-101', name: 'Acme (example)', plan: 'team', members: { 'u-201': 'owner', 'u-202': 'member', 'u-203': 'viewer' } },
      { id: 'ws-102', name: 'Globex (example)', plan: 'free', members: { 'u-301': 'owner' } },
    ],
    projects: [
      { id: 'p-311', workspaceId: 'ws-101', name: 'Website relaunch' },
      { id: 'p-312', workspaceId: 'ws-101', name: 'Salary review (confidential)' },
      { id: 'p-321', workspaceId: 'ws-102', name: 'Onboarding' },
    ],
    tasks: [
      { id: 5001, projectId: 'p-311', workspaceId: 'ws-101', title: 'New landing page', status: 'doing', assignee: 'u-202' },
      { id: 5002, projectId: 'p-312', workspaceId: 'ws-101', title: 'Draft salary bands for 2027', status: 'todo', assignee: 'u-201' },
      { id: 5003, projectId: 'p-311', workspaceId: 'ws-101', title: 'Fix footer links', status: 'todo', assignee: 'u-203' },
      { id: 6001, projectId: 'p-321', workspaceId: 'ws-102', title: 'Write welcome email', status: 'todo', assignee: 'u-301' },
    ],
    invites: [],
    sessions: {},
    nextTaskId: 6002,
  };
}

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>TeamBoard</title>
<style>body{font-family:system-ui;margin:2rem;max-width:44rem}.lab{background:#bfdbfe;padding:.5rem 1rem;border-radius:.5rem}</style></head>
<body><p class="lab"><b>TeamBoard</b> is deliberately vulnerable. For local ScopeLace labs only; never deploy it publicly.</p>
<h1>TeamBoard</h1>
<form id="login"><input name="email" placeholder="email" value="alice@teamboard.test"> <input name="password" type="password" placeholder="password"> <button>Log in</button></form>
<ul id="ws"></ul><pre id="out"></pre>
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
  if (token) api('/api/workspaces').then((ws) => (document.getElementById('ws').innerHTML = ws.map((w) => '<li>' + w.name + ' (' + w.role + ')</li>').join('')));
};
</script></body></html>`;

export function createTeamBoard() {
  let state = initialState();

  const userFrom = (req) => {
    const auth = req.headers.authorization ?? '';
    const sid = auth.startsWith('Bearer ') ? auth.slice(7) : /(?:^|;\s*)tb_session=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
    const id = sid && state.sessions[sid];
    return id ? (state.users.find((u) => u.id === id) ?? null) : null;
  };
  const roleIn = (user, wsId) => state.workspaces.find((w) => w.id === wsId)?.members[user.id] ?? null;
  const publicUser = ({ password: _p, apiKey: _k, ...u }) => u;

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
        url = new URL(req.url ?? '/', 'http://teamboard.local');
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end('{"error":"bad request target"}');
        return;
      }
      const send = (status, body, headers = {}) => {
        res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
        res.end(typeof body === 'string' ? body : JSON.stringify(body));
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
      /** Membership with at least `min` role in the workspace, else 403/404. */
      const need = (wsId, min) => {
        const ws = state.workspaces.find((w) => w.id === wsId);
        if (!ws) return (send(404, { error: 'no such workspace' }), null);
        const role = ws.members[user.id];
        if (!role) return (send(404, { error: 'no such workspace' }), null);
        if (RANK[role] < RANK[min]) return (send(403, { error: `${min} role required` }), null);
        return { ws, role };
      };
      let r;

      if (m === 'GET' && p === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(PAGE);
      }
      if (m === 'POST' && p === '/api/login') {
        const u = state.users.find((x) => x.email === body.email && x.password === body.password);
        if (!u) return send(401, { error: 'invalid credentials' });
        const sid = randomBytes(18).toString('hex');
        state.sessions[sid] = u.id;
        return send(200, { token: sid, user: publicUser(u) }, { 'Set-Cookie': `tb_session=${sid}; Path=/; HttpOnly; SameSite=Lax` });
      }
      if (m === 'POST' && p === '/api/logout') {
        if (needUser()) return;
        const sid = (req.headers.authorization ?? '').slice(7);
        delete state.sessions[sid];
        return send(200, { ok: true });
      }
      if (m === 'GET' && p === '/api/me') {
        if (needUser()) return;
        return send(200, { ...publicUser(user), apiKey: user.apiKey });
      }
      if ((r = /^\/api\/users\/(u-\d+)$/.exec(p)) && m === 'GET') {
        if (needUser()) return;
        const u = state.users.find((x) => x.id === r[1]);
        if (!u) return send(404, { error: 'no such user' });
        // PLANTED BUG TB-5 (excessive data exposure): any signed-in user gets
        // any other user's email and API key, across workspaces.
        return send(200, { ...publicUser(u), apiKey: u.apiKey });
      }
      if (m === 'GET' && p === '/api/workspaces') {
        if (needUser()) return;
        return send(200, state.workspaces.filter((w) => w.members[user.id]).map((w) => ({ id: w.id, name: w.name, plan: w.plan, role: w.members[user.id] })));
      }
      if ((r = /^\/api\/workspaces\/([\w-]+)\/projects$/.exec(p)) && m === 'GET') {
        if (needUser() || !need(r[1], 'viewer')) return;
        return send(200, state.projects.filter((x) => x.workspaceId === r[1]));
      }
      if ((r = /^\/api\/workspaces\/([\w-]+)\/tasks$/.exec(p))) {
        if (needUser()) return;
        if (m === 'GET') {
          if (!need(r[1], 'viewer')) return;
          return send(200, state.tasks.filter((t) => t.workspaceId === r[1]));
        }
        if (m === 'POST') {
          if (!need(r[1], 'member')) return;
          const project = state.projects.find((x) => x.id === body.projectId && x.workspaceId === r[1]);
          if (!project || typeof body.title !== 'string' || !body.title) return send(400, { error: 'projectId and title required' });
          const t = { id: state.nextTaskId++, projectId: project.id, workspaceId: r[1], title: body.title.slice(0, 200), status: 'todo', assignee: user.id };
          state.tasks.push(t);
          return send(201, t);
        }
      }
      if ((r = /^\/api\/workspaces\/([\w-]+)\/tasks\/(\d+)$/.exec(p))) {
        if (needUser() || !need(r[1], m === 'GET' ? 'viewer' : 'member')) return;
        // PLANTED BUG TB-1 (cross-tenant IDOR/BOLA): membership is checked for
        // the workspace in the path, but the task is looked up by ID alone.
        const t = state.tasks.find((x) => x.id === Number(r[2]));
        if (!t) return send(404, { error: 'no such task' });
        if (m === 'GET') return send(200, t);
        if (m === 'DELETE') {
          state.tasks = state.tasks.filter((x) => x !== t);
          return send(200, { deleted: t.id });
        }
      }
      if ((r = /^\/api\/tasks\/(\d+)$/.exec(p)) && m === 'PATCH') {
        if (needUser()) return;
        const t = state.tasks.find((x) => x.id === Number(r[1]));
        if (!t || !roleIn(user, t.workspaceId)) return send(404, { error: 'no such task' });
        // PLANTED BUG TB-3 (missing role check): any member, including a
        // read-only viewer, can change a task.
        for (const k of ['title', 'status', 'assignee']) if (typeof body[k] === 'string') t[k] = body[k].slice(0, 200);
        return send(200, t);
      }
      if ((r = /^\/api\/workspaces\/([\w-]+)\/members$/.exec(p)) && m === 'GET') {
        if (needUser()) return;
        const ok = need(r[1], 'viewer');
        if (!ok) return;
        return send(200, Object.entries(ok.ws.members).map(([id, role]) => ({ ...publicUser(state.users.find((u) => u.id === id)), role })));
      }
      if ((r = /^\/api\/workspaces\/([\w-]+)\/members\/(u-\d+)$/.exec(p)) && m === 'DELETE') {
        if (needUser()) return;
        // PLANTED BUG TB-2 (broken function-level authorization): removing a
        // member should need admin, but any member (even a viewer) may do it.
        const ok = need(r[1], 'viewer');
        if (!ok) return;
        if (ok.ws.members[r[2]] === 'owner') return send(400, { error: 'the owner cannot be removed' });
        if (!ok.ws.members[r[2]]) return send(404, { error: 'not a member' });
        delete ok.ws.members[r[2]];
        return send(200, { removed: r[2] });
      }
      if ((r = /^\/api\/workspaces\/([\w-]+)\/invites$/.exec(p)) && m === 'POST') {
        if (needUser()) return;
        const ok = need(r[1], 'member');
        if (!ok) return;
        const role = body.role ?? 'member';
        if (!(role in RANK)) return send(400, { error: 'unknown role' });
        // PLANTED BUG TB-4 (privilege escalation): the invited role is not
        // capped at the inviter's own role, so a member can invite an admin or owner.
        const invite = { code: randomBytes(8).toString('hex'), workspaceId: r[1], email: String(body.email ?? ''), role, by: user.id };
        state.invites.push(invite);
        return send(201, invite);
      }
      if ((r = /^\/api\/invites\/([0-9a-f]+)\/accept$/.exec(p)) && m === 'POST') {
        if (needUser()) return;
        const inv = state.invites.find((i) => i.code === r[1]);
        if (!inv || inv.email !== user.email) return send(404, { error: 'no such invite' });
        state.workspaces.find((w) => w.id === inv.workspaceId).members[user.id] = inv.role;
        state.invites = state.invites.filter((i) => i !== inv);
        return send(200, { workspaceId: inv.workspaceId, role: inv.role });
      }
      if ((r = /^\/api\/workspaces\/([\w-]+)\/settings$/.exec(p)) && m === 'PUT') {
        if (needUser()) return;
        const ok = need(r[1], 'admin');
        if (!ok) return;
        if (typeof body.name === 'string') ok.ws.name = body.name.slice(0, 80);
        return send(200, { id: ok.ws.id, name: ok.ws.name, plan: ok.ws.plan });
      }
      if ((r = /^\/api\/workspaces\/([\w-]+)\/export$/.exec(p)) && m === 'GET') {
        const ws = state.workspaces.find((w) => w.id === r[1]);
        if (!ws) return send(404, { error: 'no such workspace' });
        // PLANTED BUG TB-6 (missing authentication on an alternate format):
        // the JSON export checks the admin role, the CSV export checks nothing.
        if (url.searchParams.get('format') === 'csv') {
          const rows = state.tasks.filter((t) => t.workspaceId === ws.id).map((t) => `${t.id},${JSON.stringify(t.title)},${t.status},${t.assignee}`);
          res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store' });
          return res.end(['id,title,status,assignee', ...rows].join('\n'));
        }
        if (needUser() || !need(r[1], 'admin')) return;
        return send(200, { workspace: { id: ws.id, name: ws.name }, projects: state.projects.filter((x) => x.workspaceId === ws.id), tasks: state.tasks.filter((t) => t.workspaceId === ws.id) });
      }
      if (m === 'POST' && p === '/api/__lab/reset') {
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
  const host = process.env.TEAMBOARD_HOST ?? '127.0.0.1';
  const port = Number(process.env.TEAMBOARD_PORT ?? 4200);
  if (!LOOPBACK.has(host)) {
    console.error('TeamBoard only listens on loopback. Refusing', host);
    process.exit(1);
  }
  createTeamBoard().listen(port, host, () => console.log(`TeamBoard (deliberately vulnerable) on http://${host}:${port}`));
}

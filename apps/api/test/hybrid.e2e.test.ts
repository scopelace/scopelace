import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AiService } from '../src/ai/ai.service';
import { createApp } from '../src/app.factory';
import { loadConfig, type AppConfig } from '../src/config';
import { InboxService } from '../src/inbox/inbox.service';
import { migrate, signIn, TEST_USER } from './helpers';

/*
 * Step-up approval, "send to Claude Code" and the drop folder, end to end.
 * Claude Code is replaced by a small script that records what it was given.
 */

const root = resolve(__dirname, '..', '..', '..');
const scope = JSON.parse(readFileSync(join(root, 'examples/scopes/shoplab.scope.json'), 'utf8')) as Record<string, unknown>;
const toolDir = join(root, 'examples/tool-results');
const har = join(root, 'examples/synthetic-traffic/shoplab-basic.har');
const win = process.platform === 'win32';

let dir: string;
let inbox: string;
let log: string;
let config: AppConfig;
let app: INestApplication;
let cookie = '';

const host = () => `127.0.0.1:${config.port}`;
const get = (p: string, c = cookie) => request(app.getHttpServer()).get(p).set('Host', host()).set('Cookie', c);
const send = (m: 'post' | 'put', p: string, c = cookie) => request(app.getHttpServer())[m](p).set('Host', host()).set('X-ScopeLace-Client', '1').set('Cookie', c);

/** A second browser session that has signed in but not confirmed the password. */
async function plainSession(): Promise<string> {
  const res = await request(app.getHttpServer()).post('/api/auth/login').set('Host', host()).set('X-ScopeLace-Client', '1').send(TEST_USER).expect(200);
  return ([] as string[]).concat(res.headers['set-cookie'] ?? [])[0]!.split(';')[0]!;
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scopelace-hybrid-test-'));
  inbox = join(dir, 'inbox');
  log = join(dir, 'claude-log.json');
  // Stand-in for the Claude Code CLI: records its arguments, stdin and environment, then answers like `claude -p --output-format json`.
  const fake = join(dir, 'fake-claude.mjs');
  writeFileSync(
    fake,
    `#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
if (process.argv.includes('--version')) { console.log('9.9.9 (Claude Code)'); process.exit(0); }
let input = '';
process.stdin.on('data', (c) => (input += c));
process.stdin.on('end', () => {
  writeFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ args: process.argv.slice(2), input, cwd: process.cwd(), env: Object.keys(process.env) }));
  const result = JSON.stringify({ category: 'read-api', summary: 'Order lookup by id', riskSignals: [], hypotheses: [
    { title: 'Order IDs may be readable across users', rationale: 'The path holds a sequential id', confidence: 0.6, observed: [(/--- sample 1 ---\\n([^\\n]+)/.exec(input) || [])[1] || 'none'], verify: ['Request another user\\'s order with your own session'] } ] });
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result }));
});
`,
  );
  chmodSync(fake, 0o755);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SCOPELACE_DATA_DIR: dir,
    DATABASE_URL: `file:${join(dir, 'hybrid.db')}`,
    SCOPELACE_AI_WORKER: '0',
    SCOPELACE_AUTO_ANALYSIS: '0',
    SCOPELACE_CAIDO_WATCH_MS: '3600000',
    SCOPELACE_INBOX_DIR: inbox,
    SCOPELACE_INBOX_POLL_MS: '3600000',
    SCOPELACE_CLAUDE_BIN: fake,
    SCOPELACE_NTFY_TOKEN: 'tk_FAKE_EXAMPLE_must_not_reach_claude',
    FAKE_CLAUDE_LOG: log,
    PRISMA_HIDE_UPDATE_MESSAGE: '1',
  };
  // The Claude process inherits the real environment (minus withheld names), so put these there.
  process.env.FAKE_CLAUDE_LOG = log;
  process.env.SCOPELACE_NTFY_TOKEN = 'tk_FAKE_EXAMPLE_must_not_reach_claude';
  migrate(env);
  config = loadConfig(env);
  app = await createApp(config, false);
  await app.init();
  cookie = await signIn(app, host());
  await send('post', '/api/programs').send(scope).expect(201);
  await send('post', '/api/programs/shoplab-local/imports').attach('file', har, 'shoplab-basic.har').expect(201);
});

afterAll(async () => {
  delete process.env.FAKE_CLAUDE_LOG;
  delete process.env.SCOPELACE_NTFY_TOKEN;
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('step-up approval', () => {
  it('lets anyone stop, but asks for the password to resume or change scope', async () => {
    const plain = await plainSession();
    await send('post', '/api/programs/shoplab-local/kill-switch', plain).send({ on: true }).expect(201);
    const refused = await send('post', '/api/programs/shoplab-local/kill-switch', plain).send({ on: false }).expect(403);
    expect(refused.body).toMatchObject({ code: 'STEP_UP_REQUIRED', action: 'turn the kill switch off' });
    await send('put', '/api/programs/shoplab-local/scope', plain).send(scope).expect(403);

    await send('post', '/api/auth/step-up', plain).send({ password: 'wrong-FAKE-EXAMPLE' }).expect(401);
    await send('post', '/api/auth/step-up', plain).send({ password: TEST_USER.password, purpose: 'resume' }).expect(200);
    await send('post', '/api/programs/shoplab-local/kill-switch', plain).send({ on: false }).expect(201);

    const audit = (await get('/api/audit?limit=50').expect(200)).body as { action: string }[];
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['auth.step-up', 'auth.step-up-failed']));
  });

  it('guards everything that can send data off the machine', async () => {
    const plain = await plainSession();
    const ep = ((await get('/api/programs/shoplab-local/endpoints').expect(200)).body as { id: string }[])[0]!.id;
    await send('post', `/api/programs/shoplab-local/endpoints/${ep}/handoff`, plain).send({ confirm: true }).expect(403);
    await send('post', `/api/programs/shoplab-local/endpoints/${ep}/claude`, plain).send({ confirm: true }).expect(403);
    await send('put', '/api/notify/settings', plain).send({ ntfyUrl: 'https://ntfy.sh/x' }).expect(403);
    await send('post', '/api/notify/test', plain).send({}).expect(403);
    await send('put', '/api/caido/token', plain).send({ token: 'caido-FAKE-EXAMPLE-token' }).expect(403);
    // Turning push OFF and other harmless changes need no password.
    await send('put', '/api/notify/settings', plain).send({ ntfyEnabled: false, minLevel: 'error' }).expect(200);
  });
});

describe.skipIf(win)('send to Claude Code', () => {
  it('previews exactly what would be sent, already redacted', async () => {
    const eps = (await get('/api/programs/shoplab-local/endpoints').expect(200)).body as { id: string; pathTemplate: string }[];
    const ep = eps.find((e) => e.pathTemplate === '/api/orders/{id}')!;
    const p = (await get(`/api/programs/shoplab-local/endpoints/${ep.id}/claude`).expect(200)).body as { version: string; prompt: string };
    expect(p.version).toBe('9.9.9');
    expect(p.prompt).toContain('/api/orders/{id}');
    expect(p.prompt).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/);
    expect(p.prompt).toContain('[REDACTED:');
  });

  it('runs Claude Code with no tools, in an empty folder, without ScopeLace secrets, and stores unverified hypotheses', async () => {
    const ep = ((await get('/api/programs/shoplab-local/endpoints').expect(200)).body as { id: string; pathTemplate: string }[]).find((e) => e.pathTemplate === '/api/orders/{id}')!;
    await send('post', `/api/programs/shoplab-local/endpoints/${ep.id}/claude`).send({}).expect(400);
    const q = await send('post', `/api/programs/shoplab-local/endpoints/${ep.id}/claude`).send({ confirm: true }).expect(201);
    expect(q.body).toMatchObject({ queued: 1, model: 'claude-code' });
    await app.get(AiService).runNext();
    const jobs = (await get('/api/programs/shoplab-local/ai/jobs').expect(200)).body as { model: string; status: string; error: string | null }[];
    expect(jobs.find((j) => j.model === 'claude-code')).toMatchObject({ status: 'done', error: null });

    const seen = JSON.parse(readFileSync(log, 'utf8')) as { args: string[]; input: string; cwd: string; env: string[] };
    const toolsAt = seen.args.indexOf('--tools');
    expect(seen.args[toolsAt + 1]).toBe('');
    expect(seen.args).toEqual(expect.arrayContaining(['-p', '--output-format', 'json', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence']));
    expect(seen.args.join(' ')).not.toContain('/api/orders');
    expect(seen.input).toContain('/api/orders/{id}');
    expect(seen.cwd).toMatch(/scopelace-claude-/);
    expect(seen.env).not.toContain('SCOPELACE_NTFY_TOKEN');
    expect(seen.env).not.toContain('DATABASE_URL');

    const hyps = (await get('/api/programs/shoplab-local/hypotheses').expect(200)).body as { title: string; status: string; model: string }[];
    expect(hyps.find((h) => h.model === 'claude-code')).toMatchObject({ title: 'Order IDs may be readable across users', status: 'unverified' });
    const audit = (await get('/api/audit?limit=50').expect(200)).body as { action: string }[];
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['claude.approved', 'claude.sent']));
  });
});

describe('tool results', () => {
  it('imports nuclei results as traffic plus unverified findings, refusing out-of-scope matches', async () => {
    const res = await send('post', '/api/programs/shoplab-local/imports').attach('file', join(toolDir, 'shoplab-nuclei.jsonl'), 'scan.jsonl').expect(201);
    expect(res.body).toMatchObject({ adapter: 'nuclei', kept: 2, refused: { total: 1 } });
    expect(res.body.findings).toMatchObject({ total: 3, added: 2, outOfScope: 1 });
    const hyps = (await get('/api/programs/shoplab-local/hypotheses').expect(200)).body as { source: string; model: string; status: string; severity: string; verifySteps: string[] }[];
    const tool = hyps.filter((h) => h.source === 'tool');
    expect(tool.map((h) => h.model).sort()).toEqual(['nuclei:cors-wildcard-origin', 'nuclei:http-missing-security-headers']);
    expect(tool.every((h) => h.status === 'unverified')).toBe(true);
    expect(JSON.stringify(tool)).not.toContain('FAKE-EXAMPLE-NUCLEI-TOKEN');
    // The same file again adds nothing.
    const again = await send('post', '/api/programs/shoplab-local/imports').attach('file', join(toolDir, 'shoplab-nuclei.jsonl'), 'scan.jsonl').expect(201);
    expect(again.body.findings).toMatchObject({ added: 0, repeats: 2 });
  });

  it('Burp Scanner issues come in as ideas to verify, their requests redacted', async () => {
    const res = await send('post', '/api/programs/shoplab-local/imports').attach('file', join(toolDir, 'shoplab-burp-issues.xml'), 'issues.xml').expect(201);
    expect(res.body).toMatchObject({ adapter: 'burp-issues', kept: 1 });
    expect(res.body.findings).toMatchObject({ total: 2, added: 2 });
    const hyps = (await get('/api/programs/shoplab-local/hypotheses').expect(200)).body as { model: string; status: string; title: string }[];
    expect(hyps.find((h) => h.model === 'burp-issues:2097920')).toMatchObject({ status: 'unverified' });
    const dump = JSON.stringify((await get('/api/programs/shoplab-local/exchanges?take=500').expect(200)).body);
    expect(dump).not.toContain('FAKE-burp-session-EXAMPLE');
  });

  it('JMeter .jtl and sqlmap .csv uploads are read by content, whatever the extension', async () => {
    const jtl = await send('post', '/api/programs/shoplab-local/imports').attach('file', join(toolDir, 'shoplab-jmeter.jtl'), 'load.jtl').expect(201);
    expect(jtl.body.adapter).toBe('jmeter');
    expect(jtl.body.kept).toBeGreaterThan(0);
    const sqlmap = await send('post', '/api/programs/shoplab-local/imports').attach('file', join(toolDir, 'shoplab-sqlmap.csv'), 'results.csv').expect(201);
    expect(sqlmap.body.adapter).toBe('sqlmap');
    expect(sqlmap.body.findings.total).toBeGreaterThan(0);
  });
});

describe('drop folder', () => {
  const settle = (f: string) => {
    const old = new Date(Date.now() - 60_000);
    utimesSync(f, old, old);
  };

  it('watches every program by default: a dropped file is imported with no click', async () => {
    const svc = app.get(InboxService);
    const s = (await get('/api/programs/shoplab-local/inbox').expect(200)).body as { folder: string; watch: boolean };
    expect(s.watch).toBe(true);
    expect(await svc.watchedPrograms()).toContain('shoplab-local');
    await svc.scan('shoplab-local'); // creates the folder, as the background poll does
    const target = join(s.folder, 'auto-ferox.jsonl');
    writeFileSync(target, readFileSync(join(toolDir, 'shoplab-feroxbuster.jsonl')));
    settle(target);
    expect(await svc.scan('shoplab-local')).toEqual([{ name: 'auto-ferox.jsonl', status: 'imported' }]);
    // Turned off, the program leaves the poll; on again, it is back.
    await send('post', '/api/programs/shoplab-local/inbox/watch').send({ on: false }).expect(201);
    expect(await svc.watchedPrograms()).not.toContain('shoplab-local');
    await send('post', '/api/programs/shoplab-local/inbox/watch').send({ on: true }).expect(201);
    expect(await svc.watchedPrograms()).toContain('shoplab-local');
  });

  it('CI results dropped in the folder update the test cases, not the traffic', async () => {
    const s = (await send('post', '/api/programs/shoplab-local/inbox/watch').send({ on: true }).expect(201)).body as { folder: string };
    const target = join(s.folder, 'nightly-junit.xml');
    writeFileSync(target, '<?xml version="1.0"?><testsuites><testsuite name="api smoke" tests="2" failures="1"><testcase classname="cart" name="Cart keeps its items"/><testcase classname="cart" name="Coupon applies once"><failure message="applied twice"/></testcase></testsuite></testsuites>');
    settle(target);
    expect(await app.get(InboxService).scan('shoplab-local')).toEqual([{ name: 'nightly-junit.xml', status: 'imported' }]);
    const cases = (await get('/api/programs/shoplab-local/test-cases').expect(200)).body as { title: string; result: string; tags: string[] }[];
    expect(cases.find((c) => c.title === 'Coupon applies once')).toMatchObject({ result: 'failed' });
    expect(cases.find((c) => c.title === 'Cart keeps its items')).toMatchObject({ result: 'passed' });
    const inbox = (await get('/api/programs/shoplab-local/inbox').expect(200)).body as { recent: { name: string; adapter: string }[] };
    expect(inbox.recent.find((f) => f.name === 'nightly-junit.xml')!.adapter).toBe('junit');
  });

  it('imports files dropped into the program folder, once, and files them under done/', async () => {
    const s = (await send('post', '/api/programs/shoplab-local/inbox/watch').send({ on: true }).expect(201)).body as { folder: string; watch: boolean };
    expect(s).toMatchObject({ watch: true, folder: join(inbox, 'shoplab-local') });
    const target = join(s.folder, 'ffuf-run.json');
    writeFileSync(target, readFileSync(join(toolDir, 'shoplab-ffuf.json')));
    settle(target);
    const r = await app.get(InboxService).scan('shoplab-local');
    expect(r).toEqual([{ name: 'ffuf-run.json', status: 'imported' }]);
    expect(existsSync(target)).toBe(false);
    expect(readdirSync(join(s.folder, 'done')).some((n) => n.endsWith('ffuf-run.json'))).toBe(true);

    // The same content under another name is recognised.
    const copy = join(s.folder, 'copy.json');
    writeFileSync(copy, readFileSync(join(toolDir, 'shoplab-ffuf.json')));
    settle(copy);
    expect(await app.get(InboxService).scan('shoplab-local')).toEqual([{ name: 'copy.json', status: 'duplicate' }]);

    const state = (await get('/api/programs/shoplab-local/inbox').expect(200)).body as { imported: number; recent: { name: string; status: string; adapter: string }[] };
    expect(state.imported).toBe(3); // this file, the default-watch one and the CI results one
    expect(state.recent[0]).toMatchObject({ name: 'ffuf-run.json', status: 'imported', adapter: 'ffuf' });
  });

  it('waits for a file to stop changing, and ignores other file types', async () => {
    const folder = join(inbox, 'shoplab-local');
    writeFileSync(join(folder, 'fresh.jsonl'), readFileSync(join(toolDir, 'shoplab-httpx.jsonl')));
    writeFileSync(join(folder, 'notes.docx'), 'not a traffic file');
    expect(await app.get(InboxService).scan('shoplab-local')).toEqual([]);
  });

  it.skipIf(win)('refuses links, so a shared folder cannot point ScopeLace at other files', async () => {
    const folder = join(inbox, 'shoplab-local');
    const secret = join(dir, 'outside.json');
    writeFileSync(secret, '{"log":{"version":"1.2","creator":{"name":"x","version":"1"},"entries":[]}}');
    symlinkSync(secret, join(folder, 'link.json'));
    const r = await app.get(InboxService).scan('shoplab-local');
    expect(r).toContainEqual({ name: 'link.json', status: 'rejected' });
    expect(existsSync(secret)).toBe(true);
    const failed = readdirSync(join(folder, 'failed'));
    expect(failed.some((n) => n.endsWith('link.json.reason.txt'))).toBe(true);
  });

  it('reads nothing while the kill switch is on', async () => {
    const folder = join(inbox, 'shoplab-local');
    mkdirSync(folder, { recursive: true });
    const f = join(folder, 'later.jsonl');
    writeFileSync(f, readFileSync(join(toolDir, 'shoplab-katana.jsonl')));
    settle(f);
    await send('post', '/api/programs/shoplab-local/kill-switch').send({ on: true }).expect(201);
    expect(await app.get(InboxService).scan('shoplab-local')).toEqual([]);
    expect(existsSync(f)).toBe(true);
    await send('post', '/api/programs/shoplab-local/kill-switch').send({ on: false }).expect(201);
    expect(await app.get(InboxService).scan('shoplab-local')).toEqual([{ name: 'later.jsonl', status: 'imported' }]);
  });

  it('the timed scan waits until a file looks the same twice; a file that gave nothing or is empty says so', async () => {
    const svc = app.get(InboxService);
    const s = (await get('/api/programs/shoplab-local/inbox').expect(200)).body as { folder: string };
    await svc.scan('shoplab-local');
    const target = join(s.folder, 'growing-k6.jsonl');
    writeFileSync(target, readFileSync(join(toolDir, 'shoplab-k6.jsonl')));
    settle(target);
    // First sight: not read yet, even though it is old enough (a VM's shared folder can show it half-written).
    expect(await svc.scan('shoplab-local', Date.now(), true)).toEqual([]);
    expect(await svc.scan('shoplab-local', Date.now(), true)).toEqual([{ name: 'growing-k6.jsonl', status: 'imported' }]);
    // An empty result twice: "nothing found" both times, never a silent duplicate.
    for (const n of ['nuclei-a.jsonl', 'nuclei-b.jsonl']) {
      writeFileSync(join(s.folder, n), '');
      settle(join(s.folder, n));
      expect(await svc.scan('shoplab-local')).toEqual([{ name: n, status: 'nothing' }]);
    }
    // A kind of file the folder does not read is listed with why.
    writeFileSync(join(s.folder, 'scan.pdf'), 'x');
    const after = (await get('/api/programs/shoplab-local/inbox').expect(200)).body as { notRead: { name: string; reason: string }[]; recent: { name: string; status: string }[] };
    expect(after.notRead).toContainEqual({ name: 'scan.pdf', reason: expect.stringContaining('.pdf files are not read here') });
    expect(after.recent[0]).toMatchObject({ name: 'nuclei-b.jsonl', status: 'nothing' });
  });

  it('leaves a file its tool is still writing: empty and new, nmap XML without its end, JSON cut in the middle', async () => {
    const svc = app.get(InboxService);
    const s = (await get('/api/programs/shoplab-local/inbox').expect(200)).body as { folder: string };
    const files: Record<string, string> = {
      'nikto-run.json': '',
      'nmap-run.xml': '<?xml version="1.0"?><nmaprun scanner="nmap"><host><address addr="127.0.0.1"/>',
      'httpx-run.json': '[{"url":"https://shop.shoplab.test/","status_code":200},{"url":"https://sh',
    };
    for (const [n, text] of Object.entries(files)) {
      writeFileSync(join(s.folder, n), text);
      // Old enough to be read, but recent enough that its tool may still be writing.
      const t = new Date(Date.now() - 20_000);
      utimesSync(join(s.folder, n), t, t);
    }
    expect(await svc.scan('shoplab-local')).toEqual([]);
    for (const n of Object.keys(files)) expect(existsSync(join(s.folder, n))).toBe(true);
    // The tool finishes the nmap file: it is read.
    writeFileSync(join(s.folder, 'nmap-run.xml'), readFileSync(join(toolDir, 'shoplab-nmap.xml')));
    settle(join(s.folder, 'nmap-run.xml'));
    expect(await svc.scan('shoplab-local')).toContainEqual({ name: 'nmap-run.xml', status: 'imported' });
    // Ten minutes later an unfinished file is read as it is.
    const later = Date.now() + 11 * 60_000;
    expect((await svc.scan('shoplab-local', later)).map((r) => r.name)).toEqual(expect.arrayContaining(['httpx-run.json', 'nikto-run.json']));
  });
});

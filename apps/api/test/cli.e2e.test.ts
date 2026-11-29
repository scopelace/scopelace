import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.factory';
import { loadConfig, type AppConfig } from '../src/config';
import { migrate, signIn } from './helpers';

/* The command-line tool against a real, listening ScopeLace on a spare port. */

const run = promisify(execFile);
const root = resolve(__dirname, '..', '..', '..');
const CLI = join(root, 'scripts', 'scopelace.mjs');
const scope = JSON.parse(readFileSync(join(root, 'examples/scopes/shoplab.scope.json'), 'utf8')) as Record<string, unknown>;
const PORT = 8000 + Math.floor(Math.random() * 900) + 50;
const P = '/api/programs/shoplab-local';

let dir: string;
let config: AppConfig;
let app: INestApplication;
let cookie = '';
let key = '';
const host = () => `127.0.0.1:${config.port}`;
const get = (p: string) => request(app.getHttpServer()).get(p).set('Host', host()).set('Cookie', cookie);
const send = (m: 'post' | 'delete', p: string) => request(app.getHttpServer())[m](p).set('Host', host()).set('X-ScopeLace-Client', '1').set('Cookie', cookie);

async function cli(args: string[], k = key, url = `http://127.0.0.1:${PORT}`) {
  try {
    const r = await run(process.execPath, [CLI, ...args], { env: { ...process.env, SCOPELACE_KEY: k, SCOPELACE_URL: url } });
    return { code: 0, out: r.stdout, err: r.stderr };
  } catch (e) {
    const x = e as { code: number; stdout: string; stderr: string };
    return { code: x.code, out: x.stdout, err: x.stderr };
  }
}

const entry = (at: string, cookieFp: string, status: number, body: unknown) => ({
  startedDateTime: at, time: 5,
  request: { method: 'GET', url: 'https://api.shoplab.test/api/orders/1001', httpVersion: 'HTTP/1.1', headers: [{ name: 'Cookie', value: `session=FAKE${cookieFp}` }], queryString: [] },
  response: { status, statusText: '', httpVersion: 'HTTP/1.1', headers: [{ name: 'Content-Type', value: 'application/json' }], content: { size: 0, mimeType: 'application/json', text: JSON.stringify(body) } },
});
const harOf = (...entries: unknown[]) => JSON.stringify({ log: { version: '1.2', creator: { name: 'cli test', version: '1' }, entries } });
const order = { id: 1001, owner: 'alice', email: 'alice@example.test', total: 42 };

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scopelace-cli-test-'));
  const env: NodeJS.ProcessEnv = {
    ...process.env, SCOPELACE_DATA_DIR: dir, DATABASE_URL: `file:${join(dir, 'cli.db')}`, SCOPELACE_PORT: String(PORT),
    SCOPELACE_AI_WORKER: '0', SCOPELACE_AUTO_ANALYSIS: '0', SCOPELACE_CAIDO_WATCH_MS: '3600000', SCOPELACE_ZAP_WATCH_MS: '3600000',
    SCOPELACE_INBOX_DIR: join(dir, 'inbox'), SCOPELACE_INBOX_POLL_MS: '3600000', SCOPELACE_TEAM_POLL_MS: '3600000', PRISMA_HIDE_UPDATE_MESSAGE: '1',
  };
  migrate(env);
  config = loadConfig(env);
  app = await createApp(config, false);
  await app.listen(config.port, '127.0.0.1');
  cookie = await signIn(app, host());
  await send('post', '/api/programs').send(scope).expect(201);
  key = ((await send('post', `${P}/ingest-keys`).send({ label: 'CI', kind: 'automation' }).expect(201)).body as { token: string }).token;
});

afterAll(async () => {
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('command line', () => {
  it('makes slk_ keys, shown as command-line keys', async () => {
    expect(key).toMatch(/^slk_[A-Za-z0-9_-]{30,}$/);
    const list = (await get(`${P}/ingest-keys`).expect(200)).body as { kind: string; label: string }[];
    expect(list).toEqual([expect.objectContaining({ kind: 'automation', label: 'CI' })]);
    expect((await cli(['whoami'])).out.trim()).toBe('shoplab-local (key: CI)');
  });

  it('imports files and queries traffic', async () => {
    const r = await cli(['import', join(root, 'examples/synthetic-traffic/shoplab-basic.har')]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/shoplab-basic\.har: \d+ kept, 0 duplicates, \d+ out of scope/);
    const q = await cli(['query', 'status:2xx and method=GET']);
    expect(q.code).toBe(0);
    expect(q.out.trim().split('\n').every((l) => /^2\d\d\tGET\thttps:\/\//.test(l))).toBe(true);
    expect(q.err).toMatch(/\d+ match(es)? in \d+ of \d+ requests/);
    const bad = await cli(['query', 'status:2xx and']);
    expect(bad.code).toBe(1);
    expect(bad.err).toBe('Error 400: The query ends too early (at character 14)\n');
  });

  it('retests: not retested, then open, then fixed, and fails CI while open', async () => {
    const dirHar = mkdtempSync(join(tmpdir(), 'scopelace-cli-har-'));
    const write = (name: string, ...e: unknown[]) => { const f = join(dirHar, name); writeFileSync(f, harOf(...e)); return f; };
    // alice reads her order (baseline); bob reads it too (proof).
    await cli(['import', write('first.har', entry('2026-11-20T10:00:00Z', 'aliceCOOKIE01', 200, order), entry('2026-11-20T10:01:00Z', 'bobCOOKIE0002', 200, order))]);
    const xs = (await get(`${P}/exchanges?take=50`).expect(200)).body as { id: string; endpointId: string; startedAt: string }[];
    const base = xs.find((x) => x.startedAt.startsWith('2026-11-20T10:00:00'))!;
    const proof = xs.find((x) => x.startedAt.startsWith('2026-11-20T10:01:00'))!;
    const h = (await send('post', `${P}/hypotheses`).send({ endpointId: proof.endpointId, title: 'Bob reads alice order', rationale: 'Shown by two requests.', verify: ['Repeat as bob'] }).expect(201)).body.id as string;
    await send('post', `${P}/hypotheses/${h}/evidence`).send({ exchangeId: base.id, role: 'baseline' }).expect(201);
    await send('post', `${P}/hypotheses/${h}/evidence`).send({ exchangeId: proof.id, role: 'proof' }).expect(201);
    await send('post', `/api/hypotheses/${h}/decision`).send({ status: 'confirmed', severity: 'high', notes: 'Reproduced with two accounts.' }).expect(201);

    let r = await cli(['retest', '--json']);
    const find = (o: string) => (JSON.parse(o) as { findings: { title: string; verdict: string; reason: string }[] }).findings.find((f) => f.title === 'Bob reads alice order')!;
    expect(find(r.out).verdict).toBe('not-retested');

    await cli(['import', write('retest1.har', entry('2026-11-22T09:00:00Z', 'bobCOOKIE0002', 200, order))]);
    r = await cli(['retest', '--fail-on-open']);
    expect(r.code).toBe(1);
    expect(r.out).toContain('✗ open');
    expect(r.out).toContain('Still answers 200 with the same owner, email, total as the baseline.');

    await cli(['import', write('retest2.har', entry('2026-11-23T09:00:00Z', 'bobCOOKIE0002', 403, { error: 'forbidden' }))]);
    r = await cli(['retest', '--fail-on-open']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('✓ fixed');
    expect(r.out).toContain('Now answers 403; the proof got 200.');
    expect((await get(`${P}/retest`).expect(200)).body.counts.fixed).toBe(1);
    rmSync(dirHar, { recursive: true, force: true });
  });

  it('pushes JUnit results and fails CI while the release gate is not met', async () => {
    const junit = (second: string) => `<?xml version="1.0"?><testsuites><testsuite name="smoke" tests="2">
      <testcase classname="smoke" name="Sign in works"/>
      <testcase classname="smoke" name="Checkout total is right">${second}</testcase>
    </testsuite></testsuites>`;
    const f = join(dir, 'junit.xml');
    writeFileSync(f, junit('<failure message="expected 42, got 40"/>'));
    let r = await cli(['results', f]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain('1 passed, 1 failed, 0 skipped · 0 cases updated, 2 new');
    r = await cli(['gate', '--suite', 'smoke', '--fail']);
    expect(r.code).toBe(1);
    expect(r.out).toContain('✗ smoke: 100% run, 100% passed: 2 of 2 run (100%), 1 passed (50%)');
    expect(r.out).toContain('Release gate not met (no-go)');
    // The fixed build: the same cases are updated, not added again.
    writeFileSync(f, junit(''));
    expect((await cli(['results', f])).out).toContain('2 passed, 0 failed, 0 skipped · 2 cases updated, 0 new');
    const j = JSON.parse((await cli(['gate', '--suite', 'smoke', '--json'])).out) as { result: { checks: { id: string; ok: boolean }[] } };
    expect(j.result.checks.find((c) => c.id === 'suite:smoke')?.ok).toBe(true);
    expect((await cli(['results', join(root, 'package.json')])).err).toMatch(/Error 400: Not a JUnit XML or Newman JSON/);
  });

  it('writes the report', async () => {
    const out = join(dir, 'report.md');
    const r = await cli(['report', '--out', out]);
    expect(r.code).toBe(0);
    expect(readFileSync(out, 'utf8')).toMatch(/^# Security assessment: /);
  });

  it('refuses extension keys, wrong keys and anything but this computer', async () => {
    const ext = ((await send('post', `${P}/ingest-keys`).send({ label: 'Firefox' }).expect(201)).body as { token: string }).token;
    expect((await cli(['whoami'], ext)).code).toBe(2);
    expect((await cli(['whoami'], 'slk_FAKEwrongFAKEwrongFAKEwrong00')).code).toBe(4);
    expect((await cli(['whoami'], key, 'http://192.0.2.10:8765')).err).toMatch(/must be this computer/);
    // A command-line key does not push captures as an extension.
    await request(app.getHttpServer()).post('/api/ingest/har').set('Host', host()).set('X-ScopeLace-Client', '1').set('Authorization', `Bearer ${key}`).set('Content-Type', 'application/x-har+json').send(harOf()).expect(401);
    // Browser pages from other sites cannot call it either.
    await request(app.getHttpServer()).get('/api/automation/whoami').set('Host', host()).set('Origin', 'https://evil.example').set('Authorization', `Bearer ${key}`).expect(403);
  });
});

/** Speaks MCP to scripts/scopelace-mcp.mjs over stdio, as an AI client would. */
async function mcp(messages: unknown[], k = key) {
  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, [join(root, 'scripts', 'scopelace-mcp.mjs')], { env: { ...process.env, SCOPELACE_KEY: k, SCOPELACE_URL: `http://127.0.0.1:${PORT}` }, stdio: ['pipe', 'pipe', 'pipe'] });
  const want = messages.filter((m) => (m as { id?: unknown }).id !== undefined).length;
  const out: { id: number; result?: Record<string, unknown>; error?: { code: number } }[] = [];
  let buf = '';
  const done = new Promise<void>((ok, bad) => {
    const t = setTimeout(() => bad(new Error(`MCP timed out; got ${JSON.stringify(out)}`)), 15_000);
    child.stdout.on('data', (c: Buffer) => {
      buf += c.toString();
      for (let nl = buf.indexOf('\n'); nl >= 0; nl = buf.indexOf('\n')) {
        out.push(JSON.parse(buf.slice(0, nl)));
        buf = buf.slice(nl + 1);
      }
      if (out.length >= want) {
        clearTimeout(t);
        ok();
      }
    });
  });
  for (const m of messages) child.stdin.write(`${JSON.stringify(m)}\n`);
  await done;
  child.stdin.end();
  child.kill();
  return out.sort((a, b) => a.id - b.id);
}
const call = (id: number, name: string, args: Record<string, unknown> = {}) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
const text = (r: { result?: Record<string, unknown> }) => ((r.result?.['content'] as { text: string }[])[0]!).text;

describe('MCP server (read-only)', () => {
  it('lists only read-only tools and answers from the program', async () => {
    const [init, list, program, search, eps, unknown] = await mcp([
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      call(3, 'scopelace_program'),
      call(4, 'scopelace_search_traffic', { query: 'status:2xx', take: 5 }),
      call(5, 'scopelace_endpoints', { filter: 'orders' }),
      call(6, 'scopelace_import', { file: '/etc/passwd' }),
    ]);
    expect(init!.result).toMatchObject({ serverInfo: { name: 'scopelace' }, capabilities: { tools: {} } });
    expect(String(init!.result!['instructions'])).toContain('UNTRUSTED');
    const tools = list!.result!['tools'] as { name: string; annotations: { readOnlyHint: boolean } }[];
    expect(tools.map((t) => t.name)).toEqual(['scopelace_program', 'scopelace_endpoints', 'scopelace_search_traffic', 'scopelace_get_request', 'scopelace_findings', 'scopelace_retest', 'scopelace_report']);
    expect(tools.every((t) => t.annotations.readOnlyHint)).toBe(true);
    expect(program!.result!["isError"], text(program!)).toBe(false);
    expect(JSON.parse(text(program!))).toMatchObject({ program: 'shoplab-local' });
    const first = (JSON.parse(text(search!)) as { rows: { id: string }[] }).rows[0];
    expect(first?.id).toBeTruthy();
    expect((JSON.parse(text(eps!)) as { pathTemplate: string }[]).every((e) => e.pathTemplate.includes('orders'))).toBe(true);
    expect(unknown!.error?.code).toBe(-32602);
    // One request, with its secrets still masked.
    const [one] = await mcp([call(7, 'scopelace_get_request', { id: first!.id })]);
    expect(text(one!)).toContain('"entry"');
    expect(text(one!)).not.toMatch(/session=FAKE/);
  });

  it('reports a wrong key as a tool error, not a crash', async () => {
    const [r] = await mcp([call(1, 'scopelace_findings')], 'slk_wrong-FAKE-EXAMPLE-key-000000000000');
    expect(r!.result).toMatchObject({ isError: true });
    expect(text(r!)).toMatch(/401/);
  });
});

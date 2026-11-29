import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.factory';
import { migrate, signIn } from './helpers';
import { loadConfig, type AppConfig } from '../src/config';
import { describeEvent, describeExpiry } from '../src/notifications/describe';
import { NotificationsService } from '../src/notifications/notifications.service';
import { validateNtfyUrl } from '../src/notifications/ntfy';
import { VERSION } from '../src/version';
import { scrub } from '../src/system/recent-errors';

const root = resolve(__dirname, '..', '..', '..');
const har = join(root, 'examples/synthetic-traffic/shoplab-basic.har');
const scope = JSON.parse(readFileSync(join(root, 'examples/scopes/shoplab.scope.json'), 'utf8')) as Record<string, unknown>;
const NTFY_TOKEN = 'tk_FAKE_EXAMPLE_ntfy_token';

let dir: string;
let config: AppConfig;
let app: INestApplication;
let cookie = '';
let ntfy: Server;
const pushes: { path: string; body: string; headers: Record<string, unknown> }[] = [];

const host = () => `127.0.0.1:${config.port}`;
const get = (p: string) => request(app.getHttpServer()).get(p).set('Host', host()).set('Cookie', cookie);
const send = (m: 'post' | 'put', p: string) => request(app.getHttpServer())[m](p).set('Host', host()).set('Cookie', cookie).set('X-ScopeLace-Client', '1');
const until = async (fn: () => Promise<boolean>) => {
  for (let i = 0; i < 50; i++) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('condition not met');
};

beforeAll(async () => {
  ntfy = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      pushes.push({ path: req.url ?? '', body, headers: req.headers });
      res.end('{}');
    });
  });
  await new Promise<void>((r) => ntfy.listen(0, '127.0.0.1', r));
  dir = mkdtempSync(join(tmpdir(), 'scopelace-notify-test-'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SCOPELACE_DATA_DIR: dir,
    DATABASE_URL: `file:${join(dir, 'notify.db')}`,
    SCOPELACE_AI_WORKER: '0',
    SCOPELACE_AUTO_ANALYSIS: '0',
    SCOPELACE_CAIDO_WATCH_MS: '3600000',
    PRISMA_HIDE_UPDATE_MESSAGE: '1',
  };
  delete env.SCOPELACE_NTFY_TOKEN;
  migrate(env);
  config = loadConfig(env);
  app = await createApp(config, false);
  await app.init();
  cookie = await signIn(app, host());
  await send('post', '/api/programs').send(scope).expect(201);
});

afterAll(async () => {
  await app?.close();
  await new Promise((r) => ntfy.close(r));
  rmSync(dir, { recursive: true, force: true });
});

describe('notification rules', () => {
  it('turns an import into a success, and an all-refused import into a warning', () => {
    const ok = describeEvent({ type: 'import.completed', programId: 'p', at: '', data: { kept: 6, refused: { total: 3 }, fileName: 'a.har' } });
    expect(ok).toMatchObject({ level: 'success', title: 'Import finished: 6 requests kept, 3 refused' });
    const none = describeEvent({ type: 'import.completed', programId: 'p', at: '', data: { kept: 0, refused: { total: 9 } } });
    expect(none).toMatchObject({ level: 'warning', kind: 'import.all-refused' });
  });

  it('raises a finished model analysis to a warning when an idea is rated high or critical, so it can reach a phone', () => {
    const plain = describeEvent({ type: 'ai.updated', programId: 'p', at: '', data: { status: 'done', hypotheses: 3, high: 0 } });
    expect(plain).toMatchObject({ level: 'success', push: 'AI analysis: 3 ideas to verify' });
    const high = describeEvent({ type: 'ai.updated', programId: 'p', at: '', data: { status: 'done', hypotheses: 3, high: 2 } });
    expect(high).toMatchObject({ level: 'warning', push: 'AI analysis: 3 ideas to verify, 2 rated high' });
    expect(high!.title).toContain('2 rated high or critical by the model');
  });

  it('ignores previews, progress, and Caido-driven imports (caido.synced covers those)', () => {
    expect(describeEvent({ type: 'import.completed', at: '', data: { kept: 1, dryRun: true, refused: { total: 0 } } })).toBeNull();
    expect(describeEvent({ type: 'import.progress', at: '', data: {} })).toBeNull();
    expect(describeEvent({ type: 'import.completed', at: '', data: { kept: 1, adapter: 'caido', refused: { total: 0 } } })).toBeNull();
  });

  it('builds push text from labels and numbers only, never from captured values', () => {
    const d = describeEvent({
      type: 'import.completed',
      programId: 'p',
      at: '',
      data: { kept: 2, refused: { total: 1, byHost: { 'secret-host.example': 1 } }, fileName: 'customer-acme-prod.har' },
    })!;
    expect(d.push).toBe('Import finished: 2 requests kept, 1 refused');
    expect(d.push).not.toMatch(/acme|secret-host/);
    const failed = describeEvent({ type: 'import.failed', at: '', data: { error: 'bad token eyJhbGciOi at https://x.example/' } })!;
    expect(failed.push).toBe('Import failed');
  });

  it('warns three days before an authorization ends, and when it has ended', () => {
    const now = new Date('2026-11-20T09:00:00Z');
    expect(describeExpiry('p', '2026-11-30', now)).toBeNull();
    expect(describeExpiry('p', '2026-11-22', now)).toMatchObject({ level: 'warning', title: 'Authorization ends in 2 days (2026-11-22)' });
    expect(describeExpiry('p', '2026-11-20', now)).toMatchObject({ title: 'Authorization ends today' });
    expect(describeExpiry('p', '2026-11-19', now)).toMatchObject({ level: 'error', kind: 'authorization.expired' });
  });

  it('accepts only an https ntfy topic URL (or http on this machine)', () => {
    expect(validateNtfyUrl('https://ntfy.sh/my-topic_1')).toBe('https://ntfy.sh/my-topic_1');
    expect(validateNtfyUrl('http://127.0.0.1:8080/t/')).toBe('http://127.0.0.1:8080/t');
    expect(() => validateNtfyUrl('http://ntfy.sh/t')).toThrow(/https/);
    expect(() => validateNtfyUrl('https://user:pw@ntfy.sh/t')).toThrow(/token/);
    expect(() => validateNtfyUrl('https://ntfy.sh/t?x=1')).toThrow(/query/);
    expect(() => validateNtfyUrl('https://ntfy.sh/a/b')).toThrow(/one topic/);
    expect(() => validateNtfyUrl('file:///etc/passwd')).toThrow();
  });
});

describe('notifications API', () => {
  it('reports the release version', async () => {
    const root = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'package.json'), 'utf8')) as { version: string };
    expect(root.version).toBe(VERSION);
    expect((await get('/api/health').expect(200)).body.version).toBe(VERSION);
  });

  it('puts an import in the inbox, counts it unread, and marks it read', async () => {
    await send('post', '/api/programs/shoplab-local/imports').attach('file', har, 'shoplab-basic.har').expect(201);
    await until(async () => (await get('/api/notifications/unread-count').expect(200)).body.count >= 1);
    const list = (await get('/api/notifications?programId=shoplab-local').expect(200)).body as { id: string; title: string; level: string; link: string }[];
    const n = list.find((x) => x.title.startsWith('Import finished'))!;
    expect(n).toMatchObject({ level: 'success', link: '/p/shoplab-local/import' });
    expect(n).not.toHaveProperty('push');
    await send('post', `/api/notifications/${n.id}/read`).send({}).expect(201);
    await send('post', '/api/notifications/read-all').send({}).expect(201);
    expect((await get('/api/notifications/unread-count').expect(200)).body.count).toBe(0);
  });

  it('refuses unsafe ntfy settings and never returns the token', async () => {
    await send('put', '/api/notify/settings').send({ ntfyUrl: 'http://ntfy.sh/topic' }).expect(400);
    await send('put', '/api/notify/settings').send({ ntfyEnabled: true }).expect(400);
    await send('put', '/api/notify/settings').send({ minLevel: 'loud' }).expect(400);
    const url = `http://127.0.0.1:${(ntfy.address() as AddressInfo).port}/tl-test`;
    const res = await send('put', '/api/notify/settings').send({ ntfyUrl: url, ntfyEnabled: true, minLevel: 'success', token: NTFY_TOKEN }).expect(200);
    expect(res.body).toMatchObject({ ntfyEnabled: true, hasToken: true, minLevel: 'success' });
    expect(JSON.stringify(res.body)).not.toContain(NTFY_TOKEN);
    const audit = (await get('/api/audit').expect(200)).body as { action: string; detail: unknown }[];
    const change = audit.find((a) => a.action === 'notify.settings-changed')!;
    expect(JSON.stringify(change.detail)).not.toContain(NTFY_TOKEN);
    expect(JSON.stringify(change.detail)).not.toContain('tl-test');
  });

  it('pushes only the label-and-count text, at or above the chosen level', async () => {
    pushes.length = 0;
    await send('post', '/api/notify/test').send({}).expect(201);
    expect(pushes[0]).toMatchObject({ path: '/tl-test', body: 'Test notification: push delivery works.' });
    expect(pushes[0]!.headers['authorization']).toBe(`Bearer ${NTFY_TOKEN}`);

    pushes.length = 0;
    await send('post', '/api/programs/shoplab-local/imports').attach('file', har, 'customer-acme-prod.har').expect(201);
    await until(async () => pushes.length >= 1);
    expect(pushes[0]!.body).toMatch(/^Import finished: 0 requests kept, 3 refused$|^Import kept nothing/);
    expect(pushes[0]!.body).not.toMatch(/acme|shoplab|\.test|\/api\//);

    // Info-level events (kill switch off) stay below "success" and are not pushed.
    pushes.length = 0;
    await send('post', '/api/programs/shoplab-local/kill-switch').send({ on: false }).expect((r) => expect([200, 201]).toContain(r.status));
    await new Promise((r) => setTimeout(r, 150));
    expect(pushes).toHaveLength(0);
  });

  it('warns once a day about an authorization that is about to end', async () => {
    const svc = app.get(NotificationsService);
    await send('post', '/api/programs').send({ ...scope, id: 'ending-soon', authorization: { ...(scope.authorization as object), confirmedAt: '2026-11-01', expiresAt: '2026-11-21' } }).expect(201);
    const now = new Date('2026-11-20T08:00:00Z');
    expect(await svc.checkExpiry(now)).toBe(1);
    expect(await svc.checkExpiry(now)).toBe(0);
    const list = (await get('/api/notifications?programId=ending-soon').expect(200)).body as { title: string }[];
    expect(list.map((n) => n.title)).toContain('Authorization ends in 1 day (2026-11-21)');
  });

  it('shows every worker and connection on the system page, with nothing external unless push is on', async () => {
    const s = (await get('/api/system/status').expect(200)).body as { version: string; workers: { id: string }[]; connections: { name: string; scope: string; enabled: boolean; onApproval?: boolean }[] };
    expect(s.version).toBe(VERSION);
    expect(s.workers.map((w) => w.id)).toEqual(['ai', 'caido', 'notify']);
    const external = s.connections.filter((c) => c.scope === 'internet');
    // Only two things can ever leave the machine: ntfy push (opt-in) and Claude Code (each send approved).
    expect(external.map((c) => c.name)).toEqual(['ntfy push', 'Claude Code']);
    expect(external.find((c) => c.name === 'Claude Code')).toMatchObject({ onApproval: true });
    await send('put', '/api/notify/settings').send({ ntfyEnabled: false }).expect(200);
    const off = (await get('/api/system/status').expect(200)).body as { offline: boolean };
    expect(off.offline).toBe(true);
  });

  it('gives system details for a bug report: version, system, services, recent errors, never addresses or secrets', async () => {
    const { text } = (await get('/api/system/details').expect(200)).body as { text: string };
    expect(text.split('\n')[0]).toBe(`ScopeLace ${VERSION}, from source (pnpm start)`);
    expect(text).toMatch(/^System: .+, \d+ CPUs, \d+ GB memory$/m);
    expect(text).toMatch(/^Node\.js: \d+\./m);
    expect(text).toMatch(/^Stored: \d+ programs?, \d+ requests?$/m);
    expect(text).toMatch(/^- AI analysis worker: /m);
    expect(text).toContain('Recent server errors and warnings');
    expect(text).not.toContain(homedir());
  });
});

describe('cleaning error lines for a bug report', () => {
  it('removes URLs, hosts, addresses, e-mails, tokens and the home folder', () => {
    const line = scrub(`fetch https://api.target.example.com/v1?key=abc failed for ann@corp.io at 10.2.3.4 on shop.target.com; Authorization: Bearer abc.def token=s3cr3t eyJhbGciOi.eyJzdWIiOi.sig ${'A'.repeat(40)} in ${join(homedir(), 'x')} via 127.0.0.1:8765`);
    for (const leak of ['target', 'ann@', '10.2.3.4', 's3cr3t', 'eyJ', 'AAAA', homedir(), 'abc.def']) expect(line).not.toContain(leak);
    expect(line).toContain('<url>');
    expect(line).toContain('127.0.0.1:8765');
    expect(line).toContain('~');
  });
});

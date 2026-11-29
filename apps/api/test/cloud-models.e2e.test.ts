import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.factory';
import { loadConfig, type AppConfig } from '../src/config';
import { migrate, signIn, TEST_USER } from './helpers';

/*
 * Cloud models, end to end against fake providers on this computer: nothing
 * goes to the cloud until a provider is added and a program switched on (with
 * the password and after the preview); then only the chosen jobs go, masked,
 * counted and logged; the monthly limit, a refusal and the company policy stop
 * calls; switching off sends everything back to the local model.
 */

const P = '/api/programs/teamboard-demo';
let dir: string;
let config: AppConfig;
let app: INestApplication;
let cookie = '';
let local: Server;
let cloud: Server;
const localAnswers: string[] = [];
const cloudAnswers: { text: string; stop?: string }[] = [];
const cloudSeen: { url: string; headers: IncomingHttpHeaders; body: string }[] = [];
let localCalls = 0;
const host = () => `127.0.0.1:${config.port}`;
const get = (p: string) => request(app.getHttpServer()).get(p).set('Host', host()).set('Cookie', cookie);
const send = (m: 'post' | 'put' | 'delete', p: string, c = cookie) => request(app.getHttpServer())[m](p).set('Host', host()).set('X-ScopeLace-Client', '1').set('Cookie', c);

const ADVICE = JSON.stringify({ summary: 'Reads one task.', risk: { level: 'high', why: 'The id decides it.' }, answer: 'The id decides it.', sensitive: [], checks: [{ check: 'Ask as another member', why: 'Ownership', expect: '403 or 404' }] });
const REVIEW = JSON.stringify({ verdict: 'weak', why: 'No second user was tried.', answer: '', missing: ['A request as another member'], confirm: [{ check: 'Open it as bob', expect: '403' }], suggested: { expected: '403', actual: '200', steps: [] } });

beforeAll(async () => {
  local = createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'qwen3:8b' }] }));
      localCalls++;
      res.end(JSON.stringify({ message: { content: localAnswers.shift() ?? ADVICE } }));
    });
  });
  cloud = createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      cloudSeen.push({ url: req.url ?? '', headers: req.headers, body: b });
      res.setHeader('Content-Type', 'application/json');
      const a = cloudAnswers.shift() ?? { text: ADVICE };
      if (req.url?.startsWith('/chat/completions')) return res.end(JSON.stringify({ choices: [{ message: { content: a.text } }], usage: { prompt_tokens: 1000, completion_tokens: 200 } }));
      if (req.url?.startsWith('/v1/messages')) {
        const model = (JSON.parse(b) as { model: string }).model;
        return res.end(JSON.stringify({ id: 'msg_FAKE', type: 'message', role: 'assistant', model, content: a.stop === 'refusal' ? [] : [{ type: 'text', text: a.text }], stop_reason: a.stop ?? 'end_turn', stop_sequence: null, ...(a.stop === 'refusal' && { stop_details: { type: 'refusal', category: 'cyber', explanation: null } }), usage: { input_tokens: 1000, output_tokens: 200 } }));
      }
      res.statusCode = 404;
      res.end('{}');
    });
  });
  await new Promise<void>((r) => local.listen(0, '127.0.0.1', r));
  await new Promise<void>((r) => cloud.listen(0, '127.0.0.1', r));
  dir = mkdtempSync(join(tmpdir(), 'scopelace-cloud-'));
  process.env['SCOPELACE_TEST_CLOUD_URL'] = `http://127.0.0.1:${(cloud.address() as { port: number }).port}`;
  process.env['SCOPELACE_POLICY_FILE'] = join(dir, 'company-policy.json');
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SCOPELACE_DATA_DIR: dir,
    DATABASE_URL: `file:${join(dir, 'c.db')}`,
    SCOPELACE_AI_WORKER: '0',
    SCOPELACE_AUTO_ANALYSIS: '0',
    SCOPELACE_CAIDO_WATCH_MS: '3600000',
    SCOPELACE_INBOX_DIR: join(dir, 'inbox'),
    SCOPELACE_INBOX_POLL_MS: '3600000',
    SCOPELACE_OLLAMA_URL: `http://127.0.0.1:${(local.address() as { port: number }).port}`,
    PRISMA_HIDE_UPDATE_MESSAGE: '1',
  };
  migrate(env);
  config = loadConfig(env);
  app = await createApp(config, false);
  await app.init();
  cookie = await signIn(app, host());
  await send('post', '/api/labs/teamboard/load').expect(201);
});

afterAll(async () => {
  delete process.env['SCOPELACE_TEST_CLOUD_URL'];
  delete process.env['SCOPELACE_POLICY_FILE'];
  await app?.close();
  local?.close();
  cloud?.close();
  rmSync(dir, { recursive: true, force: true });
});

const anExchange = async () => ((await get(`${P}/exchanges?take=50`).expect(200)).body as { id: string; status: number }[]).find((r) => r.status === 200)!;
const token = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxIn0', 'FAKE-signature-EXAMPLE'].join('.');

describe('cloud models', () => {
  let openai = '';
  let anthropic = '';

  it('sends nothing to the cloud by default', async () => {
    const o = (await get('/api/ai/cloud').expect(200)).body as { providers: unknown[]; policy: { cloudModels: string } };
    expect(o.providers).toEqual([]);
    expect(o.policy.cloudModels).toBe('allowed');
    expect(((await get(`${P}/cloud`).expect(200)).body as { current: unknown }).current).toBeNull();
    const x = await anExchange();
    const r = (await send('post', `${P}/exchanges/${x.id}/ask`).send({}).expect(201)).body;
    expect(r.model).toBe('qwen3:8b');
    expect(r).not.toHaveProperty('sentTo');
    expect(cloudSeen).toHaveLength(0);
  });

  it('asks for the password again to add a provider, and never sends the key back', async () => {
    const fresh = (await request(app.getHttpServer()).post('/api/auth/login').set('Host', host()).set('X-ScopeLace-Client', '1').send(TEST_USER).expect(200)).headers['set-cookie'] as unknown as string[];
    const plain = fresh.map((c) => c.split(';')[0]).join('; ');
    const refused = await send('post', '/api/ai/cloud/providers', plain).send({ preset: 'openai', model: 'some-model', apiKey: 'sk-FAKE-openai-EXAMPLE' }).expect(403);
    expect(refused.body.code).toBe('STEP_UP_REQUIRED');
    await send('post', '/api/ai/cloud/providers').send({ preset: 'openai', model: 'some-model' }).expect(400); // no key
    await send('post', '/api/ai/cloud/providers').send({ preset: 'nowhere', model: 'x', apiKey: 'k' }).expect(400);
    const p = (await send('post', '/api/ai/cloud/providers').send({ preset: 'openai', model: 'some-model', apiKey: 'sk-FAKE-openai-EXAMPLE' }).expect(201)).body as { id: string; hasKey: boolean; where: string };
    openai = p.id;
    expect(p).toMatchObject({ hasKey: true, where: 'OpenAI, USA' });
    const overview = JSON.stringify((await get('/api/ai/cloud').expect(200)).body);
    expect(overview).not.toContain('sk-FAKE-openai-EXAMPLE');
    const keyFile = join(dir, 'cloud-keys', `${openai}.key`);
    expect(existsSync(keyFile)).toBe(true);
    if (process.platform !== 'win32') expect(statSync(keyFile).mode & 0o777).toBe(0o600);
  });

  it('shows exactly what would be sent before a program is switched on, and only then switches it', async () => {
    await send('put', `${P}/cloud`).send({ providerId: openai, jobs: ['ask'] }).expect(400); // preview not seen
    const pv = (await get(`${P}/cloud?preview=1`).expect(200)).body as { preview: { endpoint: string; system: string; user: string } };
    expect(pv.preview.user).toContain('UNTRUSTED_TRAFFIC');
    expect(pv.preview.user).not.toMatch(/Bearer eyJ/);
    expect(cloudSeen).toHaveLength(0); // the preview sends nothing
    const on = (await send('put', `${P}/cloud`).send({ providerId: openai, jobs: ['ask'], previewSeen: true }).expect(200)).body as { current: { where: string; jobs: string[] } };
    expect(on.current).toMatchObject({ where: 'OpenAI, USA', jobs: ['ask'] });
    const status = (await get('/api/system/status').expect(200)).body as { connections: { name: string; scope: string; enabled: boolean }[]; offline: boolean };
    expect(status.connections.find((c) => c.name === 'OpenAI (cloud model)')).toMatchObject({ scope: 'internet', enabled: true });
    expect(status.offline).toBe(false);
  });

  it('sends only the chosen job, masked, with the key, and logs it', async () => {
    const x = await anExchange();
    const before = localCalls;
    const r = (await send('post', `${P}/exchanges/${x.id}/ask`).send({ question: `Does ${token} matter?` }).expect(201)).body;
    expect(r).toMatchObject({ model: 'some-model · OpenAI', sentTo: 'OpenAI, USA', summary: 'Reads one task.' });
    expect(localCalls).toBe(before);
    const call = cloudSeen.at(-1)!;
    expect(call.url).toBe('/chat/completions');
    expect(call.headers['authorization']).toBe('Bearer sk-FAKE-openai-EXAMPLE');
    expect(call.body).toContain('UNTRUSTED_TRAFFIC');
    expect(call.body).not.toContain(token);
    // Reviewing a finding was not switched on: it stays local.
    const eps = (await get(`${P}/endpoints`).expect(200)).body as { id: string }[];
    const h = (await send('post', `${P}/hypotheses`).send({ endpointId: eps[0]!.id, title: 'Members read other workspaces', rationale: 'Bob saw a Globex task.', verify: ['Open it as bob'] }).expect(201)).body as { id: string };
    localAnswers.push(REVIEW);
    const seenBefore = cloudSeen.length;
    expect((await send('post', `${P}/hypotheses/${h.id}/review`).send({}).expect(201)).body.model).toBe('qwen3:8b');
    expect(cloudSeen).toHaveLength(seenBefore);
    const audit = (await get('/api/audit?limit=200').expect(200)).body as { action: string; detail: Record<string, unknown> }[] | { events: { action: string; detail: Record<string, unknown> }[] };
    const events = Array.isArray(audit) ? audit : audit.events;
    expect(events.find((e) => e.action === 'ai.cloud-sent')?.detail).toMatchObject({ job: 'ask', preset: 'openai', inTokens: 1000, outTokens: 200, usd: null });
  });

  it('Claude through the official SDK: fixed model, server-side fallback, cost counted, refusals said plainly', async () => {
    const p = (await send('post', '/api/ai/cloud/providers').send({ preset: 'anthropic', apiKey: 'sk-ant-FAKE-EXAMPLE' }).expect(201)).body as { id: string; model: string; price: { in: number; out: number } };
    anthropic = p.id;
    expect(p.model).toBe('claude-opus-5-5');
    expect(p.price).toEqual({ in: 4, out: 20 });
    await send('put', `${P}/cloud`).send({ providerId: anthropic, jobs: ['review', 'ask'], previewSeen: true }).expect(200);
    const eps = (await get(`${P}/endpoints`).expect(200)).body as { id: string }[];
    const h = (await send('post', `${P}/hypotheses`).send({ endpointId: eps[0]!.id, title: 'Tasks of another workspace', rationale: 'Seen as bob.', verify: ['Open it as bob'] }).expect(201)).body as { id: string };
    cloudAnswers.push({ text: REVIEW });
    const r = (await send('post', `${P}/hypotheses/${h.id}/review`).send({}).expect(201)).body;
    expect(r).toMatchObject({ verdict: 'weak', model: 'claude-opus-5-5 · Anthropic', sentTo: 'Anthropic, USA' });
    const call = cloudSeen.at(-1)!;
    expect(call.url).toMatch(/^\/v1\/messages/);
    // The SDK sends the key as x-api-key or as a bearer token, depending on its version.
    expect([call.headers['x-api-key'], call.headers['authorization']]).toContain(call.headers['x-api-key'] ? 'sk-ant-FAKE-EXAMPLE' : 'Bearer sk-ant-FAKE-EXAMPLE');
    expect(String(call.headers['anthropic-beta'])).toContain('server-side-fallback-2026-07-01');
    expect(JSON.parse(call.body)).toMatchObject({ model: 'claude-opus-5-5', fallbacks: 'default', output_config: { effort: 'medium' } });
    const spend = ((await get('/api/ai/cloud').expect(200)).body as { spend: { usd: number; calls: number } }).spend;
    expect(spend.usd).toBeCloseTo(0.008, 6); // 1000 × $4/M + 200 × $20/M
    cloudAnswers.push({ text: '', stop: 'refusal' });
    const refused = await send('post', `${P}/hypotheses/${h.id}/review`).send({}).expect(409);
    expect(refused.body.message).toMatch(/declined this request \(cyber\)/);
  });

  it('stops at the monthly limit', async () => {
    await send('put', '/api/ai/cloud/limit').send({ monthlyLimitUsd: 0.001 }).expect(200);
    const x = await anExchange();
    const r = await send('post', `${P}/exchanges/${x.id}/ask`).send({}).expect(409);
    expect(r.body.message).toMatch(/limit \(\$0\.001\) is reached/);
    await send('put', '/api/ai/cloud/limit').send({ monthlyLimitUsd: null }).expect(200);
  });

  it('a company policy file switches cloud models off, or allows only some providers', async () => {
    writeFileSync(process.env['SCOPELACE_POLICY_FILE']!, JSON.stringify({ cloudModels: 'allowed', allowedProviders: ['anthropic', 'bedrock'], maxMonthlyUsd: 50 }));
    await send('post', '/api/ai/cloud/providers').send({ preset: 'deepseek', model: 'some-model', apiKey: 'sk-FAKE-EXAMPLE' }).expect(403);
    const o = (await get('/api/ai/cloud').expect(200)).body as { presets: { id: string }[]; effectiveLimitUsd: number; providers: { preset: string; blocked: string | null }[] };
    expect(o.presets.map((p) => p.id)).toEqual(['anthropic', 'bedrock']);
    expect(o.effectiveLimitUsd).toBe(50);
    expect(o.providers.find((p) => p.preset === 'openai')!.blocked).toMatch(/not allowed/);
    writeFileSync(process.env['SCOPELACE_POLICY_FILE']!, JSON.stringify({ cloudModels: 'off' }));
    const x = await anExchange();
    await send('post', `${P}/exchanges/${x.id}/ask`).send({}).expect(403);
    writeFileSync(process.env['SCOPELACE_POLICY_FILE']!, '{ not json');
    expect(((await get('/api/ai/cloud').expect(200)).body as { policy: { cloudModels: string } }).policy.cloudModels).toBe('off');
    rmSync(process.env['SCOPELACE_POLICY_FILE']!);
  });

  it('switched off, the program goes back to the local model; removing a provider removes its key', async () => {
    await send('put', `${P}/cloud`).send({ enabled: false }).expect(200);
    const x = await anExchange();
    const seenBefore = cloudSeen.length;
    expect((await send('post', `${P}/exchanges/${x.id}/ask`).send({}).expect(201)).body.model).toBe('qwen3:8b');
    expect(cloudSeen).toHaveLength(seenBefore);
    await send('delete', `/api/ai/cloud/providers/${openai}`).expect(200);
    expect(existsSync(join(dir, 'cloud-keys', `${openai}.key`))).toBe(false);
  });
});

import { jobError } from '../src/ai/ai.service';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AiService } from '../src/ai/ai.service';
import { OllamaClient } from '../src/ai/ollama.client';
import { createApp } from '../src/app.factory';
import { migrate, signIn } from './helpers';
import { loadConfig, type AppConfig } from '../src/config';
import { PrismaService } from '../src/prisma/prisma.service';

const root = resolve(__dirname, '..', '..', '..');
const scope = JSON.parse(readFileSync(join(root, 'examples/scopes/shoplab.scope.json'), 'utf8')) as Record<string, unknown>;
const har = readFileSync(join(root, 'examples/synthetic-traffic/shoplab-basic.har'));

const GOOD = {
  category: 'access-control',
  summary: 'Order lookup by sequential numeric ID',
  riskSignals: ['numeric id in path'],
  hypotheses: [{ title: 'Possible IDOR on orders', rationale: 'Orders 1001 and 1002 have different owners', confidence: 0.7, verify: ['As user A, request an order owned by user B'] }],
};
let mode: 'good' | 'bad' | 'invented' = 'good';
const received: string[] = [];
let ollama: Server;
let dir: string;
let config: AppConfig;
let app: INestApplication;
let cookie = '';

const host = () => `127.0.0.1:${config.port}`;
const get = (p: string) => request(app.getHttpServer()).get(p).set('Host', host()).set('Cookie', cookie);
const post = (p: string) => request(app.getHttpServer()).post(p).set('Host', host()).set('Cookie', cookie).set('X-ScopeLace-Client', '1');
const drain = async () => {
  const ai = app.get(AiService);
  while (await ai.runNext()) {
    /* run every queued job */
  }
};

beforeAll(async () => {
  ollama = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'qwen3:8b' }, { name: 'qwen3-coder:30b' }] }));
      received.push(body);
      // Like a careful model: quote the first request line of the samples it was shown.
      const prompt = (JSON.parse(body) as { messages?: { content: string }[] }).messages?.map((m) => m.content).join('\n') ?? '';
      const quote = /--- sample 1 ---\n([^\n]+)/.exec(prompt)?.[1] ?? 'none';
      const reply = mode === 'invented' ? { ...GOOD, hypotheses: [{ ...GOOD.hypotheses[0], title: 'Invented', observed: ['X-Debug-Mode: enabled'] }] } : { ...GOOD, hypotheses: GOOD.hypotheses.map((h) => ({ ...h, observed: [quote] })) };
      const content = mode === 'bad' ? 'Sure! Here is my analysis without JSON.' : JSON.stringify(reply);
      res.end(JSON.stringify({ message: { role: 'assistant', content } }));
    });
  });
  await new Promise<void>((r) => ollama.listen(0, '127.0.0.1', r));
  dir = mkdtempSync(join(tmpdir(), 'scopelace-ai-test-'));
  const env = {
    ...process.env,
    SCOPELACE_DATA_DIR: dir,
    DATABASE_URL: `file:${join(dir, 'ai.db')}`,
    SCOPELACE_OLLAMA_URL: `http://127.0.0.1:${(ollama.address() as AddressInfo).port}`,
    SCOPELACE_AI_WORKER: '0',
    SCOPELACE_AUTO_ANALYSIS: '0',
    SCOPELACE_AI_QUEUE_CAP: '8',
    PRISMA_HIDE_UPDATE_MESSAGE: '1',
  };
  migrate(env);
  config = loadConfig(env);
  app = await createApp(config, false);
  await app.init();
  cookie = await signIn(app, host());
  await post('/api/programs').send(scope).expect(201);
  await post('/api/programs/shoplab-local/imports').attach('file', har, 'shoplab-basic.har').expect(201);
});

afterAll(async () => {
  await app?.close();
  ollama?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

const endpointId = async (path: string) =>
  ((await get('/api/programs/shoplab-local/endpoints').expect(200)).body as { id: string; pathTemplate: string }[]).find((e) => e.pathTemplate === path)!.id;

describe('no cloud calls', () => {
  it('refuses a model endpoint that is not on this machine', () => {
    expect(() => new OllamaClient({ ...config, ollamaUrl: 'https://api.example.com' })).toThrow(/loopback/);
    expect(() => new OllamaClient({ ...config, ollamaUrl: 'http://10.0.0.5:11434' })).toThrow(/loopback/);
  });

  it('reports the local status, and that Claude is used only on request', async () => {
    const res = await get('/api/ai/status').expect(200);
    expect(res.body.ollama.reachable).toBe(true);
    expect(res.body.roles).toEqual([
      { role: 'triage', model: 'qwen3:8b', installed: true },
      { role: 'deep', model: 'qwen3-coder:30b', installed: true },
      { role: 'second-opinion', model: 'qwen3:32b', installed: false, optional: true },
    ]);
    expect(res.body.cloud).toMatch(/only on request/);
    // Routine tasks always route to a local model, never to Claude.
    expect(res.body.roles.map((r: { model: string }) => r.model)).not.toContain('claude-code');
  });
});

describe('routing and jobs', () => {
  it('routes triage of every endpoint to the fast model', async () => {
    const res = await post('/api/programs/shoplab-local/ai/jobs').send({ task: 'triage' }).expect(201);
    expect(res.body).toMatchObject({ queued: 5, model: 'qwen3:8b', reason: 'Routine triage goes to the fast model' });
  });

  it('enforces the per-program queue budget', async () => {
    await post('/api/programs/shoplab-local/ai/jobs').send({ task: 'triage' }).expect(409);
  });

  it('runs jobs, sending only redacted and fenced traffic', async () => {
    await drain();
    const jobs = (await get('/api/programs/shoplab-local/ai/jobs').expect(200)).body as { status: string; latencyMs: number }[];
    expect(jobs.every((j) => j.status === 'done')).toBe(true);
    expect(received).toHaveLength(5);
    for (const body of received) {
      expect(body).not.toMatch(/FAKE|EXAMPLE|alice@example\.com|eyJhbGci/);
      expect(body).toContain('UNTRUSTED_TRAFFIC');
      expect(JSON.parse(body).think).toBe(false);
    }
    expect(received.some((b) => b.includes('[REDACTED:jwt:'))).toBe(true);
  });

  it('stores AI hypotheses as unverified', async () => {
    const res = await get('/api/programs/shoplab-local/hypotheses').expect(200);
    expect(res.body).toHaveLength(5);
    expect(res.body.every((h: { status: string; model: string }) => h.status === 'unverified' && h.model === 'qwen3:8b')).toBe(true);
  });

  it('routes deep analysis to the coder model, and falls back for a missing second opinion', async () => {
    const id = await endpointId('/api/orders/{id}');
    const deep = await post('/api/programs/shoplab-local/ai/jobs').send({ task: 'deep', endpointIds: [id] }).expect(201);
    expect(deep.body.model).toBe('qwen3-coder:30b');
    const second = await post('/api/programs/shoplab-local/ai/jobs').send({ task: 'second-opinion', endpointIds: [id] }).expect(201);
    expect(second.body.reason).toMatch(/not installed; using qwen3-coder:30b/);
    await drain();
  });

  it('refuses an override to a model that is not installed locally', async () => {
    await post('/api/programs/shoplab-local/ai/jobs').send({ task: 'triage', model: 'claude-opus-5-5' }).expect(400);
  });

  it('marks invalid model output as failed instead of guessing, and can retry', async () => {
    mode = 'bad';
    const id = await endpointId('/api/login');
    await post('/api/programs/shoplab-local/ai/jobs').send({ task: 'triage', endpointIds: [id] }).expect(201);
    await drain();
    const failed = ((await get('/api/programs/shoplab-local/ai/jobs').expect(200)).body as { id: string; status: string; error: string }[])[0]!;
    expect(failed.status).toBe('failed');
    expect(failed.error).toMatch(/JSON/);
    mode = 'good';
    await post(`/api/ai/jobs/${failed.id}/retry`).expect(201);
    await drain();
    expect((await get(`/api/ai/jobs/${failed.id}`).expect(200)).body.status).toBe('done');
  });

  it('cancels a queued job and resumes interrupted ones', async () => {
    const id = await endpointId('/api/products');
    await post('/api/programs/shoplab-local/ai/jobs').send({ task: 'triage', endpointIds: [id] }).expect(201);
    const queued = ((await get('/api/programs/shoplab-local/ai/jobs').expect(200)).body as { id: string; status: string }[])[0]!;
    await post(`/api/ai/jobs/${queued.id}/cancel`).expect(201);
    expect((await get(`/api/ai/jobs/${queued.id}`).expect(200)).body.status).toBe('cancelled');

    const prisma = app.get(PrismaService);
    await prisma.aiJob.update({ where: { id: queued.id }, data: { status: 'running' } });
    expect(await app.get(AiService).resumeInterrupted()).toBe(1);
    expect((await get(`/api/ai/jobs/${queued.id}`).expect(200)).body.status).toBe('queued');
    await post(`/api/ai/jobs/${queued.id}/cancel`).expect(201);
  });
});

describe('human decisions', () => {
  it('requires evidence notes to confirm, and records the decision', async () => {
    const [h] = (await get('/api/programs/shoplab-local/hypotheses').expect(200)).body as { id: string }[];
    await post(`/api/hypotheses/${h!.id}/decision`).send({ status: 'confirmed' }).expect(400);
    const ok = await post(`/api/hypotheses/${h!.id}/decision`)
      .send({ status: 'confirmed', severity: 'high', notes: 'Reproduced: user-1001 token reads order 1002. Contact alice@example.com.' })
      .expect(201);
    expect(ok.body).toMatchObject({ status: 'confirmed', severity: 'high' });
    expect(ok.body.notes).not.toContain('alice@example.com');
    const audit = (await get('/api/audit').expect(200)).body as { action: string }[];
    expect(audit.some((a) => a.action === 'hypothesis.confirmed')).toBe(true);
  });

  it('accepts a manual hypothesis', async () => {
    const id = await endpointId('/api/cart/coupon');
    const res = await post('/api/programs/shoplab-local/hypotheses')
      .send({ endpointId: id, title: 'Coupon reuse', rationale: 'Same code may apply twice', verify: ['Apply WELCOME10 twice'] })
      .expect(201);
    expect(res.body).toMatchObject({ source: 'manual', status: 'unverified' });
  });
});

describe('Claude handoff', () => {
  it('prepares redacted text and records the copy only after confirmation', async () => {
    const id = await endpointId('/api/orders/{id}');
    const preview = await get(`/api/programs/shoplab-local/endpoints/${id}/handoff`).expect(200);
    expect(preview.body.markdown).toContain('[REDACTED:jwt:');
    expect(preview.body.markdown).not.toMatch(/FAKE|EXAMPLE|eyJhbGci/);
    expect(preview.body.markdown).toContain('untrusted data');
    await post(`/api/programs/shoplab-local/endpoints/${id}/handoff`).send({}).expect(400);
    await post(`/api/programs/shoplab-local/endpoints/${id}/handoff`).send({ confirm: true }).expect(201);
    const audit = (await get('/api/audit').expect(200)).body as { action: string }[];
    expect(audit[0]!.action).toBe('claude.handoff-copied');
  });
});

describe('kill switch', () => {
  it('blocks new AI jobs', async () => {
    await post('/api/programs/shoplab-local/kill-switch').send({ on: true }).expect(201);
    await post('/api/programs/shoplab-local/ai/jobs').send({ task: 'triage' }).expect(409);
  });
});

describe('evidence and feedback', () => {
  it('drops ideas whose quotes are not in the traffic, and counts them per model', async () => {
    const before = ((await get('/api/programs/shoplab-local/hypotheses').expect(200)).body as unknown[]).length;
    mode = 'invented';
    const id = await endpointId('/api/orders/{id}');
    await post('/api/programs/shoplab-local/kill-switch').send({ on: false }).expect(201);
    await post('/api/programs/shoplab-local/ai/jobs').send({ task: 'triage', endpointIds: [id] }).expect(201);
    await drain();
    mode = 'good';
    const after = (await get('/api/programs/shoplab-local/hypotheses').expect(200)).body as { title: string; model: string; strength: string | null; grounding: { observed: { found: boolean }[]; exampleIds: string[] } | null; id: string }[];
    expect(after).toHaveLength(before);
    expect(after.some((h) => h.title === 'Invented')).toBe(false);
    const kept = after.find((h) => h.grounding && h.model === 'qwen3:8b')!;
    expect(kept.strength).toBe('some');
    expect(kept.grounding!.observed[0]!.found).toBe(true);
    expect(kept.grounding!.exampleIds.length).toBeGreaterThan(0);

    await post(`/api/hypotheses/${kept.id}/feedback`).send({ verdict: 'not-useful', reason: 'static data' }).expect(201);
    await post(`/api/hypotheses/${kept.id}/feedback`).send({ verdict: 'maybe' }).expect(400);
    const scores = (await get('/api/ai/model-scores?programId=shoplab-local').expect(200)).body as { model: string; notUseful: number; dropped: number }[];
    const mine = scores.find((s) => s.model === 'qwen3:8b')!;
    expect(mine.notUseful).toBe(1);
    expect(mine.dropped).toBeGreaterThanOrEqual(1);
  });
});

describe('scorecard', () => {
  it('scores hypotheses against an answer key', async () => {
    await post('/api/programs/shoplab-local/kill-switch').send({ on: false }).expect(201);
    const key = JSON.parse(readFileSync(join(root, 'labs/shoplab/answer-key.json'), 'utf8')) as Record<string, unknown>;
    await request(app.getHttpServer()).put('/api/programs/shoplab-local/answer-key').set('Host', host()).set('Cookie', cookie).set('X-ScopeLace-Client', '1').send({ ...key, bugs: 'nope' }).expect(400);
    await request(app.getHttpServer()).put('/api/programs/shoplab-local/answer-key').set('Host', host()).set('Cookie', cookie).set('X-ScopeLace-Client', '1').send(key).expect(200);
    const card = (await get('/api/programs/shoplab-local/scorecard').expect(200)).body;
    const sl1 = card.bugs.find((b: { id: string }) => b.id === 'SL-1');
    expect(sl1).toMatchObject({ endpointSeen: true, detected: true });
    expect(sl1.detectedBy).toEqual(expect.arrayContaining(['qwen3:8b', 'qwen3-coder:30b']));
    expect(card.summary.bugs).toBe(4);
    expect(card.models.find((m: { model: string }) => m.model === 'qwen3:8b').hypotheses).toBeGreaterThan(0);
  });

  it('tests one model on the lab: triage of the endpoints with known bugs, with that model', async () => {
    await post('/api/programs/shoplab-local/ai/lab-test').send({}).expect(400);
    const r = (await post('/api/programs/shoplab-local/ai/lab-test').send({ model: 'qwen3-coder:30b' }).expect(201)).body as { queued: number; model: string };
    expect(r.model).toBe('qwen3-coder:30b');
    expect(r.queued).toBeGreaterThan(0);
    const jobs = (await get('/api/programs/shoplab-local/ai/jobs').expect(200)).body as { reason: string; model: string }[];
    expect(jobs.filter((j) => j.reason.startsWith('Lab test')).every((j) => j.model === 'qwen3-coder:30b')).toBe(true);
    await drain();
  });
});

describe('why a model job failed, in words', () => {
  it('names the first format problem instead of dumping validation output', () => {
    // The shape the format check throws (a ZodError), as parseTriage reports it.
    const err = Object.assign(new Error('[{"code":"invalid_type"}]'), { name: 'ZodError', issues: [{ path: ['hypotheses', 0, 'verify'], message: 'Invalid input: expected array, received string' }, { path: ['summary'], message: 'Required' }] });
    const text = jobError(err);
    expect(text).toMatch(/^The model answered, but not in the format ScopeLace reads \(hypotheses\.0\.verify: .+, and 1 more\)/);
    expect(text).not.toContain('"code"');
    expect(jobError(new SyntaxError('Unexpected token'))).toMatch(/not readable JSON/);
    expect(jobError(new Error('Ollama not reachable'))).toBe('Ollama not reachable');
  });
});

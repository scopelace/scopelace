import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.factory';
import { loadConfig, type AppConfig } from '../src/config';
import { migrate, signIn } from './helpers';

/* Scope from a policy: a (fake) local model proposes, ScopeLace checks every target against the text. */

let dir: string;
let config: AppConfig;
let app: INestApplication;
let cookie = '';
let ollama: Server;
const answers: string[] = [];
const host = () => `127.0.0.1:${config.port}`;
const send = (p: string) => request(app.getHttpServer()).post(p).set('Host', host()).set('X-ScopeLace-Client', '1').set('Cookie', cookie);

const POLICY = `Example Corp bug bounty.
In scope: *.example.com and api.example.com.
Out of scope: status.example.com.
Every request must include the header X-Bug-Bounty: <your username>. Do not exceed 300 requests per minute.`;

beforeAll(async () => {
  ollama = createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'qwen3:8b' }] }));
      res.end(JSON.stringify({ message: { content: answers.shift() ?? '{}' } }));
    });
  });
  await new Promise<void>((r) => ollama.listen(0, '127.0.0.1', r));
  dir = mkdtempSync(join(tmpdir(), 'scopelace-scope-draft-'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SCOPELACE_DATA_DIR: dir,
    DATABASE_URL: `file:${join(dir, 'd.db')}`,
    SCOPELACE_AI_WORKER: '0',
    SCOPELACE_AUTO_ANALYSIS: '0',
    SCOPELACE_CAIDO_WATCH_MS: '3600000',
    SCOPELACE_INBOX_DIR: join(dir, 'inbox'),
    SCOPELACE_INBOX_POLL_MS: '3600000',
    SCOPELACE_OLLAMA_URL: `http://127.0.0.1:${(ollama.address() as { port: number }).port}`,
    PRISMA_HIDE_UPDATE_MESSAGE: '1',
  };
  migrate(env);
  config = loadConfig(env);
  app = await createApp(config, false);
  await app.init();
  cookie = await signIn(app, host());
});

afterAll(async () => {
  await app?.close();
  ollama?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('scope from a policy', () => {
  it('proposes targets, flags ones not in the text, drops invalid ones and unsafe headers', async () => {
    answers.push(JSON.stringify({
      name: 'Example Corp',
      include: ['*.example.com', 'api.example.com', 'invented.test', 'not a host!'],
      exclude: ['status.example.com'],
      requiredHeaders: [{ name: 'X-Bug-Bounty', value: '<your username>' }, { name: 'Authorization', value: 'x' }],
      userAgent: '',
      maxRequestsPerSecond: 5,
      notes: 'No automated scanners on checkout.',
    }));
    const r = (await send('/api/ai/scope-draft').send({ policy: POLICY }).expect(201)).body;
    expect(r.name).toBe('Example Corp');
    expect(r.include).toEqual([
      { target: '*.example.com', inText: true },
      { target: 'api.example.com', inText: true },
      { target: 'invented.test', inText: false },
    ]);
    expect(r.exclude).toEqual([{ target: 'status.example.com', inText: true }]);
    expect(r.requiredHeaders).toEqual([{ name: 'X-Bug-Bounty', value: '<your username>' }]);
    expect(r.maxRequestsPerSecond).toBe(5);
    expect(r.warnings.join('\n')).toMatch(/invented\.test" does not appear/);
    expect(r.warnings.join('\n')).toMatch(/Dropped target "not a host!"/);
    expect(r.warnings.join('\n')).toMatch(/Dropped header "Authorization"/);
  });

  it('asks for real policy text and says so when the model answers nonsense', async () => {
    await send('/api/ai/scope-draft').send({ policy: 'too short' }).expect(400);
    answers.push('I cannot help with that');
    await send('/api/ai/scope-draft').send({ policy: POLICY }).expect(409);
  });
});

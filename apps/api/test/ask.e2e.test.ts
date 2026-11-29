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

/* Ask about one request: a (fake) local model; what it is sent is masked and fenced; its answer is validated. */

const P = '/api/programs/teamboard-demo';
let dir: string;
let config: AppConfig;
let app: INestApplication;
let cookie = '';
let ollama: Server;
const answers: string[] = [];
const seen: string[] = [];
const host = () => `127.0.0.1:${config.port}`;
const get = (p: string) => request(app.getHttpServer()).get(p).set('Host', host()).set('Cookie', cookie);
const send = (p: string) => request(app.getHttpServer()).post(p).set('Host', host()).set('X-ScopeLace-Client', '1').set('Cookie', cookie);

beforeAll(async () => {
  ollama = createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'qwen3:8b' }] }));
      seen.push(b);
      res.end(JSON.stringify({ message: { content: answers.shift() ?? '{}' } }));
    });
  });
  await new Promise<void>((r) => ollama.listen(0, '127.0.0.1', r));
  dir = mkdtempSync(join(tmpdir(), 'scopelace-ask-'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SCOPELACE_DATA_DIR: dir,
    DATABASE_URL: `file:${join(dir, 'a.db')}`,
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
  await send('/api/labs/teamboard/load').expect(201);
});

afterAll(async () => {
  await app?.close();
  ollama?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('ask about a request', () => {
  it('sends the model the masked, fenced request and the masked question, and returns validated advice', async () => {
    const x = ((await get(`${P}/exchanges?take=50`).expect(200)).body as { id: string; status: number }[]).find((r) => r.status === 200)!;
    answers.push(JSON.stringify({
      summary: 'Reads one task.',
      risk: { level: 'high', why: 'The task id decides what is returned.' },
      answer: 'The task id in the path decides which task is returned.',
      sensitive: [{ part: 'path {id}', why: 'object identifier' }, { nope: true }],
      checks: [{ check: 'Request the same task as another member', why: 'Ownership may not be checked', expect: '403 or 404' }],
      extra: 'ignored',
    }));
    // A synthetic token, built from parts so it never appears whole in the source.
    const token = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxIn0', 'FAKE-signature-EXAMPLE'].join('.');
    const r = (await send(`${P}/exchanges/${x.id}/ask`).send({ question: `Is my token ${token} relevant?` }).expect(201)).body;
    expect(r).toMatchObject({ model: 'qwen3:8b', summary: 'Reads one task.', sensitive: [{ part: 'path {id}', why: 'object identifier' }], checks: [{ expect: '403 or 404' }] });
    expect(r).not.toHaveProperty('extra');
    expect(r.risk).toEqual({ level: 'high', why: 'The task id decides what is returned.' });
    const sent = seen.at(-1)!;
    expect(sent).toContain('UNTRUSTED_TRAFFIC');
    expect(sent).not.toMatch(/eyJhbGciOiJIUzI1NiJ9\.eyJzdWIiOiIxIn0/);
    expect(sent).toContain('[REDACTED:');
  });

  it('says so when the model is unhelpful, and refuses requests from elsewhere', async () => {
    const x = ((await get(`${P}/exchanges?take=5`).expect(200)).body as { id: string }[])[0]!;
    answers.push('{"summary": "", "checks": []}');
    await send(`${P}/exchanges/${x.id}/ask`).send({}).expect(409);
    await send(`${P}/exchanges/not-a-request/ask`).send({}).expect(404);
  });
});

describe('review a finding', () => {
  it('sends the finding and its facts fenced and masked, and returns a validated review', async () => {
    const eps = (await get(`${P}/endpoints`).expect(200)).body as { id: string }[];
    const token = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIyIn0', 'FAKE-signature-EXAMPLE'].join('.');
    const made = (await send(`${P}/hypotheses`).send({ endpointId: eps[0]!.id, title: 'Members read other workspaces', rationale: `Seen with token ${token}`, verify: ['Sign in as bob', 'Open task 7'] }).expect(201)).body as { id: string };
    answers.push(JSON.stringify({
      verdict: 'weak', why: 'No proof request is linked.', answer: '',
      missing: ['A request as the other member'], confirm: [{ check: 'Open the task as a member of another workspace', expect: '403 or 404' }, { bad: 1 }],
      suggested: { expected: '403 for non-members', actual: '200 with the task', steps: ['Sign in as bob', 'GET the task of workspace A'] },
    }));
    const r = (await send(`${P}/hypotheses/${made.id}/review`).send({}).expect(201)).body;
    expect(r).toMatchObject({ model: 'qwen3:8b', verdict: 'weak', evidence: 0, confirm: [{ expect: '403 or 404' }], suggested: { expected: '403 for non-members' } });
    expect(r.confirm).toHaveLength(1);
    const sent = seen.at(-1)!;
    expect(sent).toContain('Members read other workspaces');
    expect(sent).toContain('no captured request is linked');
    expect(sent).not.toContain('eyJzdWIiOiIyIn0');
    answers.push('not json');
    await send(`${P}/hypotheses/${made.id}/review`).send({ question: 'And now?' }).expect(409);
    await send(`${P}/hypotheses/nope/review`).send({}).expect(404);
  });
});

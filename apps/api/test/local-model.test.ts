import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OllamaClient } from '../src/ai/ollama.client';
import { loadConfig } from '../src/config';

/* An OpenAI-compatible model server on this machine (LM Studio, llama.cpp, vLLM, Jan), faked. */

let server: Server;
let url = '';
const seen: { path: string; body: Record<string, unknown> }[] = [];
let rejectJsonFormat = false;

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c: Buffer) => (raw += c.toString()));
    req.on('end', () => {
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      seen.push({ path: req.url ?? '', body });
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'qwen2.5-7b-instruct' }, { id: 'llama-3.1-8b' }] }));
      if (req.url === '/v1/chat/completions') {
        if (rejectJsonFormat && body.response_format) {
          res.statusCode = 400;
          return res.end(JSON.stringify({ error: 'response_format not supported' }));
        }
        return res.end(JSON.stringify({ choices: [{ message: { content: '<think>let me see</think>{"ok":true}' } }] }));
      }
      res.statusCode = 404;
      res.end('{}');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const client = (env: Record<string, string>) => new OllamaClient(loadConfig({ DATABASE_URL: 'file:/tmp/x.db', ...env }));

describe('OpenAI-compatible local model server', () => {
  it('lists the loaded models, with "auto" for the first one', async () => {
    const c = client({ SCOPELACE_MODEL_API: 'openai', SCOPELACE_MODEL_URL: url });
    expect(c.api).toBe('openai');
    expect(await c.installed()).toEqual(['qwen2.5-7b-instruct', 'llama-3.1-8b', 'auto']);
  });

  it('chats with "auto" as the first model, asks for JSON, and drops the model\'s thinking', async () => {
    const c = client({ SCOPELACE_MODEL_API: 'openai', SCOPELACE_MODEL_URL: url });
    seen.length = 0;
    const r = await c.chat('auto', 'system text', 'user text');
    expect(r.content).toBe('{"ok":true}');
    const call = seen.find((x) => x.path === '/v1/chat/completions')!;
    expect(call.body).toMatchObject({ model: 'qwen2.5-7b-instruct', temperature: 0.2, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: 'system text' }, { role: 'user', content: 'user text' }] });
  });

  it('asks again without response_format when the server does not take it', async () => {
    rejectJsonFormat = true;
    const c = client({ SCOPELACE_MODEL_API: 'openai', SCOPELACE_MODEL_URL: url });
    seen.length = 0;
    expect((await c.chat('llama-3.1-8b', 's', 'u')).content).toBe('{"ok":true}');
    const calls = seen.filter((x) => x.path === '/v1/chat/completions');
    expect(calls.map((x) => 'response_format' in x.body)).toEqual([true, false]);
    rejectJsonFormat = false;
  });

  it('defaults roles to "auto" and the LM Studio port in OpenAI mode, and keeps Ollama as the default', () => {
    const o = loadConfig({ DATABASE_URL: 'file:/tmp/x.db', SCOPELACE_MODEL_API: 'openai' });
    expect(o).toMatchObject({ modelApi: 'openai', ollamaUrl: 'http://127.0.0.1:1234', models: { triage: 'auto', deep: 'auto', secondOpinion: 'auto' } });
    expect(loadConfig({ DATABASE_URL: 'file:/tmp/x.db', SCOPELACE_MODEL_API: 'openai', SCOPELACE_MODEL_TRIAGE: 'my-model' }).models.triage).toBe('my-model');
    expect(loadConfig({ DATABASE_URL: 'file:/tmp/x.db' })).toMatchObject({ modelApi: 'ollama', ollamaUrl: 'http://127.0.0.1:11434', models: { triage: 'qwen3:8b' } });
    expect(() => loadConfig({ DATABASE_URL: 'file:/tmp/x.db', SCOPELACE_MODEL_API: 'cloud' })).toThrow(/^SCOPELACE_MODEL_API must be "ollama" or "openai"/);
  });

  it('refuses a model server that is not on this machine', () => {
    expect(() => client({ SCOPELACE_MODEL_API: 'openai', SCOPELACE_MODEL_URL: 'https://api.example.com' })).toThrow(/must be on this machine/);
  });
});

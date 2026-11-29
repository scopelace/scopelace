import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config';
import { applySavedModelServer } from './model-settings';

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/** Throws unless the URL points at this machine: ScopeLace never sends traffic to a cloud model by itself. */
export function assertLoopback(url: string): URL {
  const u = new URL(url);
  if (!LOOPBACK.has(u.hostname) || (u.protocol !== 'http:' && u.protocol !== 'https:')) {
    throw new Error(`Model endpoint must be on this machine (loopback); refusing ${u.protocol}//${u.host}`);
  }
  return u;
}

export interface ChatResult {
  content: string;
  latencyMs: number;
}

/** Models that reason aloud put it in <think>…</think> before the answer: only the answer is kept. */
const stripThinking = (s: string) => s.replace(/<think>[\s\S]*?<\/think>/g, '').trim();

/**
 * The local model server: Ollama, or any OpenAI-compatible server on this
 * machine (LM Studio, llama.cpp server, vLLM, Jan), chosen with
 * SCOPELACE_MODEL_API. Only loopback addresses are accepted either way.
 */
@Injectable()
export class OllamaClient {
  private loaded: string[] = [];

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    applySavedModelServer(config);
    assertLoopback(config.ollamaUrl);
  }

  /** Read on every call: the server can be changed in Settings while the app runs. */
  private get base(): URL {
    return assertLoopback(this.config.ollamaUrl);
  }

  /** Called after Settings saves a new server, so "auto" picks from the new one. */
  forget(): void {
    this.loaded = [];
  }

  /** Headers for every call: the key goes only to the local server it was set for. */
  private get headers(): Record<string, string> {
    return { 'Content-Type': 'application/json', ...(this.config.modelApiKey && { Authorization: `Bearer ${this.config.modelApiKey}` }) };
  }

  /** The models a server offers, without saving anything: the "Test" button in Settings. */
  static async probe(api: 'ollama' | 'openai', url: string, key?: string): Promise<string[]> {
    const base = assertLoopback(url);
    const res = await fetch(new URL(api === 'openai' ? '/v1/models' : '/api/tags', base), { signal: AbortSignal.timeout(5_000), ...(key && { headers: { Authorization: `Bearer ${key}` } }) });
    if (res.status === 401 || res.status === 403) throw new Error(`The model server answered ${res.status}: it wants an API key, or a different one`);
    if (!res.ok) throw new Error(`The model server answered ${res.status}`);
    const body = (await res.json()) as { data?: { id: string }[]; models?: { name: string }[] };
    return api === 'openai' ? (body.data ?? []).map((m) => m.id) : (body.models ?? []).map((m) => m.name);
  }

  get baseUrl(): string {
    return this.base.origin;
  }

  get api(): 'ollama' | 'openai' {
    return this.config.modelApi;
  }

  /** Model names the server offers; with an OpenAI-compatible server "auto" stands for the first one. */
  async installed(): Promise<string[]> {
    if (this.api === 'openai') {
      const res = await fetch(new URL('/v1/models', this.base), { signal: AbortSignal.timeout(5_000), headers: this.headers });
      if (!res.ok) throw new Error(`The model server answered ${res.status}`);
      const body = (await res.json()) as { data?: { id: string }[] };
      this.loaded = (body.data ?? []).map((m) => m.id);
      return this.loaded.length ? [...this.loaded, 'auto'] : [];
    }
    const res = await fetch(new URL('/api/tags', this.base), { signal: AbortSignal.timeout(5_000), headers: this.headers });
    if (!res.ok) throw new Error(`Ollama answered ${res.status}`);
    const body = (await res.json()) as { models?: { name: string }[] };
    return (body.models ?? []).map((m) => m.name);
  }

  async chat(model: string, system: string, user: string, signal?: AbortSignal): Promise<ChatResult> {
    return this.api === 'openai' ? this.chatOpenAi(model, system, user, signal) : this.chatOllama(model, system, user, signal);
  }

  private async chatOpenAi(model: string, system: string, user: string, signal?: AbortSignal): Promise<ChatResult> {
    const started = Date.now();
    if (model === 'auto') {
      if (!this.loaded.length) await this.installed();
      const first = this.loaded[0];
      if (!first) throw new Error('The model server has no model loaded');
      model = first;
    }
    const timeout = AbortSignal.timeout(this.config.aiTimeoutMs);
    const send = (json: boolean) =>
      fetch(new URL('/v1/chat/completions', this.base), {
        method: 'POST',
        headers: this.headers,
        body: JSON.stringify({
          model,
          temperature: 0.2,
          stream: false,
          ...(json && { response_format: { type: 'json_object' } }),
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        }),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    let res = await send(true);
    // Some servers do not take response_format: the prompts already ask for JSON, so ask again without it.
    if (res.status === 400 || res.status === 422) res = await send(false);
    if (!res.ok) throw new Error(`The model server answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    return { content: stripThinking(body.choices?.[0]?.message?.content ?? ''), latencyMs: Date.now() - started };
  }

  private async chatOllama(model: string, system: string, user: string, signal?: AbortSignal): Promise<ChatResult> {
    const started = Date.now();
    const timeout = AbortSignal.timeout(this.config.aiTimeoutMs);
    const res = await fetch(new URL('/api/chat', this.base), {
      method: 'POST',
      headers: this.headers,
      body: JSON.stringify({
        model,
        stream: false,
        format: 'json',
        think: false,
        options: { temperature: 0.2, num_ctx: 8192 },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!res.ok) throw new Error(`Ollama answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const body = (await res.json()) as { message?: { content?: string } };
    return { content: body.message?.content ?? '', latencyMs: Date.now() - started };
  }
}

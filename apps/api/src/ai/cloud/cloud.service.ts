import Anthropic from '@anthropic-ai/sdk';
import { AnthropicBedrockMantle } from '@anthropic-ai/bedrock-sdk';
import AnthropicFoundry from '@anthropic-ai/foundry-sdk';
import AnthropicVertex from '@anthropic-ai/vertex-sdk';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import type { Redactor } from '@scopelace/core';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AuditService } from '../../audit/audit.service';
import { REDACTOR } from '../../common/redactor.provider';
import { readSecretFile, removeSecretFile, writeSecretFile } from '../../common/secret-file';
import { APP_CONFIG, type AppConfig } from '../../config';
import { assertLoopback } from '../ollama.client';
import { baseUrlFor, checkProject, checkRegion, checkResource, CLOUD_JOBS, type CloudJob, KNOWN_PRICES, PRESET_IDS, PRESETS, type PresetId } from './providers';

/*
 * Cloud models, opt-in. Nothing is sent anywhere until a provider is added
 * here AND switched on for a program with your password; then only the jobs
 * you picked for that program go to it, with the same masked prompts the
 * local model gets, masked once more on the way out. Every call is written to
 * the audit log with its size and estimated cost, a monthly limit stops the
 * calls once reached, and a company policy file can switch all of it off.
 */

export interface CloudProvider {
  id: string;
  preset: PresetId;
  model: string;
  region?: string | undefined;
  resource?: string | undefined;
  project?: string | undefined;
  /** USD per million tokens, when the user typed them or the model is known. */
  priceIn?: number | undefined;
  priceOut?: number | undefined;
}

interface Settings {
  providers: CloudProvider[];
  monthlyLimitUsd: number | null;
}

export interface ProgramCloud {
  providerId: string;
  jobs: CloudJob[];
  enabledAt: string;
}

interface Spend {
  month: string;
  usd: number;
  calls: number;
  inTokens: number;
  outTokens: number;
  /** Calls whose cost is not known (no price for the model). */
  unpriced: number;
}

export interface Policy {
  /** "off": no cloud model at all. */
  cloudModels: 'allowed' | 'off';
  /** Only these providers, when set. */
  allowedProviders: PresetId[] | null;
  /** A cap no user setting can raise. */
  maxMonthlyUsd: number | null;
  /** Where the policy came from, for the screen. */
  source: string | null;
}

const SETTINGS = 'cloud-models.json';
const PROGRAMS = 'cloud-programs.json';
const SPEND = 'cloud-spend.json';
const KEYS = 'cloud-keys';
const MODEL = /^[\w.:/@+-]{1,200}$/;
const month = () => new Date().toISOString().slice(0, 7);

function readJson<T>(file: string, fallback: T): T {
  if (!existsSync(file)) return fallback;
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

function writeJson(file: string, value: unknown): void {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  renameSync(tmp, file);
}

export interface CloudReply {
  content: string;
  latencyMs: number;
  model: string;
  provider: string;
  where: string;
}

@Injectable()
export class CloudModelsService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(REDACTOR) private readonly redactor: Redactor,
    private readonly audit: AuditService,
  ) {}

  private file(name: string) {
    return join(this.config.dataDir, name);
  }

  /** Only in tests: a loopback server standing in for every provider. */
  private get testUrl(): string | undefined {
    const u = process.env['SCOPELACE_TEST_CLOUD_URL'];
    if (!u) return undefined;
    assertLoopback(u);
    return u;
  }

  /* ---------- Company policy ---------- */

  /**
   * A read-only file an IT team puts in place: SCOPELACE_POLICY_FILE, or
   * policy.json in the data folder. ScopeLace never writes it. A file that
   * cannot be read switches cloud models off rather than on.
   */
  policy(): Policy {
    const path = process.env['SCOPELACE_POLICY_FILE'] ?? this.file('policy.json');
    if (!existsSync(path)) return { cloudModels: 'allowed', allowedProviders: null, maxMonthlyUsd: null, source: null };
    try {
      const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
      const allowed = Array.isArray(raw['allowedProviders']) ? (raw['allowedProviders'] as unknown[]).filter((p): p is PresetId => typeof p === 'string' && (PRESET_IDS as string[]).includes(p)) : null;
      const cap = typeof raw['maxMonthlyUsd'] === 'number' && raw['maxMonthlyUsd'] >= 0 ? raw['maxMonthlyUsd'] : null;
      return { cloudModels: raw['cloudModels'] === 'off' ? 'off' : 'allowed', allowedProviders: allowed, maxMonthlyUsd: cap, source: path };
    } catch {
      return { cloudModels: 'off', allowedProviders: null, maxMonthlyUsd: null, source: `${path} (could not be read: cloud models are off)` };
    }
  }

  private allowedByPolicy(preset: PresetId): string | null {
    const p = this.policy();
    if (p.cloudModels === 'off') return 'Cloud models are switched off by your organisation’s policy';
    if (p.allowedProviders && !p.allowedProviders.includes(preset)) return `${PRESETS[preset].label} is not allowed by your organisation’s policy`;
    return null;
  }

  /* ---------- Providers ---------- */

  private settings(): Settings {
    const s = readJson<Settings>(this.file(SETTINGS), { providers: [], monthlyLimitUsd: null });
    return { providers: Array.isArray(s.providers) ? s.providers.filter((p) => (PRESET_IDS as string[]).includes(p.preset)) : [], monthlyLimitUsd: typeof s.monthlyLimitUsd === 'number' ? s.monthlyLimitUsd : null };
  }

  private keyFile(id: string) {
    return join(this.config.dataDir, KEYS, `${id}.key`);
  }

  private priceOf(p: CloudProvider): { in: number; out: number } | null {
    if (p.priceIn !== undefined && p.priceOut !== undefined) return { in: p.priceIn, out: p.priceOut };
    return KNOWN_PRICES[p.model] ?? null;
  }

  private describe(p: CloudProvider) {
    const preset = PRESETS[p.preset];
    return { ...p, label: preset.label, where: preset.where(p), connector: preset.connector, hasKey: Boolean(readSecretFile(this.keyFile(p.id))), price: this.priceOf(p), blocked: this.allowedByPolicy(p.preset) };
  }

  /** Everything the settings screen shows: providers (never their keys), the limit, this month's spend and the policy. */
  overview() {
    const s = this.settings();
    const policy = this.policy();
    return {
      providers: s.providers.map((p) => this.describe(p)),
      monthlyLimitUsd: s.monthlyLimitUsd,
      effectiveLimitUsd: this.limit(),
      spend: this.spend(),
      policy,
      presets: PRESET_IDS.filter((id) => !this.allowedByPolicy(id)).map((id) => ({ id, label: PRESETS[id].label, connector: PRESETS[id].connector, needs: PRESETS[id].needs, where: PRESETS[id].where({}), defaultModel: PRESETS[id].defaultModel ?? null, modelHint: PRESETS[id].modelHint })),
      jobs: CLOUD_JOBS,
    };
  }

  /** Adds or updates a provider. The key, when given, is stored apart and never sent back. */
  saveProvider(body: Record<string, unknown>, actor: string) {
    const preset = body['preset'] as PresetId;
    if (!(PRESET_IDS as string[]).includes(preset)) throw new BadRequestException(`preset is one of ${PRESET_IDS.join(', ')}`);
    const blocked = this.allowedByPolicy(preset);
    if (blocked) throw new ForbiddenException(blocked);
    const P = PRESETS[preset];
    const str = (k: string) => (typeof body[k] === 'string' ? (body[k] as string).trim() : '');
    const model = str('model') || P.defaultModel || '';
    if (!MODEL.test(model)) throw new BadRequestException('model: a model or deployment name (letters, digits and . : / @ + - _)');
    const region = str('region') || undefined;
    const resource = str('resource') || undefined;
    const project = str('project') || undefined;
    if (P.needs === 'key+resource' && (!resource || !checkResource(resource))) throw new BadRequestException('resource: your Azure resource name (letters, digits and -)');
    if (P.needs === 'aws' && (!region || !checkRegion(region))) throw new BadRequestException('region: an AWS region such as us-east-1');
    if (P.needs === 'gcp' && (!project || !checkProject(project))) throw new BadRequestException('project: your Google Cloud project ID');
    if (P.needs === 'gcp' && region && !checkRegion(region)) throw new BadRequestException('region: global, us, eu or a region such as us-east5');
    const price = (k: string) => {
      const v = body[k];
      if (v === undefined || v === null || v === '') return undefined;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0 || n > 10_000) throw new BadRequestException(`${k}: USD per million tokens`);
      return n;
    };
    const key = typeof body['apiKey'] === 'string' ? body['apiKey'].trim() : '';
    if (key && (key.length > 2000 || /[\r\n]/.test(key))) throw new BadRequestException('apiKey: one line');
    const s = this.settings();
    const id = typeof body['id'] === 'string' && s.providers.some((p) => p.id === body['id']) ? body['id'] : randomBytes(6).toString('hex');
    const p: CloudProvider = { id, preset, model, ...(region && { region }), ...(resource && { resource }), ...(project && { project }) };
    const pi = price('priceIn');
    const po = price('priceOut');
    if (pi !== undefined) p.priceIn = pi;
    if (po !== undefined) p.priceOut = po;
    if ((P.needs === 'key' || P.needs === 'key+resource') && !key && !readSecretFile(this.keyFile(id))) throw new BadRequestException(`apiKey: the API key for ${P.label}`);
    if (key) {
      mkdirSync(join(this.config.dataDir, KEYS), { recursive: true, mode: 0o700 });
      writeSecretFile(this.keyFile(id), key);
    }
    s.providers = [...s.providers.filter((x) => x.id !== id), p];
    writeJson(this.file(SETTINGS), s);
    void this.audit.record({ action: 'ai.cloud-provider-saved', targetType: 'system', targetId: id, detail: { preset, model, by: actor, keyChanged: Boolean(key) } });
    return this.describe(p);
  }

  removeProvider(id: string, actor: string) {
    const s = this.settings();
    if (!s.providers.some((p) => p.id === id)) throw new BadRequestException('No such provider');
    s.providers = s.providers.filter((p) => p.id !== id);
    writeJson(this.file(SETTINGS), s);
    removeSecretFile(this.keyFile(id));
    // Programs that used it fall back to the local model.
    const progs = this.programs();
    for (const [pid, c] of Object.entries(progs)) if (c.providerId === id) delete progs[pid];
    writeJson(this.file(PROGRAMS), progs);
    void this.audit.record({ action: 'ai.cloud-provider-removed', targetType: 'system', targetId: id, detail: { by: actor } });
    return { ok: true };
  }

  setLimit(body: Record<string, unknown>, actor: string) {
    const v = body['monthlyLimitUsd'];
    const n = v === null || v === '' ? null : Number(v);
    if (n !== null && (!Number.isFinite(n) || n < 0 || n > 1_000_000)) throw new BadRequestException('monthlyLimitUsd: a number of US dollars, or null for none');
    const s = this.settings();
    s.monthlyLimitUsd = n;
    writeJson(this.file(SETTINGS), s);
    void this.audit.record({ action: 'ai.cloud-limit-set', targetType: 'system', detail: { monthlyLimitUsd: n, by: actor } });
    return this.overview();
  }

  /** The lower of your limit and the policy's cap. */
  private limit(): number | null {
    const a = this.settings().monthlyLimitUsd;
    const b = this.policy().maxMonthlyUsd;
    if (a === null) return b;
    if (b === null) return a;
    return Math.min(a, b);
  }

  spend(): Spend {
    const s = readJson<Spend>(this.file(SPEND), { month: month(), usd: 0, calls: 0, inTokens: 0, outTokens: 0, unpriced: 0 });
    return s.month === month() ? s : { month: month(), usd: 0, calls: 0, inTokens: 0, outTokens: 0, unpriced: 0 };
  }

  private addSpend(inTokens: number, outTokens: number, usd: number | null) {
    const s = this.spend();
    s.calls += 1;
    s.inTokens += inTokens;
    s.outTokens += outTokens;
    if (usd === null) s.unpriced += 1;
    else s.usd = Math.round((s.usd + usd) * 10_000) / 10_000;
    writeJson(this.file(SPEND), s);
  }

  /* ---------- Per program ---------- */

  private programs(): Record<string, ProgramCloud> {
    return readJson<Record<string, ProgramCloud>>(this.file(PROGRAMS), {});
  }

  /** What a program sends where; null when it uses the local model only. */
  forProgram(programId: string) {
    const c = this.programs()[programId];
    if (!c) return null;
    const p = this.settings().providers.find((x) => x.id === c.providerId);
    if (!p) return null;
    const d = this.describe(p);
    return { providerId: p.id, provider: d.label, model: p.model, where: d.where, jobs: c.jobs, enabledAt: c.enabledAt, blocked: d.blocked };
  }

  setProgram(programId: string, body: Record<string, unknown>, actor: string) {
    const progs = this.programs();
    if (body['enabled'] === false) {
      delete progs[programId];
      writeJson(this.file(PROGRAMS), progs);
      void this.audit.record({ action: 'ai.cloud-program-off', targetType: 'program', targetId: programId, detail: { by: actor } });
      return null;
    }
    if (body['previewSeen'] !== true) throw new BadRequestException('Look at what would be sent first (previewSeen: true)');
    const provider = this.settings().providers.find((p) => p.id === body['providerId']);
    if (!provider) throw new BadRequestException('providerId: add the provider in Settings → AI first');
    const blocked = this.allowedByPolicy(provider.preset);
    if (blocked) throw new ForbiddenException(blocked);
    const jobs = Array.isArray(body['jobs']) ? [...new Set((body['jobs'] as unknown[]).filter((j): j is CloudJob => (CLOUD_JOBS as readonly string[]).includes(j as string)))] : [];
    if (!jobs.length) throw new BadRequestException(`jobs: at least one of ${CLOUD_JOBS.join(', ')}`);
    if (this.policy().maxMonthlyUsd !== null && !this.priceOf(provider)) throw new BadRequestException('Your organisation caps the monthly spend: add this model’s prices to the provider so it can be counted');
    progs[programId] = { providerId: provider.id, jobs, enabledAt: new Date().toISOString() };
    writeJson(this.file(PROGRAMS), progs);
    void this.audit.record({ action: 'ai.cloud-program-on', targetType: 'program', targetId: programId, detail: { by: actor, preset: provider.preset, model: provider.model, jobs } });
    return this.forProgram(programId);
  }

  /** For Settings → Connections: each provider, where it sends, and how many programs use it. */
  connections() {
    const progs = Object.values(this.programs());
    return this.settings().providers.map((p) => {
      const used = progs.filter((c) => c.providerId === p.id).length;
      return { name: `${PRESETS[p.preset].label} (cloud model)`, target: `${PRESETS[p.preset].where(p)} · ${p.model} · ${used} program${used === 1 ? '' : 's'}`, scope: 'internet' as const, enabled: used > 0 && !this.allowedByPolicy(p.preset), onApproval: true };
    });
  }

  /** The provider this program's job goes to, or null for the local model. */
  route(programId: string | null, job: CloudJob): CloudProvider | null {
    if (!programId) return null;
    const c = this.programs()[programId];
    if (!c || !c.jobs.includes(job)) return null;
    return this.settings().providers.find((p) => p.id === c.providerId) ?? null;
  }

  /* ---------- Sending ---------- */

  /**
   * One call to the cloud model: refused when the policy forbids it or the
   * month's limit is reached; the prompt is masked once more before it
   * leaves; size, tokens and cost go to the audit log.
   */
  async chat(provider: CloudProvider, programId: string, job: CloudJob, system: string, user: string, signal?: AbortSignal): Promise<CloudReply> {
    const blocked = this.allowedByPolicy(provider.preset);
    if (blocked) throw new ForbiddenException(blocked);
    const limit = this.limit();
    const spent = this.spend();
    if (limit !== null && spent.usd >= limit) throw new ConflictException(`This month's cloud model limit ($${limit}) is reached. Raise it in Settings → AI, or switch the program back to the local model.`);
    if (this.policy().maxMonthlyUsd !== null && !this.priceOf(provider)) throw new ConflictException('Your organisation caps the monthly spend: add this model’s prices to the provider');
    const masked = this.redactor.text(user);
    const started = Date.now();
    const P = PRESETS[provider.preset];
    const r = P.connector === 'anthropic' ? await this.anthropic(provider, system, masked, signal) : await this.openAiStyle(provider, system, masked, signal);
    const price = this.priceOf(provider);
    const usd = price ? (r.inTokens * price.in + r.outTokens * price.out) / 1_000_000 : null;
    this.addSpend(r.inTokens, r.outTokens, usd);
    await this.audit.record({
      action: 'ai.cloud-sent',
      targetType: 'program',
      targetId: programId,
      detail: { job, preset: provider.preset, model: provider.model, where: P.where(provider), chars: system.length + masked.length, inTokens: r.inTokens, outTokens: r.outTokens, usd: usd === null ? null : Math.round(usd * 10_000) / 10_000 },
    });
    return { content: r.content, latencyMs: Date.now() - started, model: provider.model, provider: P.label, where: P.where(provider) };
  }

  /** A short call with no data from any program: does the key, model and address work? */
  async test(id: string): Promise<{ ok: true; latencyMs: number } | { ok: false; error: string }> {
    const p = this.settings().providers.find((x) => x.id === id);
    if (!p) throw new BadRequestException('No such provider');
    const blocked = this.allowedByPolicy(p.preset);
    if (blocked) return { ok: false, error: blocked };
    const started = Date.now();
    try {
      const P = PRESETS[p.preset];
      const sys = 'Answer with the JSON object {"ok": true} and nothing else.';
      const r = P.connector === 'anthropic' ? await this.anthropic(p, sys, 'Connection test.') : await this.openAiStyle(p, sys, 'Connection test.');
      await this.audit.record({ action: 'ai.cloud-test', targetType: 'system', targetId: id, detail: { preset: p.preset, model: p.model, inTokens: r.inTokens, outTokens: r.outTokens } });
      return { ok: true, latencyMs: Date.now() - started };
    } catch (e) {
      return { ok: false, error: (e as Error).message.slice(0, 300) };
    }
  }

  /** OpenAI, OpenRouter, DeepSeek, Mistral, Groq and Azure OpenAI: the same chat API at each one's fixed address. */
  private async openAiStyle(p: CloudProvider, system: string, user: string, signal?: AbortSignal) {
    const key = readSecretFile(this.keyFile(p.id));
    if (!key) throw new ConflictException(`No API key saved for ${PRESETS[p.preset].label}`);
    const base = baseUrlFor(p.preset, p, this.testUrl);
    const timeout = AbortSignal.timeout(this.config.aiTimeoutMs);
    const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(p.preset === 'azure-openai' ? { 'api-key': key } : { Authorization: `Bearer ${key}` }), ...(p.preset === 'openrouter' && { 'X-Title': 'ScopeLace' }) };
    const send = (json: boolean) =>
      fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ model: p.model, temperature: 0.2, ...(json && { response_format: { type: 'json_object' } }), messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        redirect: 'error',
      });
    let res = await send(true);
    if (res.status === 400 || res.status === 422) res = await send(false);
    if (res.status === 401 || res.status === 403) throw new ConflictException(`${PRESETS[p.preset].label} refused the API key (${res.status})`);
    if (!res.ok) throw new ConflictException(`${PRESETS[p.preset].label} answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
    return {
      content: (body.choices?.[0]?.message?.content ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim(),
      inTokens: body.usage?.prompt_tokens ?? 0,
      outTokens: body.usage?.completion_tokens ?? 0,
    };
  }

  /** Claude through Anthropic's own SDK: Anthropic directly, or inside your Amazon, Google or Microsoft cloud account. */
  private async anthropic(p: CloudProvider, system: string, user: string, signal?: AbortSignal) {
    const baseURL = baseUrlFor(p.preset, p, this.testUrl);
    const key = readSecretFile(this.keyFile(p.id));
    const common = { baseURL, timeout: this.config.aiTimeoutMs, maxRetries: 2 };
    const request = { model: p.model, max_tokens: 16_000, system, messages: [{ role: 'user' as const, content: user }], output_config: { effort: 'medium' as const } };
    let msg: Anthropic.Message | Anthropic.Beta.BetaMessage;
    try {
      if (p.preset === 'anthropic') {
        if (!key) throw new ConflictException('No API key saved for Anthropic');
        const client = new Anthropic({ ...common, apiKey: key });
        // Server-side fallback: if the model declines, the same request is answered by another model in the same call.
        msg = await client.beta.messages.create({ ...request, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }, { signal });
      } else if (p.preset === 'bedrock') {
        const client = new AnthropicBedrockMantle({ ...common, awsRegion: p.region, ...(key && { apiKey: key }), ...(this.testUrl && { skipAuth: true }) });
        msg = await client.messages.create(request, { signal });
      } else if (p.preset === 'vertex') {
        const client = new AnthropicVertex({ ...common, region: p.region ?? 'global', projectId: p.project ?? null });
        msg = await client.messages.create(request, { signal });
      } else {
        if (!key) throw new ConflictException('No API key saved for Microsoft Foundry');
        const client = new AnthropicFoundry({ ...common, resource: p.resource ?? null, apiKey: key });
        msg = await client.messages.create(request, { signal });
      }
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new ConflictException(`${PRESETS[p.preset].label} refused the credentials (${e.status})`);
      if (e instanceof Anthropic.RateLimitError) throw new ConflictException(`${PRESETS[p.preset].label} is rate limiting: try again in a minute`);
      if (e instanceof Anthropic.APIError) throw new ConflictException(`${PRESETS[p.preset].label} answered ${e.status ?? 'an error'}: ${e.message.slice(0, 200)}`);
      throw e;
    }
    if (msg.stop_reason === 'refusal') throw new ConflictException(`The model declined this request${msg.stop_details && 'category' in msg.stop_details && msg.stop_details.category ? ` (${String(msg.stop_details.category)})` : ''}. Use the local model for it.`);
    const content = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n').trim();
    return { content, inTokens: msg.usage.input_tokens + (msg.usage.cache_read_input_tokens ?? 0) + (msg.usage.cache_creation_input_tokens ?? 0), outTokens: msg.usage.output_tokens };
  }
}

import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppConfig } from '../config';

/*
 * Your own local model server, chosen in Settings → AI: Ollama, or any
 * server with the OpenAI-compatible API (LM Studio, llama.cpp server, vLLM,
 * Jan, LocalAI…), and which model does which job. Saved in the data folder
 * and applied over the SCOPELACE_MODEL_* defaults at start and on change.
 * The address must stay on this computer: a cloud endpoint is refused here
 * as it is everywhere else.
 */

const FILE = 'model-server.json';
/** The key lives apart from the settings, readable by this user only, and is never sent back to the browser. */
const KEY_FILE = 'model-server.key';
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const NAME = /^[\w.:/@+-]{1,200}$/;

export interface ModelServer {
  api: 'ollama' | 'openai';
  url: string;
  models: { triage: string; deep: string; secondOpinion: string };
}

/** Problems with a proposed server, in words; empty when it is fine. `partial` checks only api and url (the Test button). */
export function checkModelServer(v: unknown, partial = false): string[] {
  const o = (v ?? {}) as Record<string, unknown>;
  const errors: string[] = [];
  if (o['api'] !== 'ollama' && o['api'] !== 'openai') errors.push('api is "ollama" or "openai"');
  const url = typeof o['url'] === 'string' ? o['url'].trim() : '';
  const ok = (() => {
    try {
      const x = new URL(url);
      return (x.protocol === 'http:' || x.protocol === 'https:') && LOOPBACK.has(x.hostname) && !x.username && !x.password && url.length <= 200;
    } catch {
      return false;
    }
  })();
  if (!ok) errors.push('The model server must be on this computer (127.0.0.1, localhost or ::1)');
  if (!partial) {
    const m = (o['models'] ?? {}) as Record<string, unknown>;
    for (const k of ['triage', 'deep', 'secondOpinion']) {
      if (typeof m[k] !== 'string' || !NAME.test(m[k].trim())) errors.push(`${k}: a model name has letters, digits and . : / @ + - _`);
    }
    if (o['apiKey'] !== undefined && o['apiKey'] !== null && (typeof o['apiKey'] !== 'string' || o['apiKey'].length > 500 || /[\r\n]/.test(o['apiKey']))) errors.push('apiKey: text up to 500 characters on one line');
    const extra = Object.keys(o).filter((k) => !['api', 'url', 'models', 'apiKey'].includes(k));
    if (extra.length) errors.push(`Unknown fields: ${extra.join(', ')}`);
  }
  return errors;
}

const normalise = (v: Record<string, unknown>): ModelServer => {
  const m = v['models'] as Record<string, string>;
  return { api: v['api'] as ModelServer['api'], url: String(v['url']).trim(), models: { triage: m['triage']!.trim(), deep: m['deep']!.trim(), secondOpinion: m['secondOpinion']!.trim() } };
};

export const current = (config: AppConfig): ModelServer => ({ api: config.modelApi, url: config.ollamaUrl, models: { ...config.models } });

const apply = (config: AppConfig, s: ModelServer) => {
  config.modelApi = s.api;
  config.ollamaUrl = new URL(s.url).origin;
  config.models = { ...s.models };
};

/** Applies the saved choice, if any. A broken or tampered file is ignored (the defaults stay) rather than stopping the app. */
export function applySavedModelServer(config: AppConfig): boolean {
  const p = join(config.dataDir, FILE);
  if (!existsSync(p)) return false;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return false;
  }
  if (checkModelServer(raw).length) return false;
  apply(config, normalise(raw as Record<string, unknown>));
  try {
    const key = readFileSync(join(config.dataDir, KEY_FILE), 'utf8').trim();
    if (key) config.modelApiKey = key;
  } catch {
    /* no key saved */
  }
  return true;
}

/** Validates and saves; throws with the problems in words. */
export function saveModelServer(config: AppConfig, v: unknown): ModelServer {
  const errors = checkModelServer(v);
  if (errors.length) throw new Error(errors.join('; '));
  const s = normalise(v as Record<string, unknown>);
  const p = join(config.dataDir, FILE);
  writeFileSync(`${p}.tmp`, JSON.stringify(s, null, 2), { mode: 0o600 });
  renameSync(`${p}.tmp`, p);
  apply(config, s);
  // apiKey: a string sets it, "" or null clears it, absent keeps the one saved.
  const key = (v as { apiKey?: unknown }).apiKey;
  const kp = join(config.dataDir, KEY_FILE);
  if (typeof key === 'string' && key.trim()) {
    writeFileSync(kp, key.trim(), { mode: 0o600 });
    config.modelApiKey = key.trim();
  } else if (key === '' || key === null) {
    rmSync(kp, { force: true });
    delete config.modelApiKey;
  }
  return s;
}

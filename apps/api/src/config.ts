import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export const APP_CONFIG = Symbol('APP_CONFIG');

export interface AppConfig {
  host: string;
  port: number;
  dataDir: string;
  /** Repository root: lab manifests, scope examples and answer keys are read from here. */
  repoRoot: string;
  databaseUrl: string;
  /** Browser origins allowed to call the API (the dashboard). */
  allowedOrigins: string[];
  maxUploadBytes: number;
  maxEntries: number;
  /** Bodies larger than this are dropped before redaction. */
  maxBodyBytes: number;
  /** Redacted bodies are stored up to this many characters. */
  storedBodyChars: number;
  /** Which API the local model server speaks: Ollama's own, or the OpenAI-compatible one (LM Studio, llama.cpp, vLLM, Jan). */
  modelApi: 'ollama' | 'openai';
  /** Bearer key for a local model server that asks for one (vLLM --api-key, LM Studio, a proxy in front of Ollama). Never shown. */
  modelApiKey?: string;
  /** The local model server; anything that is not loopback is refused. */
  ollamaUrl: string;
  models: { triage: string; deep: string; secondOpinion: string };
  aiWorker: boolean;
  aiTimeoutMs: number;
  aiQueueCap: number;
  /** Queue local-model analysis after imports (programs can still switch it off). */
  autoAnalysis: boolean;
  /** Local Caido GraphQL API (read-only use). */
  caidoUrl: string;
  caidoWatchMs: number;
  /** Local OWASP ZAP API (read-only use: only /JSON/core/view/ calls). */
  zapUrl: string;
  zapWatchMs: number;
  /**
   * Drop folder for tool results, one subfolder per program. Outside the data
   * folder on purpose: it may be shared with a VM, the data folder never is.
   */
  inboxDir: string;
  inboxPollMs: number;
  /** How often team folders are synced (your file written when your work changed, teammates' files merged). */
  teamPollMs: number;
  /**
   * Claude Code CLI used for the optional, approved "send to Claude".
   * null: find the standalone CLI on PATH or in its standard install folders.
   */
  claudeBin: string | null;
  claudeModel: string | null;
  claudeTimeoutMs: number;
}

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

function int(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${name} must be a positive integer`);
  return n;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const host = env['SCOPELACE_HOST'] ?? '127.0.0.1';
  // The API holds captured traffic: it listens on this machine only.
  if (!LOOPBACK.has(host)) {
    throw new Error(`SCOPELACE_HOST must be a loopback address (127.0.0.1, ::1, localhost), got "${host}"`);
  }
  const dataDir = env['SCOPELACE_DATA_DIR'] ?? resolve(__dirname, '..', '..', '..', 'data');
  const port = int(env, 'SCOPELACE_PORT', 8765);
  const apiSetting = (env['SCOPELACE_MODEL_API'] ?? 'ollama').toLowerCase();
  if (apiSetting !== 'ollama' && apiSetting !== 'openai') throw new Error(`SCOPELACE_MODEL_API must be "ollama" or "openai"`);
  const modelApi = apiSetting as 'ollama' | 'openai';
  // The drop folder is ~/ScopeLaceInbox, the name every guide uses (SCOPELACE_INBOX_DIR changes it).
  const defaultInbox = join(homedir(), 'ScopeLaceInbox');
  return {
    host,
    port,
    dataDir,
    repoRoot: env['SCOPELACE_REPO_ROOT'] ?? resolve(__dirname, '..', '..', '..'),
    databaseUrl: env['DATABASE_URL'] ?? `file:${resolve(dataDir, 'scopelace.db')}`,
    allowedOrigins: (env['SCOPELACE_ALLOWED_ORIGINS'] ?? 'http://localhost:5173,http://127.0.0.1:5173')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    maxUploadBytes: int(env, 'SCOPELACE_MAX_UPLOAD_BYTES', 100 * 1024 * 1024),
    maxEntries: int(env, 'SCOPELACE_MAX_ENTRIES', 100_000),
    maxBodyBytes: int(env, 'SCOPELACE_MAX_BODY_BYTES', 5 * 1024 * 1024),
    storedBodyChars: int(env, 'SCOPELACE_STORED_BODY_CHARS', 256 * 1024),
    modelApi,
    ...(env['SCOPELACE_MODEL_KEY'] && { modelApiKey: env['SCOPELACE_MODEL_KEY'] }),
    ollamaUrl: env['SCOPELACE_MODEL_URL'] ?? env['SCOPELACE_OLLAMA_URL'] ?? (modelApi === 'openai' ? 'http://127.0.0.1:1234' : 'http://127.0.0.1:11434'),
    // With an OpenAI-compatible server, "auto" is whichever model it has loaded, unless one is named.
    models: {
      triage: env['SCOPELACE_MODEL_TRIAGE'] ?? (modelApi === 'openai' ? 'auto' : 'qwen3:8b'),
      deep: env['SCOPELACE_MODEL_DEEP'] ?? (modelApi === 'openai' ? 'auto' : 'qwen3-coder:30b'),
      secondOpinion: env['SCOPELACE_MODEL_SECOND'] ?? (modelApi === 'openai' ? 'auto' : 'qwen3:32b'),
    },
    aiWorker: env['SCOPELACE_AI_WORKER'] !== '0',
    aiTimeoutMs: int(env, 'SCOPELACE_AI_TIMEOUT_MS', 300_000),
    aiQueueCap: int(env, 'SCOPELACE_AI_QUEUE_CAP', 200),
    autoAnalysis: env['SCOPELACE_AUTO_ANALYSIS'] !== '0',
    caidoUrl: env['SCOPELACE_CAIDO_URL'] ?? 'http://127.0.0.1:8083',
    caidoWatchMs: int(env, 'SCOPELACE_CAIDO_WATCH_MS', 15_000),
    zapUrl: env['SCOPELACE_ZAP_URL'] ?? 'http://127.0.0.1:8080',
    zapWatchMs: int(env, 'SCOPELACE_ZAP_WATCH_MS', 15_000),
    inboxDir: env['SCOPELACE_INBOX_DIR'] ?? defaultInbox,
    inboxPollMs: int(env, 'SCOPELACE_INBOX_POLL_MS', 5_000),
    teamPollMs: int(env, 'SCOPELACE_TEAM_POLL_MS', 60_000),
    claudeBin: env['SCOPELACE_CLAUDE_BIN'] || null,
    claudeModel: env['SCOPELACE_CLAUDE_MODEL'] || null,
    claudeTimeoutMs: int(env, 'SCOPELACE_CLAUDE_TIMEOUT_MS', 240_000),
  };
}

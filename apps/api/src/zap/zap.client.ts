import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import { assertLoopback } from '../ai/ollama.client';
import { readCapped } from '../common/read-capped';
import { readSecretFile, removeSecretFile, writeSecretFile } from '../common/secret-file';
import { APP_CONFIG, type AppConfig } from '../config';

/** The ZAP version this integration was checked against. */
export const ZAP_TESTED_VERSION = '2.16.1';

export class ZapError extends Error {
  constructor(
    message: string,
    readonly code: 'UNREACHABLE' | 'UNAUTHORIZED' | 'NOT_READ_ONLY' | 'ERROR' | 'TOO_LARGE',
  ) {
    super(message);
  }
}

/** One history entry as ZAP's API returns it (all fields are strings). */
export interface ZapMessage {
  id: string;
  type?: string;
  timestamp?: string;
  rtt?: string;
  requestHeader: string;
  requestBody?: string;
  responseHeader?: string;
  responseBody?: string;
}

/**
 * Read-only client for a LOCAL OWASP ZAP. It only ever calls
 * /JSON/core/view/… (views never change ZAP's state) and refuses anything
 * else, so ScopeLace cannot start scans, send requests or change settings
 * through ZAP. The API key is stored like the Caido token.
 */
@Injectable()
export class ZapClient {
  private readonly base: URL;
  private readonly keyFile: string;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.base = assertLoopback(config.zapUrl);
    this.keyFile = join(config.dataDir, 'zap.key');
  }

  get endpoint(): string {
    return this.base.toString();
  }

  hasKey(): boolean {
    return Boolean(process.env.SCOPELACE_ZAP_KEY) || existsSync(this.keyFile);
  }

  setKey(key: string): void {
    writeSecretFile(this.keyFile, key);
  }

  clearKey(): void {
    removeSecretFile(this.keyFile);
  }

  async view<T>(name: string, params: Record<string, string | number> = {}): Promise<T> {
    if (!/^[a-zA-Z]+$/.test(name)) throw new ZapError(`Refusing ZAP call ${name}`, 'NOT_READ_ONLY');
    const url = new URL(`/JSON/core/view/${name}/`, this.base);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    const key = process.env.SCOPELACE_ZAP_KEY ?? readSecretFile(this.keyFile);
    let res: Response;
    try {
      res = await fetch(url, { headers: key ? { 'X-ZAP-API-Key': key } : {}, signal: AbortSignal.timeout(15_000) });
    } catch {
      throw new ZapError(`ZAP is not reachable at ${this.base.origin}. Is ZAP running with its API enabled?`, 'UNREACHABLE');
    }
    let text: string | null;
    try {
      text = await readCapped(res);
    } catch {
      throw new ZapError('ZAP\'s answer stopped before it was complete', 'UNREACHABLE');
    }
    if (text === null) throw new ZapError('ZAP\'s answer is too large to read', 'TOO_LARGE');
    let body: Record<string, unknown> = {};
    let readable = true;
    try {
      body = JSON.parse(text) as Record<string, unknown>;
    } catch {
      readable = false;
    }
    if (res.status === 401 || res.status === 403 || body['code'] === 'bad_api_key' || body['code'] === 'missing_api_key') {
      throw new ZapError('ZAP refused the API key (Tools → Options → API: copy the key, or check "Addresses permitted to use the API")', 'UNAUTHORIZED');
    }
    if (!res.ok) throw new ZapError(`ZAP answered ${res.status}: ${String(body['message'] ?? '').slice(0, 200)}`, 'ERROR');
    if (!readable) throw new ZapError('ZAP\'s answer could not be read', 'ERROR');
    return body as T;
  }
}

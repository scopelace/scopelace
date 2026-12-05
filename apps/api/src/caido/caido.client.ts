import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import { assertLoopback } from '../ai/ollama.client';
import { readCapped } from '../common/read-capped';
import { readSecretFile, removeSecretFile, writeSecretFile } from '../common/secret-file';
import { APP_CONFIG, type AppConfig } from '../config';

/** The Caido version this integration was checked against. */
export const CAIDO_TESTED_VERSION = '0.57.1';

/** Fields ScopeLace needs; checked by introspection before any sync. */
export const REQUIRED = {
  QueryRoot: ['requests', 'request', 'runtime'],
  Request: ['id', 'host', 'port', 'isTls', 'method', 'path', 'query', 'createdAt', 'raw', 'response'],
  Response: ['statusCode', 'roundtripTime', 'raw'],
  PageInfo: ['hasNextPage', 'endCursor'],
} as const;

const REQUEST_RAW = 'query ScopeLaceRequestOriginal($id: ID!) { request(id: $id) { id host port isTls raw } }';
const CREATE_REPLAY = 'mutation ScopeLaceOpenInReplay($input: CreateReplaySessionInput!) { createReplaySession(input: $input) { session { id name } error { __typename } } }';
const RENAME_REPLAY = 'mutation ScopeLaceNameReplay($id: ID!, $name: String!) { renameReplaySession(id: $id, name: $name) { session { id } } }';

export class CaidoError extends Error {
  constructor(
    message: string,
    readonly code: 'UNREACHABLE' | 'UNAUTHORIZED' | 'INCOMPATIBLE' | 'NOT_READ_ONLY' | 'TOO_LARGE' | 'ERROR',
  ) {
    super(message);
  }
}

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
};

/**
 * GraphQL client for a LOCAL Caido. query() refuses anything but read-only
 * queries; the only change it can make is createReplaySession() (a new
 * Replay tab you then send from Caido yourself).
 */
@Injectable()
export class CaidoClient {
  private readonly url: URL;
  private readonly tokenFile: string;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.url = new URL('/graphql', assertLoopback(config.caidoUrl));
    this.tokenFile = join(config.dataDir, 'caido.token');
  }

  get endpoint(): string {
    return this.url.toString();
  }

  hasToken(): boolean {
    return Boolean(process.env.SCOPELACE_CAIDO_TOKEN) || existsSync(this.tokenFile);
  }

  setToken(token: string): void {
    writeSecretFile(this.tokenFile, token);
  }

  clearToken(): void {
    removeSecretFile(this.tokenFile);
  }

  private token(): string | undefined {
    return process.env.SCOPELACE_CAIDO_TOKEN ?? readSecretFile(this.tokenFile);
  }

  static assertReadOnly(query: string): void {
    const body = query.replace(/#[^\n]*/g, '').trim();
    if (!/^(query\b|\{)/.test(body) || /\b(mutation|subscription)\b/.test(body)) {
      throw new CaidoError('Only read-only GraphQL queries may be sent to Caido', 'NOT_READ_ONLY');
    }
  }

  async query<T>(query: string, variables: Record<string, unknown> = {}, auth = true): Promise<T> {
    CaidoClient.assertReadOnly(query);
    return this.post<T>(query, variables, auth);
  }

  /**
   * The ONE change ScopeLace makes in Caido: a new Replay tab holding a
   * request you prepared. It is only created; you press Send in Caido.
   * The mutation text is fixed here, so nothing else can be sent this way.
   */
  /** One request as Caido stored it (read-only). Used in memory only, to fill masked values for a replay. */
  async requestOriginal(id: string): Promise<{ raw: string; host: string; port: number; isTls: boolean } | null> {
    const r = await this.query<{ request: { raw: string; host: string; port: number; isTls: boolean } | null }>(REQUEST_RAW, { id });
    return r.request ? { raw: Buffer.from(r.request.raw, 'base64').toString('latin1'), host: r.request.host, port: r.request.port, isTls: r.request.isTls } : null;
  }

  async createReplaySession(raw: string, conn: { host: string; port: number; isTLS: boolean }, name: string): Promise<{ id: string; name: string }> {
    const created = await this.post<{ createReplaySession: { session: { id: string; name: string } | null; error: { __typename: string } | null } }>(CREATE_REPLAY, {
      input: { kind: 'HTTP', requestSource: { raw: { raw: Buffer.from(raw, 'utf8').toString('base64'), connectionInfo: conn } } },
    });
    const session = created.createReplaySession.session;
    if (!session) throw new CaidoError(`Caido did not create the Replay tab (${created.createReplaySession.error?.__typename ?? 'unknown error'})`, 'ERROR');
    await this.post(RENAME_REPLAY, { id: session.id, name: name.slice(0, 80) }).catch(() => undefined);
    return { id: session.id, name };
  }

  private async post<T>(query: string, variables: Record<string, unknown> = {}, auth = true): Promise<T> {
    const token = auth ? this.token() : undefined;
    if (auth && !token) throw new CaidoError('No Caido access token set', 'UNAUTHORIZED');
    let res: Response;
    try {
      res = await fetch(this.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new CaidoError(`Caido is not reachable at ${this.url.origin}`, 'UNREACHABLE');
    }
    let text: string | null;
    try {
      text = await readCapped(res);
    } catch {
      throw new CaidoError('Caido\'s answer stopped before it was complete', 'UNREACHABLE');
    }
    if (text === null) throw new CaidoError('Caido\'s answer is too large to read', 'TOO_LARGE');
    const body = parse(text) as { data?: T; errors?: { message: string; extensions?: { CAIDO?: { code?: string } } }[] };
    if (body.errors?.length) {
      const e = body.errors[0]!;
      throw new CaidoError(`Caido: ${e.message}`, e.extensions?.CAIDO?.code === 'AUTHORIZATION' ? 'UNAUTHORIZED' : 'ERROR');
    }
    if (!body.data) throw new CaidoError(`Caido answered ${res.status} without data`, 'ERROR');
    return body.data;
  }

  /** Introspection (no token needed): does this Caido offer what we read? */
  async capability(): Promise<{ compatible: boolean; missing: string[] }> {
    const missing: string[] = [];
    for (const [type, fields] of Object.entries(REQUIRED)) {
      const data = await this.query<{ __type: { fields: { name: string }[] } | null }>(
        'query Cap($name: String!) { __type(name: $name) { fields { name } } }',
        { name: type },
        false,
      );
      const have = new Set((data.__type?.fields ?? []).map((f) => f.name));
      for (const f of fields) if (!have.has(f)) missing.push(`${type}.${f}`);
    }
    return { compatible: missing.length === 0, missing };
  }
}

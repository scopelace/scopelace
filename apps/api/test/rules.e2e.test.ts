import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.factory';
import { loadConfig, type AppConfig } from '../src/config';
import { migrate, signIn } from './helpers';

/* Watch rules: starters, dry runs, drafts by a (fake) local model, runs on import, matches. */

const root = resolve(__dirname, '..', '..', '..');
const P = '/api/programs/walletlab-demo';
let dir: string;
let config: AppConfig;
let app: INestApplication;
let cookie = '';
let ollama: Server;
const answers: string[] = [];
/** What the fake model was asked, newest last. */
const asked: string[] = [];
/** The Authorization header of each call to the fake model. */
const auth: (string | undefined)[] = [];
const host = () => `127.0.0.1:${config.port}`;
const get = (p: string) => request(app.getHttpServer()).get(p).set('Host', host()).set('Cookie', cookie);
const send = (m: 'post' | 'patch' | 'put' | 'delete', p: string) => request(app.getHttpServer())[m](p).set('Host', host()).set('X-ScopeLace-Client', '1').set('Cookie', cookie);

beforeAll(async () => {
  // A fake local model that answers from a queue.
  ollama = createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'qwen3:8b' }] }));
      asked.push(b);
      auth.push(req.headers.authorization);
      res.end(JSON.stringify({ message: { content: answers.shift() ?? '{}' } }));
    });
  });
  await new Promise<void>((r) => ollama.listen(0, '127.0.0.1', r));
  dir = mkdtempSync(join(tmpdir(), 'scopelace-rules-test-'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SCOPELACE_DATA_DIR: dir,
    DATABASE_URL: `file:${join(dir, 'rules.db')}`,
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
  await send('post', '/api/labs/walletlab/load').expect(201);
});

afterAll(async () => {
  await app?.close();
  ollama?.close();
  rmSync(dir, { recursive: true, force: true });
});

interface Rule { id: string; name: string; enabled: boolean; matches: { total: number; new: number } }

describe('watch rules', () => {
  let priceRule = '';

  it('offers starter rules and finds the client-chosen price in WalletLab', async () => {
    const starters = (await get(`${P}/rules/starters`).expect(200)).body as { name: string; severity: string; definition: unknown }[];
    const price = starters.find((s) => s.name.startsWith('Price or role'))!;
    const dry = (await send('post', `${P}/rules/test`).send({ definition: price.definition }).expect(201)).body as { scanned: number; matched: number; sample: { path: string; reasons: string[] }[] };
    expect(dry.scanned).toBeGreaterThan(5);
    expect(dry.sample.map((s) => s.path)).toContain('/api/subscriptions');
    expect(dry.sample[0]!.reasons[0]).toContain('price');
    priceRule = (await send('post', `${P}/rules`).send({ ...price, source: 'starter' }).expect(201)).body.id;
    const list = (await get(`${P}/rules`).expect(200)).body as Rule[];
    expect(list.find((r) => r.id === priceRule)!.matches.new).toBeGreaterThan(0);
  });

  it('refuses rules that are not valid or could hang', async () => {
    await send('post', `${P}/rules`).send({ name: 'No conditions' }).expect(400);
    const bad = await send('post', `${P}/rules`).send({ name: 'Hang', all: [{ target: 'response.body', op: 'regex', value: '(a+)+$' }] }).expect(400);
    expect(bad.body.message).toMatch(/Nested/);
    await send('post', `${P}/rules/test`).send({ all: [{ target: 'nowhere', op: 'contains', value: 'x' }] }).expect(400);
  });

  it('drafts a rule with the local model, retrying once on an invalid answer', async () => {
    answers.push('{"name": "x", "definition": {"all": [{"target": "response.body", "op": "regex", "value": "(a+)+"}]}}');
    answers.push(JSON.stringify({ name: 'Negative amounts accepted', severity: 'high', description: 'Transfers with a negative amount', definition: { scope: { methods: ['POST'], path: '/api/transfers' }, all: [{ target: 'request.body', op: 'regex', value: '"amount"\\s*:\\s*-' }] } }));
    const d = (await send('post', `${P}/rules/draft`).send({ prompt: 'Find transfers where the amount is negative' }).expect(201)).body as { attempts: number; rule: { name: string }; test: { scanned: number } };
    expect(d.attempts).toBe(2);
    expect(d.rule.name).toBe('Negative amounts accepted');
    expect(d.test.scanned).toBeGreaterThan(0);
    answers.push('not json at all', 'still not json');
    await send('post', `${P}/rules/draft`).send({ prompt: 'Something vague please' }).expect(400);
    await send('post', `${P}/rules/draft`).send({ prompt: 'x' }).expect(400);
  });

  it('suggests rules for this app from its traffic, keeping only valid ones, each tested', async () => {
    answers.push(JSON.stringify({ rules: [
      { name: 'Balance returned for another account', severity: 'medium', description: 'Look at whose balance this is.', definition: { all: [{ target: 'response.body', op: 'contains', value: '"balance"' }] } },
      { name: 'Broken', definition: { all: [{ target: 'response.body', op: 'regex', value: '(a+)+' }] } },
    ] }));
    const r = (await send('post', `${P}/rules/suggest`).expect(201)).body as { rules: { rule: { name: string }; test: { scanned: number } }[]; dropped: string[] };
    expect(r.rules.map((x) => x.rule.name)).toEqual(['Balance returned for another account']);
    expect(r.rules[0]!.test.scanned).toBeGreaterThan(0);
    expect(r.dropped).toHaveLength(1);
    // Nothing is saved until the person adds it.
    const names = ((await get(`${P}/rules`).expect(200)).body as { name: string }[]).map((x) => x.name);
    expect(names).not.toContain('Balance returned for another account');
    answers.push('no json');
    await send('post', `${P}/rules/suggest`).expect(409);
  });

  it('follows who is testing: QA gets the QA pack first and QA-minded suggestions', async () => {
    await send('put', `${P}/focus`).send({ focus: 'pentest' }).expect(400);
    await send('put', `${P}/focus`).send({ focus: 'qa' }).expect(200);
    const packs = (await get(`${P}/rules/packs`).expect(200)).body as { id: string; suggested: { reasons: string[] } | null }[];
    expect(packs[0]!.id).toBe('qa-checks');
    expect(packs[0]!.suggested?.reasons).toContain('This program is set up for QA');
    answers.push(JSON.stringify({ rules: [] }));
    await send('post', `${P}/rules/suggest`).expect(201);
    expect(asked.at(-1)).toContain('functional problems a QA team cares about');
    // Back to security research: the security wording and the usual pack order.
    await send('put', `${P}/focus`).send({ focus: 'security' }).expect(200);
    answers.push(JSON.stringify({ rules: [] }));
    await send('post', `${P}/rules/suggest`).expect(201);
    expect(asked.at(-1)).toContain('IDs that identify other users');
    expect(((await get(`${P}/rules/packs`).expect(200)).body as { id: string }[])[0]!.id).not.toBe('qa-checks');
    const audit = (await get('/api/audit?take=20').expect(200)).body as { action: string }[] | { items: { action: string }[] };
    const actions = (Array.isArray(audit) ? audit : audit.items).map((a) => a.action);
    expect(actions).toContain('program.focus-changed');
  });

  it('lets you bring your own local model server, on this computer only', async () => {
    const fake = (await get('/api/ai/status').expect(200)).body as { ollama: { url: string } };
    // Test lists what a server offers, saving nothing.
    const t = (await send('post', '/api/ai/server/test').send({ api: 'ollama', url: fake.ollama.url }).expect(201)).body as { ok: boolean; models: string[] };
    expect(t).toEqual({ ok: true, models: ['qwen3:8b'] });
    const down = (await send('post', '/api/ai/server/test').send({ api: 'openai', url: 'http://127.0.0.1:9' }).expect(201)).body as { ok: boolean };
    expect(down.ok).toBe(false);
    // A cloud or LAN address is refused, for testing and for saving.
    await send('post', '/api/ai/server/test').send({ api: 'openai', url: 'https://api.example.test' }).expect(400);
    await send('put', '/api/ai/server').send({ api: 'openai', url: 'http://192.168.1.5:1234', models: { triage: 'a', deep: 'a', secondOpinion: 'a' } }).expect(400);
    await send('put', '/api/ai/server').send({ api: 'ollama', url: fake.ollama.url, models: { triage: 'qwen3:8b', deep: 'bad name!', secondOpinion: 'x' } }).expect(400);
    // Saved: other models per job, kept in the data folder and used by the next jobs.
    const saved = (await send('put', '/api/ai/server').send({ api: 'ollama', url: fake.ollama.url, models: { triage: 'qwen3:8b', deep: 'qwen3:8b', secondOpinion: 'gemma3:12b' } }).expect(200)).body as { roles: { role: string; model: string; installed: boolean }[] };
    expect(saved.roles.find((r) => r.role === 'second-opinion')).toMatchObject({ model: 'gemma3:12b', installed: false });
    expect(JSON.parse(readFileSync(join(dir, 'model-server.json'), 'utf8'))).toMatchObject({ models: { secondOpinion: 'gemma3:12b' } });
  });

  it('sends an API key to the local model server that asks for one, and never shows it', async () => {
    const fake = (await get('/api/ai/status').expect(200)).body as { ollama: { url: string; hasKey: boolean } };
    expect(fake.ollama.hasKey).toBe(false);
    const models = { triage: 'qwen3:8b', deep: 'qwen3:8b', secondOpinion: 'qwen3:8b' };
    await send('put', '/api/ai/server').send({ api: 'ollama', url: fake.ollama.url, models, apiKey: 'line\nbreak' }).expect(400);
    const saved = (await send('put', '/api/ai/server').send({ api: 'ollama', url: fake.ollama.url, models, apiKey: 'sk-local-FAKE-EXAMPLE-key' }).expect(200)).body as { ollama: { hasKey: boolean } };
    expect(saved.ollama.hasKey).toBe(true);
    expect(JSON.stringify(saved)).not.toContain('FAKE-EXAMPLE');
    expect(readFileSync(join(dir, 'model-server.json'), 'utf8')).not.toContain('FAKE-EXAMPLE');
    answers.push(JSON.stringify({ rules: [] }));
    await send('post', `${P}/rules/suggest`).expect(201);
    expect(auth.at(-1)).toBe('Bearer sk-local-FAKE-EXAMPLE-key');
    const audit = JSON.stringify((await get('/api/audit?take=10').expect(200)).body);
    expect(audit).not.toContain('FAKE-EXAMPLE');
    // Saving without a key keeps it; an empty key clears it.
    await send('put', '/api/ai/server').send({ api: 'ollama', url: fake.ollama.url, models }).expect(200);
    expect(((await get('/api/ai/status').expect(200)).body as { ollama: { hasKey: boolean } }).ollama.hasKey).toBe(true);
    await send('put', '/api/ai/server').send({ api: 'ollama', url: fake.ollama.url, models, apiKey: '' }).expect(200);
    answers.push(JSON.stringify({ rules: [] }));
    await send('post', `${P}/rules/suggest`).expect(201);
    expect(auth.at(-1)).toBeUndefined();
  });

  it('shares your own rules as a pack file, and imports packs switched off', async () => {
    await send('post', `${P}/rules`).send({ name: 'Wallet id in a URL', severity: 'low', description: 'Look at whose wallet this is.', definition: { all: [{ target: 'request.url', op: 'contains', value: 'wallet' }] } }).expect(201);
    const pack = (await get(`${P}/rules/export`).expect(200)).body as { format: string; rules: { name: string }[] };
    expect(pack.format).toBe('scopelace-rule-pack');
    expect(pack.rules.map((r) => r.name)).toContain('Wallet id in a URL');
    // Built-in pack rules are not exported: everyone has them.
    expect(pack.rules.some((r) => r.name === 'Server error (5xx)')).toBe(false);
    await send('post', `${P}/rules/import`).send({ rules: [] }).expect(400);
    const r = (await send('post', `${P}/rules/import`).send({
      ...pack,
      rules: [...pack.rules, { name: 'Shared: refund amount from the client', severity: 'medium', definition: { all: [{ target: 'request.body', op: 'contains', value: 'refund' }] } }, { name: 'Shared: hangs', definition: { all: [{ target: 'response.body', op: 'regex', value: '(a+)+' }] } }],
    }).expect(201)).body as { added: string[]; skipped: string[]; invalid: { name: string }[] };
    expect(r.added).toEqual(['Shared: refund amount from the client']);
    expect(r.skipped).toContain('Wallet id in a URL');
    expect(r.invalid.map((x) => x.name)).toEqual(['Shared: hangs']);
    const rules = (await get(`${P}/rules`).expect(200)).body as Rule[];
    expect(rules.find((x) => x.name === 'Shared: refund amount from the client')!.enabled).toBe(false);
  });

  it('runs on every import, notifies, and keeps one match per exchange', async () => {
    const before = ((await get(`${P}/rule-matches`).expect(200)).body as unknown[]).length;
    await send('post', `${P}/rules`).send({ name: 'Any wallet read', severity: 'info', all: [{ target: 'request.path', op: 'equals', value: '/api/wallet' }] }).expect(201);
    const afterCreate = ((await get(`${P}/rule-matches`).expect(200)).body as unknown[]).length;
    expect(afterCreate).toBeGreaterThan(before);
    // Re-importing the same session adds nothing new (exchanges are deduplicated).
    await send('post', `${P}/imports`).attach('file', join(root, 'examples/lab-captures/walletlab/walletlab-alice.har'), 'again.har').expect(201);
    await new Promise((r) => setTimeout(r, 200));
    expect(((await get(`${P}/rule-matches`).expect(200)).body as unknown[]).length).toBe(afterCreate);
    // A new file with new traffic triggers the rules.
    const har = JSON.parse(readFileSync(join(root, 'examples/lab-captures/walletlab/walletlab-bob.har'), 'utf8')) as { log: { entries: { startedDateTime: string }[] } };
    for (const e of har.log.entries) e.startedDateTime = new Date(Date.parse(e.startedDateTime) + 3_600_000).toISOString();
    await send('post', `${P}/imports`).attach('file', Buffer.from(JSON.stringify(har)), 'later.har').expect(201);
    await new Promise((r) => setTimeout(r, 300));
    const matches = (await get(`${P}/rule-matches?status=new`).expect(200)).body as { id: string; rule: { name: string }; endpoint: { pathTemplate: string } | null }[];
    expect(matches.length).toBeGreaterThan(afterCreate - before);
    const notes = (await get('/api/notifications?programId=walletlab-demo').expect(200)).body as { kind: string }[] | { items: { kind: string }[] };
    const list = Array.isArray(notes) ? notes : notes.items;
    expect(list.some((n) => n.kind === 'rules.matched')).toBe(true);
    await send('patch', `${P}/rule-matches/${matches[0]!.id}`).send({ status: 'reviewed' }).expect(200);
    await send('patch', `${P}/rule-matches/${matches[0]!.id}`).send({ status: 'bogus' }).expect(400);
  });

  it('switches rules off and deletes them with their matches', async () => {
    await send('patch', `${P}/rules/${priceRule}`).send({ enabled: false }).expect(200);
    expect(((await get(`${P}/rules`).expect(200)).body as Rule[]).find((r) => r.id === priceRule)!.enabled).toBe(false);
    await send('delete', `${P}/rules/${priceRule}`).expect(200);
    expect(((await get(`${P}/rule-matches?ruleId=${priceRule}`).expect(200)).body as unknown[]).length).toBe(0);
  });
});

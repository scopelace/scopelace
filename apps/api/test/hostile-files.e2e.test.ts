import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.factory';
import { loadConfig, type AppConfig } from '../src/config';
import { migrate, signIn } from './helpers';

/*
 * Security review, part 2: files from tools and teammates are untrusted.
 * Hostile ones must be refused or handled with a clear 4xx, quickly, and
 * the server must keep answering. Nothing in them may run or expand.
 */

const root = resolve(__dirname, '..', '..', '..');
const scope = JSON.parse(readFileSync(join(root, 'examples/scopes/shoplab.scope.json'), 'utf8')) as Record<string, unknown>;
let dir: string;
let config: AppConfig;
let app: INestApplication;
let cookie = '';
const host = () => `127.0.0.1:${config.port}`;
const upload = (buf: Buffer, name: string) => request(app.getHttpServer()).post('/api/programs/shoplab-local/imports').set('Host', host()).set('X-ScopeLace-Client', '1').set('Cookie', cookie).attach('file', buf, name);
const entry = (text: string, url = 'https://api.shoplab.test/api/products') => ({ startedDateTime: '2026-11-20T10:00:00Z', time: 1, request: { method: 'GET', url, httpVersion: 'HTTP/1.1', headers: [], queryString: [] }, response: { status: 200, statusText: '', httpVersion: 'HTTP/1.1', headers: [{ name: 'Content-Type', value: 'application/json' }], content: { size: text.length, mimeType: 'application/json', text } } });
const har = (...entries: unknown[]) => Buffer.from(JSON.stringify({ log: { version: '1.2', creator: { name: 'x', version: '1' }, entries } }));

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scopelace-hostile-'));
  const env: NodeJS.ProcessEnv = { ...process.env, SCOPELACE_DATA_DIR: dir, DATABASE_URL: `file:${join(dir, 'h.db')}`, SCOPELACE_AI_WORKER: '0', SCOPELACE_AUTO_ANALYSIS: '0', SCOPELACE_CAIDO_WATCH_MS: '3600000', SCOPELACE_INBOX_POLL_MS: '3600000', SCOPELACE_TEAM_POLL_MS: '3600000', SCOPELACE_MAX_UPLOAD_BYTES: String(20_000_000), PRISMA_HIDE_UPDATE_MESSAGE: '1' };
  migrate(env);
  config = loadConfig(env);
  app = await createApp(config, false);
  await app.init();
  cookie = await signIn(app, host());
  await request(app.getHttpServer()).post('/api/programs').set('Host', host()).set('X-ScopeLace-Client', '1').set('Cookie', cookie).send(scope).expect(201);
});

afterAll(async () => {
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
});

const healthy = async () => request(app.getHttpServer()).get('/api/health').set('Host', host()).expect(200);

// GitHub's Intel Mac runners are the slowest machines we build on: the 200 000-line file took 143 s there.
const slowIntelMac = process.platform === 'darwin' && process.arch === 'x64';

describe('hostile files', () => {
  it.each([
    ['binary garbage', Buffer.from(Array.from({ length: 4096 }, (_, i) => (i * 7919) % 256)), 'x.har'],
    ['not JSON at all', Buffer.from('this is not a traffic file'), 'notes.har'],
    ['JSON that is not a HAR', Buffer.from('{"hello":"world"}'), 'x.json'],
    ['a HAR whose entries are not objects', Buffer.from('{"log":{"version":"1.2","creator":{"name":"x","version":"1"},"entries":[1,"a",null]}}'), 'x.har'],
    ['XML with an entity bomb', Buffer.from('<?xml version="1.0"?><!DOCTYPE items [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">]><items><item><url>&b;</url></item></items>'), 'burp.xml'],
    ['XML with an external entity', Buffer.from('<?xml version="1.0"?><!DOCTYPE r [<!ENTITY x SYSTEM "file:///etc/passwd">]><nmaprun>&x;</nmaprun>'), 'scan.xml'],
    ['an empty file', Buffer.alloc(0), 'empty.har'],
  ])('%s is refused with a 4xx', async (_label, buf, name) => {
    const res = await upload(buf, name);
    expect(res.status, JSON.stringify(res.body)).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    await healthy();
  });

  it('a body nested 100 000 levels deep is stored without crashing, quickly', async () => {
    const deep = '['.repeat(100_000) + ']'.repeat(100_000);
    const t = Date.now();
    const res = await upload(har(entry(deep)), 'deep.har');
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(500);
    expect(Date.now() - t).toBeLessThan(15_000);
    await healthy();
  });

  it('a 5 MB single-line body and a 50 000-character URL do not hang anything', async () => {
    const t = Date.now();
    const res = await upload(har(entry('x'.repeat(5_000_000)), entry('{}', `https://api.shoplab.test/api/${'a'.repeat(50_000)}`)), 'big.har');
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(500);
    expect(Date.now() - t).toBeLessThan(20_000);
    await healthy();
  });

  it('a tool file of 200 000 one-line results is read within the line limit', async () => {
    const lines = Array.from({ length: 200_000 }, (_, i) => JSON.stringify({ url: `https://api.shoplab.test/api/p${i}`, status_code: 200, host: 'api.shoplab.test' })).join('\n');
    const t = Date.now();
    const res = await upload(Buffer.from(lines), 'httpx.jsonl');
    expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBeLessThan(500);
    // Windows (SQLite writes, real-time virus scanning of the data folder) took 269 s here once; the point is that it finishes, not how fast.
    expect(Date.now() - t).toBeLessThan(process.platform === 'win32' ? 540_000 : slowIntelMac ? 300_000 : 120_000);
    await healthy();
  }, process.platform === 'win32' ? 600_000 : slowIntelMac ? 330_000 : 150_000);

  it('a redaction-sized secret flood is masked without slowing to a crawl', async () => {
    const body = JSON.stringify({ tokens: Array.from({ length: 20_000 }, (_, i) => `eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ${i}FAKE.c2lnbmF0dXJl`) });
    const t = Date.now();
    const res = await upload(har(entry(body)), 'flood.har');
    expect(res.status).toBeLessThan(500);
    expect(Date.now() - t).toBeLessThan(20_000);
    const xs = (await request(app.getHttpServer()).get('/api/programs/shoplab-local/exchanges?take=500').set('Host', host()).set('Cookie', cookie).expect(200)).body as { id: string }[];
    for (const x of xs.slice(0, 5)) {
      const one = (await request(app.getHttpServer()).get(`/api/programs/shoplab-local/exchanges/${x.id}`).set('Host', host()).set('Cookie', cookie).expect(200)).body;
      expect(JSON.stringify(one)).not.toMatch(/eyJhbGciOiJIUzI1NiJ9\.eyJ/);
    }
  });
});

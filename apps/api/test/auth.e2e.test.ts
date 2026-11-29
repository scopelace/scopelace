import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.factory';
import { migrate } from './helpers';
import { hashPassword, passwordProblem, verifyPassword } from '../src/auth/password';
import { loadConfig, type AppConfig } from '../src/config';
import { PrismaService } from '../src/prisma/prisma.service';

const OWNER = { username: 'owner', password: 'a-long-FAKE-EXAMPLE-passphrase' };

let dir: string;
let config: AppConfig;
let app: INestApplication;

const host = () => `127.0.0.1:${config.port}`;
const get = (p: string, cookie = '') => request(app.getHttpServer()).get(p).set('Host', host()).set('Cookie', cookie);
const post = (p: string, cookie = '') => request(app.getHttpServer()).post(p).set('Host', host()).set('X-ScopeLace-Client', '1').set('Cookie', cookie);
const cookieOf = (res: request.Response) => ([] as string[]).concat(res.headers['set-cookie'] ?? [])[0] ?? '';

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scopelace-auth-test-'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SCOPELACE_DATA_DIR: dir,
    DATABASE_URL: `file:${join(dir, 'auth.db')}`,
    SCOPELACE_AI_WORKER: '0',
    SCOPELACE_AUTO_ANALYSIS: '0',
    SCOPELACE_CAIDO_WATCH_MS: '3600000',
    PRISMA_HIDE_UPDATE_MESSAGE: '1',
  };
  migrate(env);
  config = loadConfig(env);
  app = await createApp(config, false);
  await app.init();
});

afterAll(async () => {
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('passwords', () => {
  it('hashes with a fresh salt and verifies only the right password', async () => {
    const a = await hashPassword('the same password');
    const b = await hashPassword('the same password');
    expect(a).not.toBe(b);
    expect(a).toMatch(/^scrypt\$32768\$8\$1\$/);
    expect(await verifyPassword('the same password', a)).toBe(true);
    expect(await verifyPassword('the same passwore', a)).toBe(false);
    expect(await verifyPassword('x', 'garbage')).toBe(false);
  });

  it('asks for length, not symbols', () => {
    expect(passwordProblem('short')).toMatch(/12/);
    expect(passwordProblem('aaaaaaaaaaaaaaa')).toMatch(/repeated/);
    expect(passwordProblem('owner-is-my-password', 'owner')).toMatch(/username/);
    expect(passwordProblem('four plain words here')).toBeNull();
  });
});

describe('sign-in', () => {
  it('starts with first-run setup, and no data is reachable before it', async () => {
    expect((await get('/api/auth/status').expect(200)).body).toEqual({ setupRequired: true, authenticated: false });
    await get('/api/programs').expect(401);
    await get('/api/health').expect(200);
    // The sign-in page itself must load.
    const page = await get('/');
    expect([200, 404]).toContain(page.status);
  });

  it('creates the owner account once, with a safe session cookie', async () => {
    await post('/api/auth/setup').send({ username: 'x', password: OWNER.password }).expect(400);
    await post('/api/auth/setup').send({ ...OWNER, password: 'too short' }).expect(400);
    const res = await post('/api/auth/setup').send(OWNER).expect(201);
    const set = cookieOf(res);
    expect(set).toMatch(/^sl_session=[A-Za-z0-9_-]{43};/);
    expect(set).toContain('HttpOnly');
    expect(set).toContain('SameSite=Strict');
    await post('/api/auth/setup').send({ username: 'second', password: 'another-FAKE-EXAMPLE-pass' }).expect(409);

    const cookie = set.split(';')[0]!;
    expect((await get('/api/auth/status', cookie).expect(200)).body).toEqual({ setupRequired: false, authenticated: true, username: 'owner' });
    await get('/api/programs', cookie).expect(200);
  });

  it('stores only a hash of the session and of the password', async () => {
    const res = await post('/api/auth/login').send(OWNER).expect(200);
    const token = cookieOf(res).split(';')[0]!.split('=')[1]!;
    const prisma = app.get(PrismaService);
    const sessions = await prisma.session.findMany();
    expect(sessions.some((s) => s.id === token)).toBe(false);
    expect(sessions.every((s) => /^[0-9a-f]{64}$/.test(s.id))).toBe(true);
    const user = await prisma.user.findUniqueOrThrow({ where: { username: 'owner' } });
    expect(user.passwordHash).not.toContain(OWNER.password);
  });

  it('gives one message for a wrong password and an unknown user, and audits both', async () => {
    const a = await post('/api/auth/login').send({ ...OWNER, password: 'wrong-FAKE-EXAMPLE-pass' }).expect(401);
    const b = await post('/api/auth/login').send({ username: 'nobody', password: 'wrong-FAKE-EXAMPLE-pass' }).expect(401);
    expect(a.body.message).toBe(b.body.message);
    const cookie = cookieOf(await post('/api/auth/login').send(OWNER).expect(200)).split(';')[0]!;
    const audit = (await get('/api/audit', cookie).expect(200)).body as { action: string }[];
    expect(audit.filter((e) => e.action === 'auth.login-failed').length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(audit)).not.toContain('wrong-FAKE-EXAMPLE-pass');
  });

  it('signs out: the old cookie stops working', async () => {
    const cookie = cookieOf(await post('/api/auth/login').send(OWNER).expect(200)).split(';')[0]!;
    await get('/api/programs', cookie).expect(200);
    const out = await post('/api/auth/logout', cookie).expect(200);
    expect(cookieOf(out)).toContain('Max-Age=0');
    await get('/api/programs', cookie).expect(401);
  });

  it('changing the password ends every other session', async () => {
    const mine = cookieOf(await post('/api/auth/login').send(OWNER).expect(200)).split(';')[0]!;
    const other = cookieOf(await post('/api/auth/login').send(OWNER).expect(200)).split(';')[0]!;
    await post('/api/auth/password', mine).send({ current: 'nope', next: 'a-new-FAKE-EXAMPLE-passphrase' }).expect(400);
    const res = await post('/api/auth/password', mine).send({ current: OWNER.password, next: 'a-new-FAKE-EXAMPLE-passphrase' }).expect(200);
    expect(res.body.otherSessionsEnded).toBeGreaterThanOrEqual(1);
    await get('/api/programs', other).expect(401);
    await get('/api/programs', mine).expect(200);
    OWNER.password = 'a-new-FAKE-EXAMPLE-passphrase';
  });

  it('counts a wrong current password toward the lockout, so an open session cannot guess it', async () => {
    const mine = cookieOf(await post('/api/auth/login').send(OWNER).expect(200)).split(';')[0]!;
    for (let i = 0; i < 5; i++) await post('/api/auth/password', mine).send({ current: `guess-${i}-FAKE-EXAMPLE`, next: 'another-FAKE-EXAMPLE-passphrase' }).expect(400);
    // Locked now: even the right password is refused, here and at sign-in.
    await post('/api/auth/password', mine).send({ current: OWNER.password, next: 'another-FAKE-EXAMPLE-passphrase' }).expect(429);
    await post('/api/auth/login').send(OWNER).expect(429);
    await post('/api/auth/step-up', mine).send({ password: OWNER.password, purpose: 'test' }).expect(429);
    await app.get(PrismaService).user.update({ where: { username: 'owner' }, data: { lockedUntil: null } });
    await post('/api/auth/login').send(OWNER).expect(200);
  });

  it('treats a malformed session cookie as signed out, not as a server error', async () => {
    await get('/api/programs', 'sl_session=%E0%A4%A').expect(401);
    await get('/api/health', 'sl_session=%E0%A4%A').expect(200);
  });

  it('locks the account for 15 minutes after five wrong passwords', async () => {
    for (let i = 0; i < 5; i++) await post('/api/auth/login').send({ ...OWNER, password: `wrong-${i}-FAKE-EXAMPLE` }).expect(401);
    const locked = await post('/api/auth/login').send(OWNER).expect(429);
    expect(locked.body.message).toMatch(/Try again in 15 minutes/);
    // Unlock by hand (what time would do) so later tests can sign in.
    await app.get(PrismaService).user.update({ where: { username: 'owner' }, data: { lockedUntil: null } });
    await post('/api/auth/login').send(OWNER).expect(200);
  });
});

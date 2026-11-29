import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

export const TEST_USER = { username: 'tester', password: 'correct-horse-FAKE-EXAMPLE' };

/** Creates the first account (or signs in if it exists) and returns the session cookie. */
export async function signIn(app: INestApplication, host: string): Promise<string> {
  const server = app.getHttpServer();
  let res = await request(server).post('/api/auth/setup').set('Host', host).set('X-ScopeLace-Client', '1').send(TEST_USER);
  if (res.status === 409) res = await request(server).post('/api/auth/login').set('Host', host).set('X-ScopeLace-Client', '1').send(TEST_USER);
  const cookie = ([] as string[]).concat(res.headers['set-cookie'] ?? [])[0];
  if (!cookie) throw new Error(`sign-in failed: ${res.status} ${JSON.stringify(res.body)}`);
  const session = cookie.split(';')[0]!;
  // Confirm the password once so tests can use sensitive routes (step-up lasts five minutes).
  await request(server).post('/api/auth/step-up').set('Host', host).set('X-ScopeLace-Client', '1').set('Cookie', session).send({ password: TEST_USER.password, purpose: 'tests' }).expect(200);
  return session;
}

/** Applies migrations to a test database. On Windows the bin shim is prisma.cmd and needs a shell. */
export function migrate(env: NodeJS.ProcessEnv): void {
  const win = process.platform === 'win32';
  execFileSync(join(__dirname, '..', 'node_modules', '.bin', win ? 'prisma.cmd' : 'prisma'), ['migrate', 'deploy'], {
    cwd: join(__dirname, '..'),
    env,
    stdio: 'pipe',
    shell: win,
  });
}

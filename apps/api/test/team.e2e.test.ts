import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.factory';
import { loadConfig, type AppConfig } from '../src/config';
import { TeamFolderService } from '../src/team/team.service';
import { migrate, signIn } from './helpers';

/* Two ScopeLace installs (alice and bob) share one team folder; neither listens beyond its computer. */

const root = resolve(__dirname, '..', '..', '..');
const scope = JSON.parse(readFileSync(join(root, 'examples/scopes/shoplab.scope.json'), 'utf8')) as Record<string, unknown>;
const har = readFileSync(join(root, 'examples/synthetic-traffic/shoplab-basic.har'));
const PASS = 'team FAKE passphrase 1';
const win = process.platform === 'win32';

interface Member { dir: string; config: AppConfig; app: INestApplication; cookie: string }
let shared: string;
let alice: Member;
let bob: Member;

async function member(name: string): Promise<Member> {
  const dir = mkdtempSync(join(tmpdir(), `scopelace-team-${name}-`));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SCOPELACE_DATA_DIR: dir,
    DATABASE_URL: `file:${join(dir, 'team.db')}`,
    SCOPELACE_AI_WORKER: '0',
    SCOPELACE_AUTO_ANALYSIS: '0',
    SCOPELACE_CAIDO_WATCH_MS: '3600000',
    SCOPELACE_ZAP_WATCH_MS: '3600000',
    SCOPELACE_INBOX_DIR: join(dir, 'inbox'),
    SCOPELACE_INBOX_POLL_MS: '3600000',
    SCOPELACE_TEAM_POLL_MS: '3600000',
    PRISMA_HIDE_UPDATE_MESSAGE: '1',
  };
  migrate(env);
  const config = loadConfig(env);
  const app = await createApp(config, false);
  await app.init();
  const host = `127.0.0.1:${config.port}`;
  const cookie = await signIn(app, host);
  return { dir, config, app, cookie };
}
const host = (m: Member) => `127.0.0.1:${m.config.port}`;
const get = (m: Member, p: string) => request(m.app.getHttpServer()).get(p).set('Host', host(m)).set('Cookie', m.cookie);
const send = (m: Member, verb: 'post' | 'put' | 'delete', p: string) => request(m.app.getHttpServer())[verb](p).set('Host', host(m)).set('X-ScopeLace-Client', '1').set('Cookie', m.cookie);
const P = '/api/programs/shoplab-local';

beforeAll(async () => {
  shared = mkdtempSync(join(tmpdir(), 'scopelace-team-shared-'));
  alice = await member('alice');
  bob = await member('bob');
  for (const m of [alice, bob]) {
    await send(m, 'post', '/api/programs').send(scope).expect(201);
    await send(m, 'post', `${P}/imports`).attach('file', har, 'shoplab-basic.har').expect(201);
  }
  // Bob writes something alice does not have.
  const ep = ((await get(bob, `${P}/endpoints`).expect(200)).body as { id: string }[])[0]!;
  await send(bob, 'post', `${P}/hypotheses`).send({ endpointId: ep.id, title: 'Bob found this', rationale: 'Seen with two accounts.', verify: ['Repeat it'] }).expect(201);
});

afterAll(async () => {
  for (const m of [alice, bob]) {
    await m?.app.close();
    if (m) rmSync(m.dir, { recursive: true, force: true });
  }
  rmSync(shared, { recursive: true, force: true });
});

describe('team folder', () => {
  it('refuses a program id that would point outside its data folder', async () => {
    const outside = join(alice.dir, 'keep-me.json');
    writeFileSync(outside, '{}');
    await send(alice, 'delete', '/api/programs/..%2Fkeep-me/team-folder').expect(400);
    await get(alice, '/api/programs/..%2Fkeep-me/team-folder').expect(400);
    expect(existsSync(outside)).toBe(true);
  });

  it('refuses a relative path, a missing folder and ScopeLace\'s own data folder', async () => {
    const body = { handle: 'alice', passphrase: PASS };
    await send(alice, 'put', `${P}/team-folder`).send({ ...body, folder: 'shared' }).expect(400);
    await send(alice, 'put', `${P}/team-folder`).send({ ...body, folder: join(shared, 'nope') }).expect(400);
    await send(alice, 'put', `${P}/team-folder`).send({ ...body, folder: alice.dir }).expect(400);
    await send(alice, 'put', `${P}/team-folder`).send({ ...body, folder: join(alice.dir, 'inbox') }).expect(400);
    await send(alice, 'put', `${P}/team-folder`).send({ ...body, folder: shared, passphrase: 'short' }).expect(400);
  });

  it('writes each member\'s encrypted file and merges the other\'s, with their name on their work', async () => {
    const b = (await send(bob, 'put', `${P}/team-folder`).send({ folder: shared, handle: 'bob', passphrase: PASS }).expect(200)).body;
    expect(b).toMatchObject({ configured: true, handle: 'bob', lastError: null });
    expect(existsSync(join(shared, 'shoplab-local', 'bob.slbackup'))).toBe(true);
    expect(readFileSync(join(shared, 'shoplab-local', 'bob.slbackup')).toString('latin1')).not.toContain('Bob found this');

    const a = (await send(alice, 'put', `${P}/team-folder`).send({ folder: shared, handle: 'alice', passphrase: PASS }).expect(200)).body;
    expect(a.teammates).toEqual([expect.objectContaining({ name: 'bob.slbackup', error: null })]);
    expect(a.teammates[0].added).toBeGreaterThan(0);
    const hyps = (await get(alice, `${P}/hypotheses`).expect(200)).body as { title: string; author: string | null }[];
    expect(hyps.find((h) => h.title === 'Bob found this')?.author).toBe('bob');
    expect(readdirSync(join(shared, 'shoplab-local')).sort()).toEqual(['alice.slbackup', 'bob.slbackup']);

    // Bob picks up alice's file: nothing of his comes back twice.
    const b2 = (await send(bob, 'post', `${P}/team-folder/sync`).expect(201)).body;
    expect(b2.teammates).toEqual([expect.objectContaining({ name: 'alice.slbackup', error: null })]);
    const bobHyps = (await get(bob, `${P}/hypotheses`).expect(200)).body as { title: string }[];
    expect(bobHyps.filter((h) => h.title === 'Bob found this')).toHaveLength(1);
  });

  it('settles: once both have synced, further syncs write and merge nothing', async () => {
    // One more round so each has the other's latest file.
    await send(alice, 'post', `${P}/team-folder/sync`).expect(201);
    await send(bob, 'post', `${P}/team-folder/sync`).expect(201);
    const a1 = (await send(alice, 'post', `${P}/team-folder/sync`).expect(201)).body;
    const b1 = (await send(bob, 'post', `${P}/team-folder/sync`).expect(201)).body;
    const a2 = (await send(alice, 'post', `${P}/team-folder/sync`).expect(201)).body;
    const b2 = (await send(bob, 'post', `${P}/team-folder/sync`).expect(201)).body;
    expect(a2.lastExportAt).toBe(a1.lastExportAt);
    expect(b2.lastExportAt).toBe(b1.lastExportAt);
    expect(a2.teammates[0].at).toBe(a1.teammates[0].at);
    expect(b2.teammates[0].at).toBe(b1.teammates[0].at);
    // Merging never inflates counts: the endpoint hit counts match the requests stored.
    const eps = (await get(alice, `${P}/endpoints`).expect(200)).body as { hitCount: number }[];
    const xs = (await get(alice, `${P}/exchanges?take=500`).expect(200)).body as unknown[];
    expect(eps.reduce((n, e) => n + e.hitCount, 0)).toBe(xs.length);
  });

  it('carries claims and comments between members, and settles', async () => {
    const ep = ((await get(bob, `${P}/endpoints`).expect(200)).body as { id: string; pathTemplate: string }[])[0]!;
    const c = (await send(bob, 'post', `${P}/endpoints/${ep.id}/claim`).send({ on: true }).expect(201)).body;
    expect(c).toMatchObject({ status: 'testing', claimedBy: 'bob' });
    const bobFinding = ((await get(bob, `${P}/hypotheses`).expect(200)).body as { id: string; title: string }[]).find((h) => h.title === 'Bob found this')!;
    await send(bob, 'post', `${P}/hypotheses/${bobFinding.id}/comments`).send({ text: 'Reproduced on staging too.' }).expect(201);
    await send(bob, 'post', `${P}/team-folder/sync`).expect(201);
    await send(alice, 'post', `${P}/team-folder/sync`).expect(201);
    // Alice sees bob's claim on the same endpoint and his comment on the same finding.
    const aliceEp = ((await get(alice, `${P}/endpoints`).expect(200)).body as { id: string; pathTemplate: string; method: string }[]).find((e) => e.pathTemplate === ep.pathTemplate)!;
    const next = (await get(alice, `${P}/test-next`).expect(200)).body as { queue: { id: string; claimedBy: string | null }[] };
    expect(next.queue.find((e) => e.id === aliceEp.id)?.claimedBy).toBe('bob');
    const aliceFinding = ((await get(alice, `${P}/hypotheses`).expect(200)).body as { id: string; title: string }[]).find((h) => h.title === 'Bob found this')!;
    const comments = (await get(alice, `${P}/hypotheses/${aliceFinding.id}/comments`).expect(200)).body as { author: string; text: string; id: string }[];
    expect(comments).toEqual([expect.objectContaining({ author: 'bob', text: 'Reproduced on staging too.' })]);
    // Alice cannot remove bob's comment; she answers instead.
    await send(alice, 'delete', `${P}/comments/${comments[0]!.id}`).expect(400);
    await send(alice, 'post', `${P}/hypotheses/${aliceFinding.id}/comments`).send({ text: 'Thanks, adding it to the report.' }).expect(201);
    // Bob releases; after a round, alice sees it released, and nothing is duplicated.
    await send(bob, 'post', `${P}/endpoints/${ep.id}/claim`).send({ on: false }).expect(201);
    for (let i = 0; i < 2; i++) {
      await send(bob, 'post', `${P}/team-folder/sync`).expect(201);
      await send(alice, 'post', `${P}/team-folder/sync`).expect(201);
    }
    const after = (await get(alice, `${P}/test-next`).expect(200)).body as { queue: { id: string; claimedBy: string | null }[] };
    expect(after.queue.find((e) => e.id === aliceEp.id)?.claimedBy).toBeNull();
    const bobComments = (await get(bob, `${P}/hypotheses/${bobFinding.id}/comments`).expect(200)).body as { author: string }[];
    expect(bobComments.map((x) => x.author)).toEqual(['bob', 'alice']);
    expect(((await get(alice, `${P}/hypotheses/${aliceFinding.id}/comments`).expect(200)).body as unknown[]).length).toBe(2);
  });

  it('shares watch rules: bob\'s rule reaches alice with his name and checks her traffic at once', async () => {
    await send(bob, 'post', `${P}/rules`).send({ name: 'Mentions ShopLab', severity: 'low', definition: { all: [{ target: 'response.body', op: 'contains', value: 'ShopLab' }] } }).expect(201);
    await send(bob, 'post', `${P}/team-folder/sync`).expect(201);
    await send(alice, 'post', `${P}/team-folder/sync`).expect(201);
    const rules = (await get(alice, `${P}/rules`).expect(200)).body as { id: string; name: string; author: string | null }[];
    const shared = rules.find((r) => r.name === 'Mentions ShopLab');
    expect(shared?.author).toBe('bob');
    const matches = (await get(alice, `${P}/rule-matches?ruleId=${shared!.id}`).expect(200)).body as unknown[];
    expect(matches.length).toBeGreaterThan(0);
    // Syncing again adds no second copy.
    await send(bob, 'post', `${P}/team-folder/sync`).expect(201);
    await send(alice, 'post', `${P}/team-folder/sync`).expect(201);
    expect(((await get(alice, `${P}/rules`).expect(200)).body as { name: string }[]).filter((r) => r.name === 'Mentions ShopLab')).toHaveLength(1);
  });

  it.skipIf(win)('never follows a link in the shared folder, and reports a wrong passphrase', async () => {
    const secret = join(alice.dir, 'outside.slbackup');
    writeFileSync(secret, 'not for the team');
    symlinkSync(secret, join(shared, 'shoplab-local', 'mallory.slbackup'));
    writeFileSync(join(shared, 'shoplab-local', 'eve.slbackup'), Buffer.from('SLBK-not-a-real-file'));
    const s = (await send(alice, 'post', `${P}/team-folder/sync`).expect(201)).body as { teammates: { name: string; error: string | null }[] };
    expect(s.teammates.find((t) => t.name === 'mallory.slbackup')?.error).toBe('Not a plain file: skipped');
    expect(s.teammates.find((t) => t.name === 'eve.slbackup')?.error).toBeTruthy();
    expect(s.teammates.find((t) => t.name === 'bob.slbackup')?.error).toBeNull();
  });

  it('stops while the kill switch is on, and stops for good when switched off', async () => {
    mkdirSync(join(shared, 'shoplab-local'), { recursive: true });
    await send(alice, 'post', `${P}/kill-switch`).send({ on: true }).expect(201);
    const ep = ((await get(alice, `${P}/endpoints`).expect(200)).body as { id: string }[])[0]!;
    const before = (await get(alice, `${P}/team-folder`).expect(200)).body.lastExportAt as string;
    await send(alice, 'post', `${P}/kill-switch`).send({ on: false }).expect(201);
    await send(alice, 'post', `${P}/hypotheses`).send({ endpointId: ep.id, title: 'Alice later', rationale: 'Another.', verify: ['Check'] }).expect(201);
    await send(alice, 'post', `${P}/kill-switch`).send({ on: true }).expect(201);
    await alice.app.get(TeamFolderService).sync('shoplab-local');
    expect((await get(alice, `${P}/team-folder`).expect(200)).body.lastExportAt).toBe(before);
    await send(alice, 'post', `${P}/kill-switch`).send({ on: false }).expect(201);
    await send(alice, 'delete', `${P}/team-folder`).expect(200);
    expect((await get(alice, `${P}/team-folder`).expect(200)).body).toEqual({ configured: false });
  });
});

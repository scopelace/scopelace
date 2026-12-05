import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { signIn } from './auth';

/* Two apps in one program stay apart; a new answer after a verdict shows; the ready workflows list it. */

const H = { 'X-ScopeLace-Client': '1' };
const ID = 'two-apps';
const shots = process.env.SCOPELACE_SHOTS;

const har = (when: string, hosts: [string, number][]) => Buffer.from(JSON.stringify({ log: { version: '1.2', creator: { name: 'fictional', version: '1' }, entries: hosts.map(([host, status]) => ({ startedDateTime: when, time: 1, request: { method: 'GET', url: `https://${host}/api/health`, httpVersion: 'HTTP/1.1', headers: [], queryString: [], cookies: [], headersSize: -1, bodySize: 0 }, response: { status, statusText: '', httpVersion: 'HTTP/1.1', headers: [], cookies: [], content: { size: 0, mimeType: 'application/json' }, redirectURL: '', headersSize: -1, bodySize: 0 }, cache: {}, timings: { send: 0, wait: 1, receive: 0 } })) } }));

test('two apps with the same path stay apart, and a new answer after a verdict is reported', async ({ page }) => {
  await signIn(page);
  const scope = { schemaVersion: 1, id: ID, name: 'Two apps (fictional)', authorization: { source: 'Synthetic test program', confirmedBy: 'e2e', confirmedAt: '2026-11-20', allowsActiveTesting: false }, rules: [{ kind: 'include', host: 'shop.apps.test' }, { kind: 'include', host: 'admin.apps.test' }], killSwitch: false };
  expect((await page.request.post('/api/programs', { headers: H, data: scope })).status()).toBe(201);
  const upload = async (name: string, buffer: Buffer) => expect((await page.request.post(`/api/programs/${ID}/imports`, { headers: H, multipart: { file: { name, mimeType: 'application/json', buffer } } })).status()).toBe(201);
  await upload('one.har', har('2026-11-10T10:00:00Z', [['shop.apps.test', 200], ['admin.apps.test', 200]]));

  const eps = (await (await page.request.get(`/api/programs/${ID}/endpoints`)).json()) as { id: string; host: string }[];
  expect(eps.map((e) => e.host).sort()).toEqual(['admin.apps.test', 'shop.apps.test']);
  for (const e of eps) {
    const c = (await (await page.request.post(`/api/programs/${ID}/test-cases`, { headers: H, data: { title: `Health answers on ${e.host}`, expected: 'Status: 200', endpointId: e.id } })).json()) as { id: string };
    expect((await page.request.put(`/api/programs/${ID}/test-cases/${c.id}/result`, { headers: H, data: { result: 'passed' } })).ok()).toBeTruthy();
  }
  await upload('two.har', har('2026-11-20T10:00:00Z', [['admin.apps.test', 503]]));

  await page.goto(`/p/${ID}/cards`);
  const cards = page.getByRole('list', { name: 'Test cards' });
  await expect(cards.getByRole('listitem')).toHaveCount(2);
  await page.getByLabel('App (host)').selectOption('shop.apps.test');
  await expect(cards.getByRole('listitem')).toHaveCount(1);
  await expect(cards).not.toContainText('Changed since tested');
  await page.getByLabel('App (host)').selectOption('');
  await expect(cards.getByRole('listitem').filter({ hasText: 'admin.apps.test' })).toContainText('Changed since tested: now 503');

  await page.goto(`/p/${ID}/workflows?w=deploy`);
  const list = page.getByRole('list', { name: 'What changed since you tested' });
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list).toContainText('admin.apps.test');
  await list.getByRole('link', { name: 'Open card' }).click();
  await expect(page.getByRole('note').filter({ hasText: 'Changed since you tested it' })).toContainText('503');

  await page.goto('/p/teamboard-demo/workflows');
  if (await page.getByRole('radiogroup', { name: 'Workflow' }).count()) await expect(page.getByRole('list', { name: 'Flow' }).getByRole('listitem')).toHaveCount(5);
  if (shots) await page.screenshot({ path: join(shots, 'workflows.png') });
  await page.request.post('/api/labs/teamboard/load', { headers: H });
  await page.goto('/p/teamboard-demo/workflows');
  await expect(page.getByRole('list', { name: 'Access check across roles' }).getByRole('listitem').first()).toContainText('Never recorded for');
  if (shots) await page.screenshot({ path: join(shots, 'workflows.png') });
});

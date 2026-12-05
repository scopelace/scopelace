import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { signIn } from './auth';

/* A test card from question to report: expected status, what came back from the proxy, the tester's verdict. */

const H = { 'X-ScopeLace-Client': '1' };
const ID = 'card-cart';
const shots = process.env.SCOPELACE_SHOTS;

test('test card: question, resend read back, expected against recorded, finding in the report', async ({ page }) => {
  await signIn(page);
  const scope = JSON.parse(readFileSync(resolve('examples/scopes/shoplab.scope.json'), 'utf8')) as Record<string, unknown>;
  expect((await page.request.post('/api/programs', { headers: H, data: { ...scope, id: ID, name: 'Test card (fictional)' } })).status()).toBe(201);
  const upload = async (name: string) => expect((await page.request.post(`/api/programs/${ID}/imports`, { headers: H, multipart: { file: { name, mimeType: 'application/json', buffer: readFileSync(resolve('tests/fixtures', name)) } } })).status()).toBe(201);
  await upload('cart-checkout-a.har');

  const endpoints = (await (await page.request.get(`/api/programs/${ID}/endpoints`)).json()) as { id: string; method: string }[];
  await page.goto(`/p/${ID}/relations?focus=${endpoints.find((e) => e.method === 'POST')!.id}`);
  await page.getByRole('link', { name: 'New test card' }).click();
  await page.getByLabel('What do you want to know?').fill('Does adding to the cart still work?');
  await page.getByLabel('Expected status').fill('200');
  await page.getByRole('button', { name: 'Create the card' }).click();

  const flow = page.getByRole('list', { name: 'Flow' });
  await expect(flow.getByRole('button')).toHaveCount(5);
  await flow.getByRole('button', { name: /Came back/ }).click();
  const back = page.getByRole('region', { name: 'Back from your proxy' });
  await expect(back).toContainText('Nothing new on this endpoint');
  await upload('cart-checkout-b.har');
  await back.getByRole('button', { name: 'Check again' }).click();
  await expect(back.getByRole('radio')).toHaveCount(1);
  await flow.getByRole('button', { name: /Expected vs recorded/ }).click();
  await expect(page.getByRole('status').filter({ hasText: 'recorded 503' })).toContainText('not as expected');
  await expect(page.getByRole('list', { name: 'Recorded sequence' }).getByRole('listitem')).toHaveCount(2);

  await flow.getByRole('button', { name: /Verdict/ }).click();
  const verdict = page.getByRole('region', { name: 'Your verdict' });
  await verdict.getByLabel('Severity').selectOption('high');
  await verdict.getByRole('button', { name: 'Confirm finding' }).click();
  await expect(verdict).toContainText('Finding logged (high)');
  if (shots) await page.screenshot({ path: join(shots, 'card.png'), fullPage: true });

  const report = await (await page.request.get(`/api/programs/${ID}/report/markdown`)).text();
  expect(report).toContain('Does adding to the cart still work?');
  expect(report).toContain('503');
});

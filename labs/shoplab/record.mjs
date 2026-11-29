// Records realistic ShopLab browsing as HAR files, one per user, using a real
// browser (Playwright). Usage: node labs/shoplab/record.mjs [baseUrl] [outDir]
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { pathToFileURL } from 'node:url';

async function session(browser, base, harPath, who, steps) {
  const context = await browser.newContext({ recordHar: { path: harPath, content: 'embed' } });
  const page = await context.newPage();
  await page.goto(base + '/');
  await page.fill('input[name=email]', `${who}@shoplab.test`);
  await page.fill('input[name=password]', `FAKE-${who}-pass`);
  await page.click('button');
  await page.waitForFunction(() => document.getElementById('out').textContent.includes('token'));
  for (const [method, path, body] of steps) {
    // `api` and `token` are defined by the ShopLab page itself.
    await page.evaluate(([m, p, b]) => api(p, { method: m, ...(b && { body: JSON.stringify(b) }) }), [method, path, body]);
  }
  await context.close();
}

export async function recordShopLab(browser, base, outDir) {
  mkdirSync(outDir, { recursive: true });
  const alice = join(outDir, 'shoplab-alice.har');
  const bob = join(outDir, 'shoplab-bob.har');
  await session(browser, base, alice, 'alice', [
    ['GET', '/api/me'],
    ['PUT', '/api/me', { name: 'Alice Example' }],
    ['GET', '/api/orders'],
    ['GET', '/api/orders/1001'],
    ['POST', '/api/cart/items', { productId: 1, quantity: 2 }],
    ['POST', '/api/cart/coupon', { code: 'WELCOME10' }],
    ['GET', '/api/cart'],
    ['POST', '/api/checkout', { shipTo: '1 Example Street, Testville' }],
    ['POST', '/api/__lab/reset'],
  ]);
  await session(browser, base, bob, 'bob', [
    ['GET', '/api/me'],
    ['GET', '/api/orders'],
    ['GET', '/api/orders/1002'],
    ['GET', '/api/admin/users'],
    ['GET', '/api/cart'],
  ]);
  return { alice, bob };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const base = process.argv[2] ?? 'http://127.0.0.1:4100';
  const out = resolve(process.argv[3] ?? 'captures');
  const browser = await chromium.launch();
  const files = await recordShopLab(browser, base, out);
  await browser.close();
  console.log(`Recorded:\n  ${files.alice}\n  ${files.bob}`);
}

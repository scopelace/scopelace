// Records ordinary WalletLab use as HAR files, one per user, with a real
// browser (Playwright): two people using their wallets normally, no attacks.
// Usage: node labs/walletlab/record.mjs [baseUrl] [outDir]
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

async function session(browser, base, harPath, who, steps) {
  const context = await browser.newContext({ recordHar: { path: harPath, content: 'embed' } });
  const page = await context.newPage();
  await page.goto(base + '/');
  await page.fill('input[name=email]', `${who}@walletlab.test`);
  await page.fill('input[name=password]', `FAKE-${who}-pass`);
  await page.click('button');
  await page.waitForFunction(() => document.getElementById('out').textContent.includes('token'));
  for (const [method, path, body] of steps) {
    // `api` is defined by the WalletLab page itself; {lastTx} uses the newest transaction.
    await page.evaluate(
      async ([m, p, b]) => {
        if (p.includes('{lastTx}')) {
          const txs = await api('/api/transactions');
          p = p.replace('{lastTx}', txs.at(-1)?.id ?? 'tx_0');
        }
        return api(p, { method: m, ...(b && { body: JSON.stringify(b) }) });
      },
      [method, path, body],
    );
  }
  await context.close();
}

export const WALLETLAB_USERS = {
  alice: [
    ['GET', '/api/me'],
    ['GET', '/api/wallet'],
    ['POST', '/api/transfers', { to: 'bob@walletlab.test', amount: 12.5, currency: 'EUR' }],
    ['GET', '/api/transactions'],
    ['GET', '/api/transactions/{lastTx}'],
    ['POST', '/api/exchange', { from: 'EUR', to: 'USD', amount: 20 }],
    ['POST', '/api/vouchers/redeem', { code: 'WELCOME5' }],
    ['GET', '/api/plans'],
    ['POST', '/api/subscriptions', { plan: 'pro', price: 9.99 }],
    ['POST', '/api/withdrawals', { amount: 25, currency: 'EUR', iban: 'XX00FAKE00001234' }],
  ],
  bob: [
    ['GET', '/api/me'],
    ['GET', '/api/wallet'],
    ['POST', '/api/referrals/claim', { code: 'ALICE-REF' }],
    ['GET', '/api/transactions'],
    ['GET', '/api/transactions/{lastTx}'],
    ['POST', '/api/exchange', { from: 'USD', to: 'EUR', amount: 10 }],
  ],
};

export async function recordWalletLab(browser, base, outDir) {
  mkdirSync(outDir, { recursive: true });
  const files = {};
  for (const [who, steps] of Object.entries(WALLETLAB_USERS)) {
    files[who] = join(outDir, `walletlab-${who}.har`);
    await session(browser, base, files[who], who, steps);
  }
  await fetch(base + '/api/__lab/reset', { method: 'POST' });
  return files;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const base = process.argv[2] ?? 'http://127.0.0.1:4400';
  const out = resolve(process.argv[3] ?? 'captures');
  const browser = await chromium.launch();
  const files = await recordWalletLab(browser, base, out);
  await browser.close();
  console.log(`Recorded:\n  ${Object.values(files).join('\n  ')}`);
}

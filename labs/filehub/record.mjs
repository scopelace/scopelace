// Records ordinary FileHub use as HAR files, one per user, with a real
// browser (Playwright): two people storing and sharing files, no attacks.
// Usage: node labs/filehub/record.mjs [baseUrl] [outDir]
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

async function session(browser, base, harPath, who, steps) {
  const context = await browser.newContext({ recordHar: { path: harPath, content: 'embed' } });
  const page = await context.newPage();
  await page.goto(base + '/');
  await page.fill('input[name=email]', `${who}@filehub.test`);
  await page.fill('input[name=password]', `FAKE-${who}-pass`);
  await page.click('button');
  await page.waitForFunction(() => document.getElementById('out').textContent.includes('token'));
  // `api` is defined by the FileHub page; {share} and {signed} follow the link the previous step returned.
  await page.evaluate(async (list) => {
    let last = {};
    for (const [m, p, b] of list) {
      const path = p === '{share}' || p === '{signed}' ? last.url : p;
      last = await api(path, { method: m, ...(b && { body: JSON.stringify(b) }) });
    }
  }, steps);
  await context.close();
}

const png = Buffer.from('FAKE-PNG-AVATAR').toString('base64');

export const FILEHUB_USERS = {
  alice: [
    ['GET', '/api/me'],
    ['GET', '/api/files'],
    ['GET', '/api/quota'],
    ['GET', '/api/files/file_8101'],
    ['GET', '/api/files/file_8101/content'],
    ['GET', '/api/files/download?name=report.pdf'],
    ['POST', '/api/files', { name: 'holiday.png', contentType: 'image/png', size: 15, dataBase64: png }],
    ['POST', '/api/files/file_8101/share'],
    ['GET', '{share}'],
    ['POST', '/api/files/file_8101/signed-url'],
    ['GET', '{signed}'],
  ],
  bob: [
    ['GET', '/api/me'],
    ['GET', '/api/files'],
    ['GET', '/api/files/file_8103'],
    ['POST', '/api/files', { name: 'notes.txt', contentType: 'text/plain', size: 11, dataBase64: Buffer.from('FAKE notes.').toString('base64') }],
    ['GET', '/api/files'],
    ['DELETE', '/api/files/file_8104'],
  ],
};

export async function recordFileHub(browser, base, outDir) {
  mkdirSync(outDir, { recursive: true });
  const files = {};
  for (const [who, steps] of Object.entries(FILEHUB_USERS)) {
    files[who] = join(outDir, `filehub-${who}.har`);
    await session(browser, base, files[who], who, steps);
  }
  await fetch(base + '/api/__lab/reset', { method: 'POST' });
  return files;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const base = process.argv[2] ?? 'http://127.0.0.1:4500';
  const out = resolve(process.argv[3] ?? 'captures');
  const browser = await chromium.launch();
  const files = await recordFileHub(browser, base, out);
  await browser.close();
  console.log(`Recorded:\n  ${Object.values(files).join('\n  ')}`);
}

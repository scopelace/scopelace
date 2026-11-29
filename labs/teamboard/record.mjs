// Records ordinary TeamBoard use as HAR files, one per user, with a real
// browser (Playwright): four people doing their normal work, no attacks.
// The bugs are for you to find in the result.
// Usage: node labs/teamboard/record.mjs [baseUrl] [outDir]
/* global token -- defined by the TeamBoard page inside page.evaluate */
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { pathToFileURL } from 'node:url';

async function session(browser, base, harPath, who, steps) {
  const context = await browser.newContext({ recordHar: { path: harPath, content: 'embed' } });
  const page = await context.newPage();
  await page.goto(base + '/');
  await page.fill('input[name=email]', `${who}@teamboard.test`);
  await page.fill('input[name=password]', `FAKE-${who}-pass`);
  await page.click('button');
  await page.waitForFunction(() => document.getElementById('out').textContent.includes('token'));
  for (const [method, path, body] of steps) {
    // `api` and `token` are defined by the TeamBoard page itself; CSV is read as text.
    await page.evaluate(
      ([m, p, b]) => (p.includes('format=csv') ? fetch(p, { headers: { Authorization: 'Bearer ' + token } }).then((r) => r.text()) : api(p, { method: m, ...(b && { body: JSON.stringify(b) }) })),
      [method, path, body],
    );
  }
  await context.close();
}

export const TEAMBOARD_USERS = {
  // Owner of Acme: runs the workspace.
  alice: [
    ['GET', '/api/me'],
    ['GET', '/api/workspaces/ws-101/projects'],
    ['GET', '/api/workspaces/ws-101/tasks'],
    ['GET', '/api/workspaces/ws-101/tasks/5002'],
    ['GET', '/api/workspaces/ws-101/members'],
    ['GET', '/api/users/u-202'],
    ['POST', '/api/workspaces/ws-101/invites', { email: 'new.hire@teamboard.test', role: 'member' }],
    ['PUT', '/api/workspaces/ws-101/settings', { name: 'Acme (example)' }],
    ['GET', '/api/workspaces/ws-101/export'],
  ],
  // Member of Acme: works on tasks.
  bob: [
    ['GET', '/api/me'],
    ['GET', '/api/workspaces/ws-101/tasks'],
    ['GET', '/api/workspaces/ws-101/tasks/5001'],
    ['PATCH', '/api/tasks/5001', { status: 'review' }],
    ['POST', '/api/workspaces/ws-101/tasks', { projectId: 'p-311', title: 'Update hero image' }],
    ['GET', '/api/users/u-201'],
  ],
  // Viewer at Acme: reads only.
  dave: [
    ['GET', '/api/me'],
    ['GET', '/api/workspaces/ws-101/tasks'],
    ['GET', '/api/workspaces/ws-101/tasks/5003'],
    ['GET', '/api/workspaces/ws-101/members'],
    ['GET', '/api/workspaces/ws-101/export?format=csv'],
  ],
  // Owner of Globex, another company on the same service.
  carol: [
    ['GET', '/api/me'],
    ['GET', '/api/workspaces/ws-102/projects'],
    ['GET', '/api/workspaces/ws-102/tasks'],
    ['GET', '/api/workspaces/ws-102/tasks/6001'],
    ['GET', '/api/users/u-301'],
  ],
};

export async function recordTeamBoard(browser, base, outDir) {
  mkdirSync(outDir, { recursive: true });
  const files = {};
  for (const [who, steps] of Object.entries(TEAMBOARD_USERS)) {
    files[who] = join(outDir, `teamboard-${who}.har`);
    await session(browser, base, files[who], who, steps);
  }
  await fetch(base + '/api/__lab/reset', { method: 'POST' });
  return files;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const base = process.argv[2] ?? 'http://127.0.0.1:4200';
  const out = resolve(process.argv[3] ?? 'captures');
  const browser = await chromium.launch();
  const files = await recordTeamBoard(browser, base, out);
  await browser.close();
  console.log(`Recorded:\n  ${Object.values(files).join('\n  ')}`);
}

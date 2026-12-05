import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { signIn } from './auth';

/*
 * Two longer walkthroughs, recorded from the real app on the TeamBoard practice app (planted bugs, invented data):
 *   1. security research: scope, traffic, leads, access matrix, proof, report
 *   2. QA: QA mode, requests, endpoints to test, test cases, a failed case that becomes a defect, retest, report
 * The app never sends a request to a target, so the "request again" step happens in the person's proxy; the video says so.
 * Run: pnpm demo:walkthroughs   (writes ~/ScopeLace-launch-videos/walkthrough-*.webm; SCOPELACE_CLIPS_DIR changes the folder)
 */

test.skip(!process.env.SCOPELACE_WALK, 'set SCOPELACE_WALK=1 (pnpm demo:walkthroughs) to record the walkthroughs');
test.use({ video: { mode: 'on', size: { width: 1440, height: 900 } }, viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference' });
test.setTimeout(420_000);
test.beforeEach(async ({ page }) => {
  page.setDefaultTimeout(8000);
  await page.addInitScript(() => {
    try {
      localStorage.setItem('scopelace.appearance', JSON.stringify({ accent: 'signal', custom: '#ff7a59', surface: 'carbon', density: 'comfortable', motion: 'full', palette: 'standard', scale: 'normal' }));
    } catch { /* storage unavailable */ }
  });
});

const OUT = process.env.SCOPELACE_CLIPS_DIR ?? join(homedir(), 'ScopeLace-launch-videos');
const H = { 'X-ScopeLace-Client': '1' };
const A = '/api/programs/teamboard-demo';
const P = '/p/teamboard-demo';
const samples = (f: string) => resolve('examples/tool-results', f);
const pause = (page: Page, ms = 2500) => page.waitForTimeout(ms);

async function caption(page: Page, text: string) {
  await page.evaluate((t) => {
    let el = document.getElementById('clip-caption');
    if (!el) {
      el = document.createElement('div');
      el.id = 'clip-caption';
      el.setAttribute('style', 'position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:2147483647;max-width:1100px;padding:14px 26px;border-radius:12px;background:rgba(0,0,0,.92);border:1px solid #00d9ee;color:#e8eefc;font:600 26px/1.3 system-ui,sans-serif;text-align:center;box-shadow:0 8px 30px rgba(0,0,0,.5)');
      document.body.appendChild(el);
    }
    el.textContent = t;
  }, text);
}
const go = async (page: Page, url: string, text: string, ms = 3500) => {
  await page.goto(url);
  await caption(page, text);
  await pause(page, ms);
};
const soft = async (fn: () => Promise<unknown>) => {
  try {
    await fn();
  } catch {
    /* the clip goes on */
  }
};
async function save(page: Page, name: string) {
  const video = page.video();
  await page.close();
  if (video) {
    mkdirSync(OUT, { recursive: true });
    copyFileSync(await video.path(), join(OUT, `${name}.webm`));
  }
}
const loadLab = async (page: Page) => {
  const r = await page.request.post('/api/labs/teamboard/load', { headers: H });
  expect([201, 409]).toContain(r.status());
};
async function drop(files: string[]) {
  const dir = join(process.env.E2E_DATA_DIR ?? '', 'inbox', 'teamboard-demo');
  mkdirSync(dir, { recursive: true });
  for (const f of files) writeFileSync(join(dir, f.split('/').pop()!), readFileSync(samples(f)));
}
async function waitForLeads(page: Page, atLeast: number) {
  await expect.poll(async () => {
    const body = (await (await page.request.get(`${A}/leads`)).json()) as { leads?: unknown[] } | unknown[];
    return Array.isArray(body) ? body.length : (body.leads?.length ?? 0);
  }, { timeout: 60_000, intervals: [1000] }).toBeGreaterThanOrEqual(atLeast);
}
const card = async (page: Page, title: string, line1: string, line2: string, ms = 4500) => {
  await page.setContent(`<body style="margin:0;background:#000000;color:#e8eefc;display:grid;place-items:center;height:100vh;text-align:center;font-family:system-ui">
    <div><h1 style="font:700 84px system-ui;margin:0">SCOPE<span style="color:#00d9ee">LACE</span></h1>
    <p style="font:600 40px system-ui;color:#e8eefc;margin:30px 0 0">${title}</p>
    <p style="font:28px system-ui;color:#a4b1d1;margin:22px 0 0">${line1}</p>
    <p style="font:24px system-ui;color:#7683a6;margin:26px 0 0">${line2}</p></div></body>`);
  await pause(page, ms);
};
const endCard = async (page: Page) => {
  await page.setContent(`<body style="margin:0;background:#000000;color:#e8eefc;display:grid;place-items:center;height:100vh;text-align:center;font-family:system-ui">
    <div><h1 style="font:700 80px system-ui;margin:0">SCOPE<span style="color:#00d9ee">LACE</span></h1>
    <p style="font:30px system-ui;color:#a4b1d1;margin:22px 0 40px">Free · local · open source</p>
    <p style="font:600 34px ui-monospace,Menlo,monospace;color:#00d9ee;margin:0">github.com/scopelace/scopelace</p>
    <p style="font:22px system-ui;color:#7683a6;margin-top:30px">Use it on targets you are authorized to test, or on the practice labs. Independent project, not affiliated with the tools it reads.</p></div></body>`);
  await pause(page, 6000);
};

test('walkthrough 1: security research, from the first request to the report', async ({ page }) => {
  await card(page, 'One bug, start to finish', 'A security walkthrough on a practice app with planted bugs', 'Nothing here is a real target. ScopeLace never sends a request to one.');
  await signIn(page);
  await loadLab(page);

  // Prepare the finding the video ends on (the same request as two users).
  const eps = (await (await page.request.get(`${A}/endpoints`)).json()) as { id: string }[];
  let findingId = '';
  for (const e of eps) {
    const pairs = (await (await page.request.get(`${A}/endpoints/${e.id}/user-pairs`)).json()) as { baseline: { id: string }; other: { id: string; status: number } }[];
    const p = pairs.find((x) => x.other.status < 300);
    if (!p) continue;
    const f = await page.request.post(`${A}/endpoints/${e.id}/user-pairs/finding`, { headers: H, data: { baselineId: p.baseline.id, proofId: p.other.id } });
    if (!f.ok()) continue;
    findingId = ((await f.json()) as { id: string }).id;
    await page.request.post(`/api/hypotheses/${findingId}/decision`, { headers: H, data: { status: 'confirmed', severity: 'high', notes: 'Reproduced with two test accounts from different workspaces.' } });
    break;
  }

  await go(page, `${P}/overview`, '1. A program holds one target: its traffic, leads and findings', 5500);
  await go(page, `${P}/scope`, '2. Set the scope first: what is in, what is out', 6500);
  await go(page, `${P}/traffic`, '3. Test in your own proxy. The requests arrive here, in scope only, secrets masked', 6500);

  await page.goto(`${P}/import`);
  await soft(async () => { await page.mouse.wheel(0, 560); });
  await caption(page, '4. Scan results work too: drop the files your tools write into one folder');
  await pause(page, 4500);
  await drop(['shoplab-trivy.json', 'shoplab-checkov.json', 'shoplab-tfsec.json']);
  await waitForLeads(page, 1);
  await go(page, `${P}/leads`, '5. Each result becomes a lead: an idea to verify, with its reason', 6500);
  await go(page, `${P}/flow`, '6. Every endpoint as a flow. The untested ones are bright', 7000);
  await go(page, `${P}/relations`, '7. Who hands out each token, and where it is used', 6000);
  await go(page, `${P}/access`, '8. Access Matrix: which test user can call what', 7500);

  if (findingId) {
    await go(page, `${P}/findings?view=list&open=${findingId}`, '9. Verify it in your proxy as a second user, then record the proof', 4500);
    await soft(async () => { await page.getByRole('region', { name: 'Proof view' }).scrollIntoViewIfNeeded(); });
    await caption(page, 'Proof: the same request as two users, side by side, secrets masked');
    await pause(page, 8000);
  }
  await go(page, `${P}/report`, '10. What you verified becomes a report with the proof inside', 4500);
  await soft(async () => { await page.mouse.wheel(0, 700); });
  await pause(page, 5000);
  await endCard(page);
  await save(page, 'walkthrough-1-security-research');
});

test('walkthrough 2: QA, from the first request to the retest', async ({ page }) => {
  await card(page, 'Testing a web app like a QA engineer', 'A QA walkthrough on a practice app', 'Nothing here is a real target. ScopeLace never sends a request to one.');
  await signIn(page);
  await loadLab(page);
  await page.request.put(`${A}/focus`, { headers: H, data: { focus: 'qa' } });
  try {
    const eps = (await (await page.request.get(`${A}/endpoints`)).json()) as { id: string }[];
    // Three test cases on three endpoints: one passes, one fails, one is still to run.
    const mk = async (i: number, title: string, steps: string[], expected: string) => {
      const r = await page.request.post(`${A}/test-cases`, { headers: H, data: { title, steps, expected, endpointId: eps[i % eps.length]!.id, tags: 'regression' } });
      expect(r.ok()).toBeTruthy();
      return ((await r.json()) as { id: string }).id;
    };
    const c1 = await mk(0, 'A member can open a card in their own workspace', ['Sign in as member A', 'Open a card of workspace A'], 'The card opens');
    const c2 = await mk(1, 'A member cannot open a card of another workspace', ['Sign in as member A', 'Open a card of workspace B'], 'The server answers 403 or 404');
    await mk(2, 'Deleting a card asks for confirmation', ['Open a card', 'Delete it'], 'A confirmation appears');
    await page.request.put(`${A}/test-cases/${c1}/result`, { headers: H, data: { result: 'passed' } });
    await page.request.put(`${A}/test-cases/${c2}/result`, { headers: H, data: { result: 'failed', actual: 'The card of workspace B opens with status 200' } });
    const d = (await (await page.request.post(`${A}/test-cases/${c2}/defect`, { headers: H, data: { severity: 'high' } })).json()) as { defect?: { id: string }; hypothesisId?: string };
    const defectId = d.defect?.id ?? d.hypothesisId ?? '';

    await go(page, `${P}/overview`, '1. QA mode: a short menu that follows a QA day', 5500);
    await go(page, `${P}/import`, '2. Bring traffic in from your proxy, or import a test run', 5000);
    await go(page, `${P}/traffic`, '3. Requests: everything the tested app sent, secrets masked', 6000);
    await go(page, `${P}/test-next`, '4. Endpoints to test: what has not been looked at yet, and why', 6500);
    await go(page, `${P}/test-cases`, '5. Test cases: one passed, one failed, one still to run', 7000);
    await go(page, `${P}/role-coverage`, '6. Role coverage: which user types were tried on which feature', 7000);
    await go(page, `${P}/findings?view=list${defectId ? `&open=${defectId}` : ''}`, '7. The failed case became a defect, with steps, expected and actual result', 7500);
    if (defectId) {
      await page.request.patch(`${A}/hypotheses/${defectId}/defect`, { headers: H, data: { action: 'fixed', build: 'build 42' } });
      await go(page, `${P}/retest`, '8. The developer marks it fixed. It waits here for a retest', 6500);
      await caption(page, 'Send the request again from your proxy as the same user, import it, then verify the fix');
      await pause(page, 6500);
    }
    await go(page, `${P}/report`, '9. The report is the hand-over to the team', 4500);
    await soft(async () => { await page.mouse.wheel(0, 700); });
    await pause(page, 5000);
    await endCard(page);
  } finally {
    await page.request.put(`${A}/focus`, { headers: H, data: { focus: 'security' } });
  }
  await save(page, 'walkthrough-2-qa');
});

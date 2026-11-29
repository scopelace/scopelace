import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { signIn } from './auth';

/*
 * The seven launch clips (one per day of the launch plan), recorded from the
 * real app on the built-in practice labs, with on-screen captions because most
 * people watch without sound. Nothing here uses real data.
 * Run: pnpm demo:clips   (writes ~/ScopeLace-launch-videos/day*.webm; SCOPELACE_CLIPS_DIR changes the folder)
 */

test.skip(!process.env.SCOPELACE_CLIPS, 'set SCOPELACE_CLIPS=1 (pnpm demo:clips) to record the launch clips');
test.use({ video: { mode: 'on', size: { width: 1440, height: 900 } }, viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference' });
test.setTimeout(240_000);
// A decorative step that cannot find its button must give up quickly, not wait for the whole test.
test.beforeEach(async ({ page }) => {
  page.setDefaultTimeout(8000);
  // The launch look: the default cyan accent on the pure-black "Carbon" surface (stored like a person's own Settings choice).
  await page.addInitScript(() => {
    try {
      localStorage.setItem('scopelace.appearance', JSON.stringify({ accent: 'signal', custom: '#ff7a59', surface: 'carbon', density: 'comfortable', motion: 'full', palette: 'standard', scale: 'normal' }));
    } catch { /* storage unavailable */ }
  });
});

const OUT = process.env.SCOPELACE_CLIPS_DIR ?? join(homedir(), 'ScopeLace-launch-videos');
const H = { 'X-ScopeLace-Client': '1' };
const samples = (f: string) => resolve('examples/tool-results', f);
const pause = (page: Page, ms = 2200) => page.waitForTimeout(ms);

/** A caption bar over the bottom of the page. Navigation clears the page, so it is set again after each goto. */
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
const go = async (page: Page, url: string, text: string, ms = 2200) => {
  await page.goto(url);
  await caption(page, text);
  await pause(page, ms);
};
/** A step that only decorates the clip: if the page differs a little, the clip goes on. */
const soft = async (fn: () => Promise<unknown>) => {
  try {
    await fn();
  } catch {
    /* the clip goes on */
  }
};
const frame = async (page: Page, name: string) => {
  const dir = process.env.SCOPELACE_CLIPS_FRAMES;
  if (dir) await page.screenshot({ path: join(dir, `${name}.png`) });
};
async function save(page: Page, name: string) {
  const video = page.video();
  await page.close();
  if (video) {
    mkdirSync(OUT, { recursive: true });
    copyFileSync(await video.path(), join(OUT, `${name}.webm`));
  }
}
const loadLab = async (page: Page, lab: string) => {
  const r = await page.request.post(`/api/labs/${lab}/load`, { headers: H });
  expect([201, 409]).toContain(r.status());
};
const dropFolder = (program: string) => join(process.env.E2E_DATA_DIR ?? '', 'inbox', program);
async function drop(program: string, files: string[]) {
  const dir = dropFolder(program);
  mkdirSync(dir, { recursive: true });
  const { readFileSync } = await import('node:fs');
  for (const f of files) writeFileSync(join(dir, f.split('/').pop()!), readFileSync(samples(f)));
}
async function waitForLeads(page: Page, program: string, query: string, atLeast: number) {
  await expect.poll(async () => {
    const r = await page.request.get(`/api/programs/${program}/leads${query}`);
    const body = (await r.json()) as { leads?: unknown[] } | unknown[];
    return Array.isArray(body) ? body.length : (body.leads?.length ?? 0);
  }, { timeout: 60_000, intervals: [1000] }).toBeGreaterThanOrEqual(atLeast);
}

test('day 1: drop a scan file, get leads', async ({ page }) => {
  await signIn(page);
  await loadLab(page, 'shoplab');
  await go(page, '/p/shoplab-demo/import', 'ScopeLace: a local workbench for security and QA testing', 3500);
  await caption(page, 'Drop the files your tools write into one folder');
  await pause(page, 2500);
  await drop('shoplab-demo', ['shoplab-trivy.json', 'shoplab-checkov.json', 'shoplab-tfsec.json']);
  await caption(page, 'Results from Trivy, Checkov and tfsec dropped in');
  await waitForLeads(page, 'shoplab-demo', '', 1);
  await go(page, '/p/shoplab-demo/leads', 'Each result becomes a lead: severity, file and the tool that found it', 4500);
  await frame(page, 'day1-leads');
  await caption(page, 'Free · local · open source · scopelace.com');
  await pause(page, 3000);
  await save(page, 'day1-drop-a-scan');
});

test('day 2: your data stays on your computer', async ({ page }) => {
  await signIn(page);
  await loadLab(page, 'shoplab');
  await go(page, '/p/shoplab-demo/help', 'It listens on this computer only: 127.0.0.1', 4000);
  await go(page, '/p/shoplab-demo/traffic', 'Tokens and keys are masked before anything is stored', 2500);
  await soft(async () => {
    await page.getByRole('row').filter({ hasText: '/api/login' }).first().click();
    await pause(page, 1500);
  });
  await caption(page, 'Open a request: secrets appear as masked chips, never in clear');
  await pause(page, 5000);
  await frame(page, 'day2-masked');
  await go(page, '/p/shoplab-demo/settings', 'No cloud model unless you turn one on, for one program, with a preview', 4500);
  await save(page, 'day2-local-and-private');
});

test('day 3: it reads the files your tools already write', async ({ page }) => {
  await signIn(page);
  await loadLab(page, 'shoplab');
  await go(page, '/p/shoplab-demo/readers', 'Tool readers: security, QA and cloud tools', 3500);
  await soft(async () => {
    await page.mouse.wheel(0, 650);
  });
  await caption(page, 'Each tool lists the command to run and the file to drop in');
  await pause(page, 4000);
  await soft(async () => {
    await page.mouse.wheel(0, 650);
  });
  await pause(page, 3500);
  await frame(page, 'day3-readers');
  await drop('shoplab-demo', ['shoplab-checkov.json', 'shoplab-trivy.json', 'shoplab-sqlmap.csv']);
  await caption(page, 'Drop three more: infrastructure, containers, a SQL test');
  await waitForLeads(page, 'shoplab-demo', '', 4);
  await go(page, '/p/shoplab-demo/leads', 'One list, whatever the tool', 4500);
  await save(page, 'day3-tool-readers');
});

test('day 4: tokens and IDs in one picture', async ({ page }) => {
  await signIn(page);
  await loadLab(page, 'teamboard');
  await go(page, '/p/teamboard-demo/relations', 'Who hands out each token, and where is it used?', 3500);
  await soft(async () => {
    await page.getByRole('group', { name: 'Size' }).getByRole('button', { name: /Large/ }).click();
  });
  await caption(page, 'Make it larger when the picture is wide');
  await pause(page, 3000);
  await soft(async () => {
    await page.getByRole('button', { name: 'Full screen' }).click();
  });
  await caption(page, 'Or open it full screen');
  await pause(page, 4000);
  await frame(page, 'day4-full-screen');
  await soft(async () => {
    await page.keyboard.press('Escape');
  });
  await soft(async () => {
    await page.locator('#around-endpoint').scrollIntoViewIfNeeded();
  });
  await caption(page, 'One endpoint at a time: what it is linked to, and why');
  await pause(page, 5000);
  await frame(page, 'day4-around');
  await save(page, 'day4-tokens-and-ids');
});

test('day 5: QA and teams', async ({ page }) => {
  await signIn(page);
  await loadLab(page, 'teamboard');
  const P = '/p/teamboard-demo';
  await page.request.put('/api/programs/teamboard-demo/focus', { headers: H, data: { focus: 'qa' } });
  try {
    await go(page, `${P}/overview`, 'QA mode: a short menu with only what QA needs', 4000);
    const eps = (await (await page.request.get('/api/programs/teamboard-demo/endpoints')).json()) as { id: string }[];
    const made = (await (await page.request.post('/api/programs/teamboard-demo/hypotheses', { headers: H, data: { endpointId: eps[0]!.id, title: 'Members of other workspaces can read this card', rationale: 'The card opens for a member of a different workspace.', verify: ['Open the card as member B'] } })).json()) as { id: string };
    await go(page, `${P}/findings?open=${made.id}`, 'A defect with evidence, ready to review', 3500);
    await soft(async () => {
      await page.getByRole('button', { name: 'Review this finding' }).click();
    });
    await caption(page, 'A review points out what is thin before it goes to the team');
    await pause(page, 4500);
    await frame(page, 'day5-review');
    await soft(async () => {
      await page.getByRole('button', { name: 'Use expected and actual' }).click();
    });
    await caption(page, 'Assign it, and see who tested');
    await pause(page, 3500);
    await go(page, `${P}/report`, 'Export the report for the team', 4000);
    await page.request.delete(`/api/programs/teamboard-demo/hypotheses/${made.id}`, { headers: H });
  } finally {
    await page.request.put('/api/programs/teamboard-demo/focus', { headers: H, data: { focus: 'security' } });
  }
  await save(page, 'day5-qa-and-teams');
});

test('day 6: cloud and Kubernetes', async ({ page }) => {
  await signIn(page);
  await loadLab(page, 'shoplab');
  await go(page, '/p/shoplab-demo/rules', 'Watch rules: packs for cloud, containers and Kubernetes', 4000);
  await soft(async () => {
    await page.mouse.wheel(0, 500);
  });
  await pause(page, 3000);
  await frame(page, 'day6-packs');
  await go(page, '/p/shoplab-demo/import', 'Drop in cloud audit results', 2500);
  await drop('shoplab-demo', ['shoplab-prowler.ocsf.json', 'shoplab-scoutsuite.js', 'shoplab-kics.json']);
  await waitForLeads(page, 'shoplab-demo', '?kind=cloud', 2);
  await go(page, '/p/shoplab-demo/leads?kind=cloud', 'One lead per failed check, and how many resources failed it', 5000);
  await frame(page, 'day6-cloud-leads');
  await save(page, 'day6-cloud-and-kubernetes');
});

test('day 7: install on any system, and the Setup check', async ({ page }) => {
  // The three install lines, typed on a plain page: a terminal cannot be recorded in the browser.
  await page.setContent(`<body style="margin:0;background:#000000;color:#e8eefc;font:22px ui-monospace,Menlo,monospace;padding:60px">
    <h1 style="font:700 40px system-ui;margin:0 0 30px">SCOPE<span style="color:#00d9ee">LACE</span> installs on macOS, Linux and Windows</h1>
    <div id="o" style="line-height:1.9"></div></body>`);
  const lines = [
    ['macOS / Linux', 'curl -fsSL https://github.com/scopelace/scopelace/releases/latest/download/install.sh | sh'],
    ['Windows (PowerShell)', 'irm https://github.com/scopelace/scopelace/releases/latest/download/install.ps1 | iex'],
  ];
  for (const [label, cmd] of lines) {
    await page.evaluate((l) => {
      const d = document.createElement('div');
      d.innerHTML = `<div style="color:#7683a6;font-size:18px">${l}</div><div class="c" style="color:#00d9ee"></div>`;
      document.getElementById('o')!.appendChild(d);
    }, label);
    for (const ch of cmd) {
      await page.evaluate((c) => { const els = document.querySelectorAll('.c'); els[els.length - 1]!.textContent += c; }, ch);
      await page.waitForTimeout(18);
    }
    await pause(page, 900);
  }
  await caption(page, 'It checks the download before it installs');
  await pause(page, 3500);
  await signIn(page);
  await loadLab(page, 'shoplab');
  await go(page, '/p/shoplab-demo/help', 'Help → Setup check: tick what you tried, copy the report', 3500);
  await soft(async () => {
    await page.getByText('Setup check', { exact: true }).first().click();
  });
  await pause(page, 3500);
  await frame(page, 'day7-setup-check');
  await caption(page, 'The report holds no hosts, tokens or program names');
  await pause(page, 3500);
  await save(page, 'day7-install-and-setup');
});

test('extra: every endpoint as a flow', async ({ page }) => {
  await signIn(page);
  await loadLab(page, 'teamboard');
  await go(page, '/p/teamboard-demo/flow', 'Every endpoint of the app, as a flow', 4500);
  await frame(page, 'flow-wide');
  await soft(async () => {
    await page.getByRole('group', { name: 'Size' }).getByRole('button', { name: /Large/ }).click();
  });
  await caption(page, 'The ones not tested yet are drawn bright, with the reason');
  await pause(page, 5000);
  await save(page, 'flow-endpoints');
});

test('main video: the 80-second tour on the TeamBoard practice app', async ({ page }) => {
  test.setTimeout(300_000);
  // 1. The install line, typed on a plain page.
  await page.setContent(`<body style="margin:0;background:#000000;color:#e8eefc;font:24px ui-monospace,Menlo,monospace;padding:80px">
    <h1 style="font:700 52px system-ui;margin:0 0 12px">SCOPE<span style="color:#00d9ee">LACE</span></h1>
    <p style="font:26px system-ui;color:#a4b1d1;margin:0 0 50px">Open-source workbench for security and QA testing of APIs and web applications</p>
    <div style="color:#7683a6;font-size:18px">macOS / Linux</div><div id="c" style="color:#00d9ee"></div></body>`);
  const cmd = 'curl -fsSL https://github.com/scopelace/scopelace/releases/latest/download/install.sh | sh';
  for (const ch of cmd) {
    await page.evaluate((c) => { document.getElementById('c')!.textContent += c; }, ch);
    await page.waitForTimeout(22);
  }
  await caption(page, 'One line to install. Free. Runs on your own computer.');
  await pause(page, 4500);

  // 2. A practice app with three test users and planted bugs.
  await signIn(page);
  await loadLab(page, 'teamboard');
  const P = '/p/teamboard-demo';
  const A = '/api/programs/teamboard-demo';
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
  await go(page, `${P}/overview`, 'Load a practice app: three test users and planted bugs', 5500);

  // 3. Drop result files into the folder.
  await go(page, `${P}/import`, 'Drop the files your tools write into one folder', 3500);
  await drop('teamboard-demo', ['shoplab-trivy.json', 'shoplab-checkov.json', 'shoplab-tfsec.json']);
  await waitForLeads(page, 'teamboard-demo', '', 1);
  await go(page, `${P}/leads`, 'Each result becomes a lead, with its severity and source', 6000);

  // 4. Tokens and IDs.
  await go(page, `${P}/relations`, 'See who hands out each token, and where it is used', 4500);
  await soft(async () => { await page.getByRole('button', { name: 'Full screen' }).click(); });
  await caption(page, 'Full screen when the picture is wide');
  await pause(page, 5500);
  await soft(async () => { await page.keyboard.press('Escape'); });

  // 4b. Endpoints as a flow.
  await go(page, `${P}/flow`, 'Every endpoint as a flow: what to look at first', 6500);
  await frame(page, 'flow');

  // 5. Who can call what.
  await go(page, `${P}/access`, 'Access Matrix: which test user can call what', 7000);
  await frame(page, 'access-matrix');

  // 6. A finding with proof.
  if (findingId) {
    await go(page, `${P}/findings?view=list&open=${findingId}`, 'Write a finding with its proof', 3000);
    await soft(async () => { await page.getByRole('region', { name: 'Proof view' }).scrollIntoViewIfNeeded(); });
    await caption(page, 'Proof: the same request as two users, side by side, secrets masked');
    await pause(page, 7500);
    await frame(page, 'proof');
  }

  // 7. The report.
  await go(page, `${P}/report`, 'Turn what you verified into a report', 3500);
  await soft(async () => { await page.mouse.wheel(0, 700); });
  await pause(page, 4000);

  // 8. End card.
  await page.setContent(`<body style="margin:0;background:#000000;color:#e8eefc;font:system-ui;display:grid;place-items:center;height:100vh;text-align:center">
    <div><h1 style="font:700 80px system-ui;margin:0">SCOPE<span style="color:#00d9ee">LACE</span></h1>
    <p style="font:30px system-ui;color:#a4b1d1;margin:22px 0 40px">Free · local · open source</p>
    <p style="font:600 34px ui-monospace,Menlo,monospace;color:#00d9ee;margin:0">github.com/scopelace/scopelace</p>
    <p style="font:22px system-ui;color:#7683a6;margin-top:30px">Independent project, not affiliated with the tools it reads.</p></div></body>`);
  await pause(page, 6000);
  await save(page, 'main-60-90s-tour');
});

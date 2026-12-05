import type { Page } from '@playwright/test';

export const E2E_USER = { username: 'e2e-owner', password: 'e2e-FAKE-EXAMPLE-passphrase' };

/**
 * Signs this browser context in through the API (creating the account on a
 * fresh install) and, unless told not to, confirms the password once so
 * sensitive actions do not open the step-up dialog.
 */
/** One signed-in, password-confirmed session reused by every test, so the suite stays under the sign-in rate limit. */
let shared: Awaited<ReturnType<ReturnType<Page['context']>['cookies']>> | null = null;

/** Sidebar entries named by their job: the page each opens, with older names too. */
const ENTRY: Record<string, string> = {
  'Traffic Explorer': 'Capture', Traffic: 'Capture',
  Map: 'Attack surface', 'Endpoints by resource': 'Attack surface',
  'To review': 'Test queue', 'Next to test': 'Test queue', Test: 'Test queue',
  'Access Matrix': 'Access & roles', 'Back from Proxy': 'Results',
  Automation: 'Rules & tools', 'Watch Rules': 'Rules & tools', 'Watch rules': 'Rules & tools',
  'Settings & Logs': 'Settings',
};

/** Pages that are tabs of another: [sidebar entry, tab]. Older names are kept as aliases. */
const TABS: Record<string, [string, string]> = {
  Endpoints: ['Capture', 'Endpoints'],
  Import: ['Capture', 'Import'],
  'Scope & Targets': ['Capture', 'Scope & Targets'],
  Discovery: ['Capture', 'Discovery'],
  'API Map': ['Attack surface', 'Cards'],
  Cards: ['Attack surface', 'Cards'],
  'Attack Surface': ['Attack surface', 'Folder list'],
  'Map tree': ['Attack surface', 'Folder list'],
  Tree: ['Attack surface', 'Folder list'],
  List: ['Attack surface', 'Folder list'],
  'Folder list': ['Attack surface', 'Folder list'],
  Relationships: ['Attack surface', 'Tokens & IDs'],
  'Tokens & IDs': ['Attack surface', 'Tokens & IDs'],
  'Hosts & Domains': ['Attack surface', 'Hosts & subdomains'],
  'Hosts & subdomains': ['Attack surface', 'Hosts & subdomains'],
  'JavaScript Files': ['Attack surface', 'Routes in JavaScript'],
  'Routes in JavaScript': ['Attack surface', 'Routes in JavaScript'],
  Contract: ['Attack surface', 'Spec vs traffic'],
  'Spec vs traffic': ['Attack surface', 'Spec vs traffic'],
  Changes: ['Attack surface', 'New since last import'],
  'New since last import': ['Attack surface', 'New since last import'],
  'Test Next': ['Test queue', 'Endpoint queue'],
  'Endpoint queue': ['Test queue', 'Endpoint queue'],
  Checks: ['Test queue', 'Checks'],
  'Roles side by side': ['Access & roles', 'Roles side by side'],
  'Coverage by role': ['Access & roles', 'Coverage by role'],
  'Compare Requests': ['Access & roles', 'Compare Requests'],
  'Run results': ['Results', 'Run results'],
  Decoder: ['Rules & tools', 'Decoder'],
  'Callbacks (OAST)': ['Rules & tools', 'Callbacks (OAST)'],
  Operations: ['Rules & tools', 'Operations'],
  Modules: ['Rules & tools', 'Operations'],
  'AI Operations': ['Rules & tools', 'AI models'],
  'AI models': ['Rules & tools', 'AI models'],
  Leads: ['Findings', 'Leads'],
  'Retest queue': ['Findings', 'Retest queue'],
  'Goal map': ['Findings', 'Goal map'],
  'Test cases': ['Test cards', 'Test cases'],
  'Test runs': ['Test cards', 'Test runs'],
  Journal: ['Report', 'Notes'],
  Notes: ['Report', 'Notes'],
  Coverage: ['Report', 'Coverage'],
  Tracking: ['Report', 'Tracking'],
  'Tool Readers': ['Capture', 'Tool readers'],
  'Tool readers': ['Capture', 'Tool readers'],
  'Audit Log': ['Settings', 'Audit Log'],
  Notifications: ['Settings', 'Notifications'],
};

/** Inside a stage the other stages are folded; open them all (not "More tools"). */
export async function openStages(page: Page): Promise<void> {
  const side = page.getByRole('navigation', { name: 'Workspaces' });
  await side.waitFor();
  for (const name of ['1 Capture', '2 Understand', '3 Test', '4 Report']) {
    const group = side.getByRole('button', { name, exact: true });
    if ((await group.count()) && (await group.getAttribute('aria-expanded')) === 'false') await group.click();
  }
}

/** Opens a page from the sidebar: its own entry when it has one (QA mode lists some), else its job and then the tab. */
export async function navTo(page: Page, name: string): Promise<void> {
  const side = page.getByRole('navigation', { name: 'Workspaces' });
  await openStages(page);
  const own = side.getByRole('link', { name, exact: true });
  if (await own.count()) return own.click();
  const entry = ENTRY[name];
  if (entry) return side.getByRole('link', { name: entry, exact: true }).click();
  const tab = TABS[name];
  if (!tab) return own.click();
  await side.getByRole('link', { name: tab[0], exact: true }).click();
  await page.getByRole('navigation', { name: /views$|^Map layout$/ }).getByRole('link', { name: tab[1], exact: true }).click();
}

export async function signIn(page: Page, { stepUp = true } = {}): Promise<void> {
  if (stepUp && shared) {
    await page.context().addCookies(shared);
    if ((await page.request.get('/api/auth/status')).ok() && ((await (await page.request.get('/api/auth/status')).json()) as { authenticated: boolean }).authenticated) return;
    shared = null;
  }
  const headers = { 'X-ScopeLace-Client': '1' };
  const setup = await page.request.post('/api/auth/setup', { data: E2E_USER, headers });
  if (setup.status() !== 201) {
    const login = await page.request.post('/api/auth/login', { data: E2E_USER, headers });
    if (!login.ok()) throw new Error(`sign-in failed: ${login.status()} ${await login.text()}`);
  }
  if (stepUp) {
    const r = await page.request.post('/api/auth/step-up', { data: { password: E2E_USER.password, purpose: 'e2e' }, headers });
    if (!r.ok()) throw new Error(`step-up failed: ${r.status()}`);
    shared = await page.context().cookies();
  }
}

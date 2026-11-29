/**
 * The research checklist: phases of a web assessment (loosely following the
 * OWASP Web Security Testing Guide), each item with what to do, the tools
 * that help, and a signal computed from what ScopeLace already holds. The
 * signal is a hint; only the researcher marks an item done.
 */

export interface Facts {
  adapters: Set<string>;
  caido: boolean;
  endpoints: number;
  declared: number;
  declaredNotSeen: number;
  hosts: number;
  modules: Set<string>;
  leads: Record<string, { open: number; total: number }>;
  leadTools: Set<string>;
  hypotheses: { unverified: number; total: number; confirmed: number };
  aiJobs: number;
  hasExpiry: boolean;
  rules: number;
  /** For the QA checklist. */
  qa: {
    tested: number;
    identities: number;
    serverErrors: number;
    clientErrors: number;
    slow: number;
    /** Rules of the QA checks pack switched on. */
    rulesOn: number;
    retested: number;
    /** The QA day, for the guided first steps: test cases, results, defects, retests, saved runs, report exports. */
    day?: { cases: number; casesRun: number; defects: number; retested: number; runs: number; exports: number };
  };
  /** Watch rules switched on (any pack). */
  rulesEnabled: number;
  goals: number;
}

export interface Signal {
  /** True when the data suggests the step has been covered. */
  met: boolean;
  text: string;
}

export interface ChecklistItem {
  id: string;
  phase: string;
  title: string;
  why: string;
  how: string;
  tools: string[];
  /** WSTG category for reference. */
  ref?: string;
  /** OWASP ASVS 5.0 chapters the item gives evidence for (filled in from ASVS_OF). */
  asvs?: string[];
  signal: (f: Facts) => Signal;
}

const any = (f: Facts, ...ids: string[]) => ids.filter((id) => f.adapters.has(id) || f.leadTools.has(id));
const fromTools = (f: Facts, ids: string[], none: string): Signal => {
  const seen = any(f, ...ids);
  return seen.length ? { met: true, text: `Imported: ${seen.join(', ')}` } : { met: false, text: none };
};
const leads = (f: Facts, kind: string) => f.leads[kind] ?? { open: 0, total: 0 };
const modRan = (f: Facts, id: string, label: string): Signal =>
  f.modules.has(id) ? { met: true, text: `${label} module has run` } : { met: false, text: `Run the ${label} module in Operations` };

/** OWASP ASVS 5.0 chapter names, by number. */
export const ASVS_CHAPTERS: Record<string, string> = {
  V1: 'Encoding and Sanitization', V2: 'Validation and Business Logic', V3: 'Web Frontend Security', V4: 'API and Web Service',
  V5: 'File Handling', V6: 'Authentication', V7: 'Session Management', V8: 'Authorization', V9: 'Self-contained Tokens',
  V10: 'OAuth and OIDC', V11: 'Cryptography', V12: 'Secure Communication', V13: 'Configuration', V14: 'Data Protection',
  V15: 'Secure Coding and Architecture', V16: 'Security Logging and Error Handling', V17: 'WebRTC',
};

/**
 * The ASVS 5.0 chapters each checklist item gives evidence for. A checklist
 * item covers a testing step, not every requirement of the chapter: the
 * report says "evidence for", never "compliant with".
 */
export const ASVS_OF: Record<string, string[]> = {
  services: ['V13'], fingerprint: ['V13'], archives: ['V13'], content: ['V13'],
  'api-docs': ['V4'], unseen: ['V4'], parameters: ['V2'],
  tls: ['V12'], headers: ['V3'], cors: ['V3'], known: ['V13', 'V15'],
  authn: ['V6'], sessions: ['V7', 'V9'], authz: ['V8'],
  injection: ['V1'], xss: ['V1', 'V3'], ssrf: ['V1'], logic: ['V2'], graphql: ['V4'], 'client-secrets': ['V13', 'V14'],
  'qa-validation': ['V2'], 'qa-errors': ['V16'], 'qa-roles': ['V8'], 'qa-contract': ['V4'],
};

export const PHASES = ['Prepare', 'Recon', 'Map', 'Configuration', 'Identity and sessions', 'Authorization', 'Input handling', 'Business logic', 'Client side and secrets', 'Review and report'] as const;

export const CHECKLIST: readonly ChecklistItem[] = [
  {
    id: 'scope', phase: 'Prepare', title: 'Scope, authorization and end date set',
    why: 'Everything else depends on testing only what you are allowed to test.',
    how: 'Write the scope file from the program rules: include and exclude hosts, paths, ports; the authorization source and an end date.',
    tools: ['ScopeLace scope'], ref: 'Program rules',
    signal: (f) => (f.rules > 0 && f.hasExpiry ? { met: true, text: `${f.rules} rules, end date set` } : { met: false, text: f.rules ? 'No end date set' : 'No rules yet' }),
  },
  {
    id: 'lab', phase: 'Prepare', title: 'Isolated VM and proxy ready',
    why: 'Tools run apart from your data; every request is recorded.',
    how: 'Restore the clean VM snapshot, share only the drop folder, point tools at Caido. See docs/hybrid-setup.md.',
    tools: ['UTM / Hyper-V / KVM', 'Caido'],
    signal: (f) => (f.caido ? { met: true, text: 'Caido connected' } : { met: false, text: 'Caido not connected yet' }),
  },
  {
    id: 'subdomains', phase: 'Recon', title: 'Subdomains and DNS',
    why: 'Forgotten hosts (staging, old APIs) are often the weakest.',
    how: 'Passive subdomain sources, then resolve them. Only hosts in scope are kept; ask the program before testing new ones.',
    tools: ['subfinder', 'dnsx'], ref: 'WSTG-INFO-04',
    signal: (f) => fromTools(f, ['subfinder', 'dnsx'], 'Import subfinder or dnsx results'),
  },
  {
    id: 'services', phase: 'Recon', title: 'Open web services and ports',
    why: 'Admin panels and APIs on non-standard ports are easy to miss.',
    how: 'Port scan in-scope hosts at a gentle rate and save XML.',
    tools: ['nmap'], ref: 'WSTG-CONF-01',
    signal: (f) => fromTools(f, ['nmap'], 'Import nmap XML'),
  },
  {
    id: 'fingerprint', phase: 'Recon', title: 'Technology fingerprint',
    why: 'Frameworks and versions point to known weaknesses and default paths.',
    how: 'Probe live hosts for titles, servers and technologies.',
    tools: ['httpx'], ref: 'WSTG-INFO-02',
    signal: (f) => fromTools(f, ['httpx'], 'Import httpx results'),
  },
  {
    id: 'archives', phase: 'Recon', title: 'Historical URLs',
    why: 'Old endpoints often still answer and are no longer maintained.',
    how: 'Collect archived URLs; they appear as declared surface until you see them in traffic.',
    tools: ['gau', 'waybackurls'], ref: 'WSTG-INFO-05',
    signal: (f) => fromTools(f, ['url-list'], 'Import a gau or waybackurls list'),
  },
  {
    id: 'traffic', phase: 'Map', title: 'Walk the app through the proxy',
    why: 'Real traffic from every role is the base for every later check.',
    how: 'Use every feature as each test user, through Caido, and sync or import the traffic.',
    tools: ['Caido', 'Burp', 'browser HAR', 'ZAP'], ref: 'WSTG-INFO-06',
    signal: (f) => (f.endpoints > 0 ? { met: true, text: `${f.endpoints} endpoints on ${f.hosts} hosts` } : { met: false, text: 'No traffic yet' }),
  },
  {
    id: 'crawl', phase: 'Map', title: 'Crawl, including JavaScript',
    why: 'Crawlers find pages and API calls hidden behind client code.',
    how: 'Crawl with JavaScript parsing; also run the Endpoints in JavaScript module.',
    tools: ['katana'], ref: 'WSTG-INFO-07',
    signal: (f) => {
      const s = fromTools(f, ['katana'], 'Import katana results');
      return f.modules.has('js-endpoint-mining') ? { met: true, text: `${s.met ? `${s.text}; ` : ''}JavaScript endpoint module has run` } : s;
    },
  },
  {
    id: 'content', phase: 'Map', title: 'Content and API route discovery',
    why: 'Backups, admin paths and undocumented API routes.',
    how: 'Wordlist discovery on in-scope hosts at a rate the program allows.',
    tools: ['ffuf', 'feroxbuster', 'Kiterunner'], ref: 'WSTG-CONF-04',
    signal: (f) => fromTools(f, ['ffuf', 'feroxbuster', 'kiterunner'], 'Import ffuf, feroxbuster or Kiterunner results'),
  },
  {
    id: 'api-docs', phase: 'Map', title: 'API documents and schemas',
    why: 'Declared operations show what exists even if the UI never calls it.',
    how: 'Import OpenAPI, Postman, or a GraphQL introspection result if the program allows it.',
    tools: ['OpenAPI', 'Postman', 'GraphQL introspection'], ref: 'WSTG-APIT',
    signal: (f) => fromTools(f, ['openapi', 'postman', 'insomnia', 'bruno', 'curl', 'graphql'], 'Import an API document or schema if one exists'),
  },
  {
    id: 'unseen', phase: 'Map', title: 'Declared but never seen',
    why: 'Endpoints that exist on paper but were never exercised are untested.',
    how: 'Open Attack Surface: exercise each declared-only endpoint, or note why not.',
    tools: ['Attack Surface'],
    signal: (f) => (f.declared === 0 ? { met: false, text: 'No declared surface imported' } : f.declaredNotSeen === 0 ? { met: true, text: 'Every declared endpoint seen in traffic' } : { met: false, text: `${f.declaredNotSeen} of ${f.declared} declared endpoints never seen` }),
  },
  {
    id: 'parameters', phase: 'Map', title: 'Hidden parameters',
    why: 'Debug, admin and redirect parameters the UI never sends.',
    how: 'Run parameter discovery on interesting endpoints; review the leads.',
    tools: ['Arjun', 'x8'], ref: 'WSTG-INPV',
    signal: (f) => fromTools(f, ['arjun', 'x8'], 'Import Arjun or x8 results'),
  },
  {
    id: 'tls', phase: 'Configuration', title: 'TLS configuration',
    why: 'Old protocols, weak ciphers and missing HSTS.',
    how: 'Run testssl.sh against each in-scope HTTPS host.',
    tools: ['testssl.sh'], ref: 'WSTG-CRYP-01',
    signal: (f) => fromTools(f, ['testssl'], 'Import testssl.sh results'),
  },
  {
    id: 'headers', phase: 'Configuration', title: 'Security headers and cookies',
    why: 'Missing headers and loose cookie flags make other bugs exploitable.',
    how: 'Run the Security headers and Cookie flags modules.',
    tools: ['Operations'], ref: 'WSTG-CONF-07, WSTG-SESS-02',
    signal: (f) => (f.modules.has('header-audit') && f.modules.has('cookie-audit') ? { met: true, text: 'Both modules have run' } : { met: false, text: 'Run Security headers and Cookie flags in Operations' }),
  },
  {
    id: 'cors', phase: 'Configuration', title: 'CORS policy',
    why: 'Reflected origins with credentials let other sites read user data.',
    how: 'Run the CORS module; confirm by hand with an Origin header.',
    tools: ['Operations'], ref: 'WSTG-CLNT-07',
    signal: (f) => modRan(f, 'cors-audit', 'CORS'),
  },
  {
    id: 'known', phase: 'Configuration', title: 'Known issues and misconfigurations',
    why: 'Template scanners catch exposed panels, default files and known CVEs quickly.',
    how: 'Run nuclei (or Nikto, or a ZAP baseline) on in-scope hosts; verify every match by hand.',
    tools: ['nuclei', 'Nikto', 'ZAP'], ref: 'WSTG-CONF',
    signal: (f) => fromTools(f, ['nuclei', 'nikto', 'zap'], 'Import nuclei, Nikto or ZAP results'),
  },
  {
    id: 'authn', phase: 'Identity and sessions', title: 'Authentication',
    why: 'Login, password reset, MFA and account recovery are high-value targets.',
    how: 'Test lockout, reset tokens, username enumeration, MFA bypass, by hand.',
    tools: ['Caido', 'Burp'], ref: 'WSTG-ATHN',
    signal: () => ({ met: false, text: 'Manual: mark done when tested' }),
  },
  {
    id: 'sessions', phase: 'Identity and sessions', title: 'Session handling',
    why: 'Tokens that do not expire, rotate or bind to the user.',
    how: 'Check logout, expiry, fixation, JWT handling (algorithm, signature, claims).',
    tools: ['Caido', 'jwt_tool'], ref: 'WSTG-SESS',
    signal: () => ({ met: false, text: 'Manual: mark done when tested' }),
  },
  {
    id: 'authz', phase: 'Authorization', title: 'Access control (IDOR, roles)',
    why: 'The most common serious finding in modern APIs.',
    how: 'Capture traffic as two users and a low-privilege role; run the Authorization matrix; swap IDs by hand.',
    tools: ['Operations', 'Caido'], ref: 'WSTG-ATHZ',
    signal: (f) => modRan(f, 'auth-matrix', 'Authorization matrix'),
  },
  {
    id: 'injection', phase: 'Input handling', title: 'Injection (SQL, NoSQL, command, template)',
    why: 'Input that reaches an interpreter.',
    how: 'Test each parameter by hand; for your own apps, run a SAST scanner (SARIF) to find the sinks.',
    tools: ['Caido', 'Semgrep / CodeQL (SARIF)'], ref: 'WSTG-INPV-05',
    signal: (f) => (f.leadTools.has('sarif') ? { met: true, text: `${leads(f, 'code').total} code leads imported` } : { met: false, text: 'Manual, or import SARIF for your own code' }),
  },
  {
    id: 'xss', phase: 'Input handling', title: 'Cross-site scripting',
    why: 'Reflected, stored and DOM XSS.',
    how: 'Check reflections by hand; dalfox can confirm candidates on in-scope parameters.',
    tools: ['dalfox', 'Caido'], ref: 'WSTG-INPV-01',
    signal: (f) => fromTools(f, ['dalfox'], 'Manual, or import dalfox results'),
  },
  {
    id: 'ssrf', phase: 'Input handling', title: 'SSRF, open redirects, file handling',
    why: 'URL and file parameters reach internal systems or other users.',
    how: 'Look for url, callback, redirect, file and path parameters (see parameter leads); test uploads by hand.',
    tools: ['Caido'], ref: 'WSTG-INPV-19, WSTG-BUSL-08',
    signal: (f) => (leads(f, 'parameter').total ? { met: false, text: `${leads(f, 'parameter').total} parameter leads to look at` } : { met: false, text: 'Manual: mark done when tested' }),
  },
  {
    id: 'logic', phase: 'Business logic', title: 'Business logic and workflows',
    why: 'Prices, quantities, limits, step order, race conditions: scanners never find these.',
    how: 'For each money or permission flow, try skipping steps, negative values and parallel requests (within the rules).',
    tools: ['Caido', 'Relationships'], ref: 'WSTG-BUSL',
    signal: () => ({ met: false, text: 'Manual: mark done when tested' }),
  },
  {
    id: 'graphql', phase: 'Business logic', title: 'GraphQL operations',
    why: 'Mutations often skip the checks the UI does.',
    how: 'Review operation leads; test sensitive mutations as a low-privilege user.',
    tools: ['GraphQL introspection', 'InQL'],
    signal: (f) => (leads(f, 'route').total ? { met: leads(f, 'route').open === 0, text: `${leads(f, 'route').open} of ${leads(f, 'route').total} operations still open` } : { met: false, text: 'Only if the app uses GraphQL' }),
  },
  {
    id: 'client-secrets', phase: 'Client side and secrets', title: 'Secrets in client code and repositories',
    why: 'Keys shipped to browsers or committed to repositories.',
    how: 'Run the Secrets in client code module; scan your own repos with trufflehog or gitleaks.',
    tools: ['Operations', 'trufflehog', 'gitleaks'], ref: 'WSTG-INFO-05',
    signal: (f) => {
      const t = any(f, 'trufflehog', 'gitleaks');
      if (f.modules.has('secrets-in-client-code') || t.length) return { met: true, text: [f.modules.has('secrets-in-client-code') && 'module has run', t.length && `imported ${t.join(', ')}`].filter(Boolean).join('; ') };
      return { met: false, text: 'Run the module or import trufflehog/gitleaks' };
    },
  },
  {
    id: 'triage', phase: 'Review and report', title: 'Every hypothesis decided',
    why: 'AI and tool output is a guess until a person confirms or refutes it.',
    how: 'Open Findings and confirm or refute each one with evidence.',
    tools: ['Findings'],
    signal: (f) => (f.hypotheses.total === 0 ? { met: false, text: 'No hypotheses yet' } : f.hypotheses.unverified === 0 ? { met: true, text: `All ${f.hypotheses.total} decided, ${f.hypotheses.confirmed} confirmed` } : { met: false, text: `${f.hypotheses.unverified} still unverified` }),
  },
  {
    id: 'leads-reviewed', phase: 'Review and report', title: 'Every lead reviewed',
    why: 'A lead left open is a place nobody looked.',
    how: 'Open Leads and mark each done or dismissed with a note.',
    tools: ['Leads'],
    signal: (f) => {
      const open = Object.values(f.leads).reduce((n, l) => n + l.open, 0);
      const total = Object.values(f.leads).reduce((n, l) => n + l.total, 0);
      return total === 0 ? { met: false, text: 'No leads yet' } : open === 0 ? { met: true, text: `All ${total} reviewed` } : { met: false, text: `${open} of ${total} still open` };
    },
  },
  {
    id: 'report', phase: 'Review and report', title: 'Report written and data cleaned up',
    why: 'Findings only help once reported; captured data should not outlive the engagement.',
    how: 'Export confirmed findings, send the report, then delete or archive the program and revert the VM.',
    tools: ['Findings export'],
    signal: (f) => (f.hypotheses.confirmed ? { met: false, text: `${f.hypotheses.confirmed} confirmed findings to report` } : { met: false, text: 'Manual' }),
  },
];

/* ---------- QA ---------- */

/**
 * The QA checklist: what a QA team covers in a web app or API, phase by
 * phase. Same rules as above: the signal is a hint from the data, and only a
 * person marks an item done.
 */
export const QA_PHASES = ['Prepare', 'Map', 'Functional', 'Contract and regression', 'Performance', 'Review and report'] as const;
const qaPack = (f: Facts, what: string): Signal =>
  f.qa.rulesOn > 0 ? { met: true, text: `QA checks pack on (${f.qa.rulesOn} rules): ${what}` } : { met: false, text: 'Switch on the QA checks pack in Automation → Rules' };

export const QA_CHECKLIST: readonly ChecklistItem[] = [
  {
    id: 'qa-scope', phase: 'Prepare', title: 'Test environment and scope set',
    why: 'Results only mean something for the build and environment you name.',
    how: 'Name the environment (staging, a release candidate) in the program, list its hosts, and set an end date for the test cycle.',
    tools: ['ScopeLace scope'],
    signal: (f) => (f.rules > 0 ? { met: true, text: `${f.rules} scope rules${f.hasExpiry ? ', end date set' : ''}` } : { met: false, text: 'No hosts listed yet' }),
  },
  {
    id: 'qa-accounts', phase: 'Prepare', title: 'A test account for each role',
    why: 'Most defects only show for one kind of user: an admin, a new user, a user from another team.',
    how: 'Create one account per role in the test environment, browse with each, and name them in the Access Matrix.',
    tools: ['Test accounts', 'Access Matrix'],
    signal: (f) => (f.qa.identities >= 2 ? { met: true, text: `${f.qa.identities} test users named` } : { met: false, text: f.qa.identities ? 'Only one test user so far' : 'No test users named yet' }),
  },
  {
    id: 'qa-walk', phase: 'Map', title: 'Every feature walked through the proxy',
    why: 'A feature nobody used during testing is a feature nobody tested.',
    how: 'Go through each screen and flow of the release notes with the proxy recording, then check the API map for gaps.',
    tools: ['Caido', 'Burp', 'ZAP', 'API Map'],
    signal: (f) => (f.endpoints ? { met: false, text: `${f.endpoints} endpoints on ${f.hosts} hosts: mark it done when every feature was used` } : { met: false, text: 'No traffic yet' }),
  },
  {
    id: 'qa-spec', phase: 'Map', title: 'API documentation imported',
    why: 'The documented API is the contract: what the app should do.',
    how: 'Import the OpenAPI document or Postman collection on Import.',
    tools: ['OpenAPI', 'Postman'],
    signal: (f) => (f.declared ? { met: true, text: `${f.declared} documented operations` } : { met: false, text: 'No API document imported' }),
  },
  {
    id: 'qa-spec-gaps', phase: 'Map', title: 'Documented but never called',
    why: 'An operation in the contract that nobody called is untested, or the documentation is wrong.',
    how: 'Open API Map → Declared, and call or remove each operation that is still missing.',
    tools: ['API Map'],
    signal: (f) => (!f.declared ? { met: false, text: 'Needs an API document' } : f.declaredNotSeen === 0 ? { met: true, text: 'Every documented operation was called' } : { met: false, text: `${f.declaredNotSeen} of ${f.declared} never called` }),
  },
  {
    id: 'qa-happy', phase: 'Functional', title: 'Main flows work without server errors',
    why: 'A 5xx during normal use is a defect, whatever the screen shows.',
    how: 'Filter Traffic with status:5xx, open each, and file the ones that are not expected.',
    tools: ['Traffic Explorer'],
    signal: (f) => (!f.endpoints ? { met: false, text: 'No traffic yet' } : f.qa.serverErrors === 0 ? { met: true, text: 'No 5xx answers in the stored traffic' } : { met: false, text: `${f.qa.serverErrors} answers with 5xx: query status:5xx` }),
  },
  {
    id: 'qa-validation', phase: 'Functional', title: 'Invalid input is refused clearly',
    why: 'Missing, too long, wrong-type and boundary values should get a 4xx with a message, not a 500 or silent acceptance.',
    how: 'For each form and API body, resend with empty, oversized and wrong-type values from your proxy and compare in Back from Proxy.',
    tools: ['Back from Proxy', 'Compare'],
    signal: (f) => (f.qa.clientErrors ? { met: false, text: `${f.qa.clientErrors} 4xx answers seen: check each says what was wrong` } : { met: false, text: 'No 4xx answers seen yet' }),
  },
  {
    id: 'qa-errors', phase: 'Functional', title: 'Errors are handled and explained',
    why: 'Stack traces, empty answers and wrong content types confuse users and leak internals.',
    how: 'Switch on the QA checks pack: it flags failing calls, answers without a content type and similar.',
    tools: ['Watch rules'],
    signal: (f) => qaPack(f, 'failing calls and missing content types are flagged'),
  },
  {
    id: 'qa-roles', phase: 'Functional', title: 'Each role sees what it should',
    why: 'A button hidden in the UI but allowed by the API, or the reverse, is a defect.',
    how: 'Open the Access Matrix and compare what each test user got for the same endpoints.',
    tools: ['Access Matrix'],
    signal: (f) => (f.qa.identities >= 2 ? { met: false, text: 'Compare roles in the Access Matrix, then mark it done' } : { met: false, text: 'Needs two named test users' }),
  },
  {
    id: 'qa-contract', phase: 'Contract and regression', title: 'Responses keep their shape',
    why: 'A field that disappears or changes type breaks clients silently.',
    how: 'Compare answers of the same endpoint across builds in Changes, and watch for fields that come and go.',
    tools: ['Changes', 'Compare'],
    signal: (f) => qaPack(f, 'contract changes are flagged on import'),
  },
  {
    id: 'qa-status', phase: 'Contract and regression', title: 'Status codes and content types are consistent',
    why: 'The same outcome should give the same status everywhere; clients depend on it.',
    how: 'Look at Traffic → At a glance and the endpoint pages for mixed answers to the same call.',
    tools: ['Traffic Explorer', 'Answers over time'],
    signal: (f) => qaPack(f, 'inconsistent answers are flagged'),
  },
  {
    id: 'qa-deprecated', phase: 'Contract and regression', title: 'Deprecated endpoints are known',
    why: 'Calls to endpoints marked for removal break on the next release.',
    how: 'The QA pack flags Deprecation and Sunset headers; list the callers and plan the move.',
    tools: ['Watch rules'],
    signal: (f) => qaPack(f, 'Deprecation and Sunset headers are flagged'),
  },
  {
    id: 'qa-regression', phase: 'Contract and regression', title: 'Fixed defects retested',
    why: 'A fix is only done once the same request gives the right answer.',
    how: 'Resend the proof request from your proxy after the fix; Findings shows fixed or still open. In CI: pnpm cli retest --fail-on-open.',
    tools: ['Findings', 'Command line'],
    signal: (f) => (!f.hypotheses.confirmed ? { met: false, text: 'No confirmed defects yet' } : f.qa.retested >= f.hypotheses.confirmed ? { met: true, text: `All ${f.hypotheses.confirmed} retested` } : { met: false, text: `${f.qa.retested} of ${f.hypotheses.confirmed} retested` }),
  },
  {
    id: 'qa-slow', phase: 'Performance', title: 'Slow answers looked at',
    why: 'An answer over two seconds is felt by every user and gets worse under load.',
    how: 'Sort Traffic by time, or watch Response time on the Overview; note the slow endpoints with their conditions.',
    tools: ['Traffic Explorer', 'Overview vitals'],
    signal: (f) => (!f.endpoints ? { met: false, text: 'No traffic yet' } : f.qa.slow === 0 ? { met: true, text: 'No answer took 2 s or more' } : { met: false, text: `${f.qa.slow} answers took 2 s or more` }),
  },
  {
    id: 'qa-tested', phase: 'Review and report', title: 'Every endpoint marked tested or skipped',
    why: 'The test status is what tells the team, and the next cycle, what was covered.',
    how: 'Mark each endpoint Tested or Skipped on its page or in To review.',
    tools: ['To review'],
    signal: (f) => (!f.endpoints ? { met: false, text: 'No endpoints yet' } : f.qa.tested >= f.endpoints ? { met: true, text: `All ${f.endpoints} marked` } : { met: false, text: `${f.qa.tested} of ${f.endpoints} marked` }),
  },
  {
    id: 'qa-triage', phase: 'Review and report', title: 'Every issue decided',
    why: 'Suggestions from the model and tools are guesses until a person confirms or rules them out.',
    how: 'Open Findings and confirm or rule out each one with the request as proof.',
    tools: ['Findings'],
    signal: (f) => (f.hypotheses.total === 0 ? { met: false, text: 'No issues yet' } : f.hypotheses.unverified === 0 ? { met: true, text: `All ${f.hypotheses.total} decided, ${f.hypotheses.confirmed} confirmed` } : { met: false, text: `${f.hypotheses.unverified} still to decide` }),
  },
  {
    id: 'qa-report', phase: 'Review and report', title: 'Defects filed and the cycle reported',
    why: 'A defect helps once it is in the tracker with steps and proof.',
    how: 'Track each confirmed defect (Jira, GitHub, GitLab, Linear) from Findings, then write the cycle report.',
    tools: ['Tracking', 'Report'],
    signal: (f) => (f.hypotheses.confirmed ? { met: false, text: `${f.hypotheses.confirmed} confirmed defects to file` } : { met: false, text: 'Manual' }),
  },
];

/** The checklist for who is testing: security research, QA, or both (security plus the QA-only phases). */
export function checklistFor(focus: 'security' | 'qa' | 'both'): { phases: readonly string[]; items: readonly ChecklistItem[] } {
  if (focus === 'security') return { phases: PHASES, items: CHECKLIST };
  if (focus === 'qa') return { phases: QA_PHASES, items: QA_CHECKLIST };
  const extra = ['Functional', 'Contract and regression', 'Performance'];
  const phases = [...PHASES.slice(0, -1), ...extra, PHASES.at(-1)!];
  const items = [...CHECKLIST, ...QA_CHECKLIST.filter((i) => extra.includes(i.phase) || i.id === 'qa-tested')];
  return { phases, items };
}
export const ALL_ITEM_IDS = new Set([...CHECKLIST, ...QA_CHECKLIST].map((c) => c.id));

/* ---------- First steps ---------- */

export interface FirstStep { id: string; title: string; how: string; to: string; done: boolean }

/** The first hour for who is testing: a short path through the app, each step ticked from the data. */
export function firstSteps(focus: 'security' | 'qa' | 'both', f: Facts): FirstStep[] {
  const all: Record<string, FirstStep> = {
    traffic: { id: 'traffic', title: 'Get traffic in', how: 'Connect your proxy (Caido, Burp, ZAP) or import a HAR file.', to: 'import', done: f.endpoints > 0 },
    users: { id: 'users', title: 'Name your test users', how: 'Browse with two accounts or more, then name them in the Access Matrix.', to: 'access', done: f.qa.identities >= 2 },
    spec: { id: 'spec', title: 'Import the API documentation', how: 'OpenAPI or Postman: the contract to compare the traffic with.', to: 'import', done: f.declared > 0 },
    rules: { id: 'rules', title: 'Switch on the suggested rule packs', how: 'They check every import for you.', to: 'rules', done: f.rulesEnabled > 0 },
    qaRules: { id: 'qa-rules', title: 'Switch on the QA checks pack', how: 'Failing calls, validation rejections, deprecations, missing content types.', to: 'rules', done: f.qa.rulesOn > 0 },
    ai: { id: 'ai', title: 'Let your local model take a first look', how: 'Automation → AI: triage the endpoints for ideas to check.', to: 'ai', done: f.aiJobs > 0 },
    goal: { id: 'goal', title: 'Write your first goal', how: 'What you want to show or check; link endpoints to it as you go.', to: 'goals', done: f.goals > 0 },
    tested: { id: 'tested', title: 'Test and mark your first endpoint', how: 'Pick from To review, test in your proxy, mark it tested.', to: 'review', done: f.qa.tested > 0 },
    finding: { id: 'finding', title: 'Confirm your first finding', how: 'With the requests as proof; it goes into the report.', to: 'findings', done: f.hypotheses.confirmed > 0 },
  };
  if (focus === 'qa') return qaDay(f);
  const order = focus === 'both'
      ? ['traffic', 'users', 'rules', 'qaRules', 'ai', 'goal', 'tested', 'finding']
      : ['traffic', 'users', 'rules', 'ai', 'goal', 'tested', 'finding'];
  return order.map((k) => all[k]!);
}

/**
 * The guided first day for QA, about ten minutes on the TeamBoard lab: bring
 * traffic in, write a case, record a result, log the defect from the failed
 * case, retest it after the fix, save the run for the build and hand over the
 * report. Each step is ticked from the data, so doing it anywhere counts.
 */
function qaDay(f: Facts): FirstStep[] {
  const d = f.qa.day ?? { cases: 0, casesRun: 0, defects: 0, retested: 0, runs: 0, exports: 0 };
  return [
    { id: 'traffic', title: 'Bring traffic in', how: 'Load the TeamBoard lab (+ New program or lab), connect your proxy or drop a HAR file on Import.', to: 'import', done: f.endpoints > 0 },
    { id: 'case', title: 'Write a test case', how: 'Test cases → New test case: pick an endpoint, write the steps and what should happen. On TeamBoard, for example: Bob (Acme) opens a Globex task; expected 403 or 404.', to: 'test-cases', done: d.cases > 0 },
    { id: 'result', title: 'Run it and record the result', how: 'Send the request from your proxy or Postman, then mark the case Passed or Failed and write what happened.', to: 'test-cases', done: d.casesRun > 0 },
    { id: 'defect', title: 'Log the defect from the failed case', how: 'On a failed case, Log defect: the case steps, expected and actual result go into the defect.', to: 'test-cases', done: d.defects > 0 || f.hypotheses.confirmed > 0 },
    { id: 'retest', title: 'Retest it after the fix', how: 'On the Retest queue, Mark fixed with the build, send the request again from your proxy, then Verified or Reopen.', to: 'retest', done: d.retested > 0 },
    { id: 'run', title: 'Save the test run for the build', how: 'Test runs → Save run: the results for this build, compared with the last one and checked against the release gate.', to: 'test-runs', done: d.runs > 0 },
    { id: 'report', title: 'Hand over the report', how: 'Report → Export…: the summary or retest version as HTML, PDF (print) or Markdown, or the defects as CSV for Jira.', to: 'report', done: d.exports > 0 },
  ];
}

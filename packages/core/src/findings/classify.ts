/**
 * Finding classes: a small fixed set so findings from AI, tools and people
 * can be grouped, filtered and counted the same way. Each class carries the
 * CWE entries most reports use for it.
 */

export const FINDING_CLASSES = {
  'access-control': { label: 'Broken access control (IDOR, BOLA, privilege)', cwe: ['CWE-639', 'CWE-284', 'CWE-285', 'CWE-862', 'CWE-863'] },
  auth: { label: 'Authentication and session', cwe: ['CWE-287', 'CWE-384', 'CWE-613', 'CWE-307', 'CWE-640'] },
  injection: { label: 'Injection (SQL, command, template)', cwe: ['CWE-89', 'CWE-78', 'CWE-94', 'CWE-1336', 'CWE-943'] },
  xss: { label: 'Cross-site scripting', cwe: ['CWE-79'] },
  ssrf: { label: 'Server-side request forgery', cwe: ['CWE-918'] },
  'business-logic': { label: 'Business logic and mass assignment', cwe: ['CWE-840', 'CWE-915', 'CWE-841'] },
  exposure: { label: 'Information exposure', cwe: ['CWE-200', 'CWE-209', 'CWE-532', 'CWE-538'] },
  config: { label: 'Security misconfiguration (CORS, headers, TLS)', cwe: ['CWE-16', 'CWE-942', 'CWE-1021', 'CWE-693', 'CWE-326'] },
  csrf: { label: 'Cross-site request forgery', cwe: ['CWE-352'] },
  file: { label: 'File handling (upload, path traversal)', cwe: ['CWE-434', 'CWE-22', 'CWE-73'] },
  secrets: { label: 'Leaked secrets and credentials', cwe: ['CWE-798', 'CWE-522', 'CWE-312'] },
  other: { label: 'Other', cwe: [] as string[] },
} as const;

/** Standard remediation advice per class, for findings and reports. The person adapts it to the case. */
export const FINDING_FIX: Record<string, string> = {
  'access-control': 'Check on the server, for every request, that the signed-in user may act on this specific object or function (ownership, tenant, role), not only that they are signed in. Deny by default; use unpredictable IDs as defence in depth, not as the control.',
  auth: 'Use the framework\'s session handling; rotate the session at sign-in, expire it on sign-out and inactivity, rate-limit and lock sign-in and reset attempts, and require the current password or a second factor for sensitive changes.',
  injection: 'Pass input as parameters (prepared statements, ORM bindings, safe template APIs), never by building query or command strings; validate input against an allow-list and run with least privilege.',
  xss: 'Encode output for its context (HTML, attribute, JavaScript, URL) with the framework\'s escaping, avoid raw-HTML sinks, sanitise any HTML you must allow, and add a strict Content-Security-Policy.',
  ssrf: 'Fetch only from an allow-list of hosts; resolve and refuse private, loopback and metadata addresses after redirects; do not return raw responses to the client; run fetchers without access to internal networks.',
  'business-logic': 'Decide prices, roles, quantities and states on the server from trusted data; accept only the fields a client may set (allow-list); enforce limits and order of steps, and make critical operations idempotent.',
  exposure: 'Return only the fields the client needs (explicit response models), turn off debug output and detailed errors in production, and keep secrets out of client code and responses.',
  config: 'Set security headers (CSP, HSTS, X-Content-Type-Options, frame-ancestors), restrict CORS to known origins without wildcard credentials, disable directory listing and default pages, and keep TLS current.',
  csrf: 'Use SameSite cookies plus anti-CSRF tokens (or check Origin) on every state-changing request; never change state with GET.',
  file: 'Store uploads outside the web root under generated names, check type by content and size limits, serve them with a fixed safe Content-Type and Content-Disposition, and never build file paths from user input.',
};

/** What the class of issue is and why it matters, for the "Background" part of a report issue. */
export const FINDING_BACKGROUND: Record<string, string> = {
  'access-control': 'Access control decides which user may read or change which object or function. When the server trusts an ID or role sent by the client, one user can act on another user\'s data or reach functions meant for a higher role.',
  auth: 'Authentication and session handling decide who a request belongs to. Weak sign-in, reset or session rules let someone act as another user or keep access after it should have ended.',
  injection: 'Injection happens when input is built into a query, command or template as code instead of being passed as data. The interpreter then runs what the input says.',
  xss: 'Cross-site scripting happens when input is placed in a page without encoding for its context, so a browser runs it as script in the site\'s origin, with the victim\'s session.',
  ssrf: 'Server-side request forgery happens when the server fetches a URL the client chooses. The request leaves from inside the network and can reach internal services or cloud metadata.',
  'business-logic': 'Business logic flaws let a client set values or skip steps the application assumes it controls: prices, quantities, roles, the order of a checkout or approval.',
  exposure: 'Information exposure is data in responses, errors or files that the client does not need: personal data, internal details, debug output or secrets.',
  config: 'Security configuration (headers, CORS, TLS, defaults) sets the browser and server protections around the application. Missing or loose settings weaken other defences.',
  csrf: 'Cross-site request forgery lets another site make the victim\'s browser send a state-changing request with the victim\'s cookies.',
  file: 'File handling flaws let an upload or a file path chosen by the client be stored, served or read in a way the application did not intend.',
  secrets: 'Leaked secrets (keys, tokens, passwords) in code, responses or files give anyone who finds them the access they grant.',
};

export type FindingClass = keyof typeof FINDING_CLASSES;

const RULES: [FindingClass, RegExp][] = [
  ['access-control', /\b(idor|bola|bfla|access.control|authori[sz]ation|privilege|another user|other users?|horizontal|vertical|tenant|ownership|object.level)\b/i],
  ['xss', /\b(xss|cross.site.script)/i],
  ['csrf', /\b(csrf|xsrf|cross.site.request)/i],
  ['ssrf', /\b(ssrf|server.side.request)/i],
  ['injection', /\b(sql|sqli|injection|command exec|rce|template|ssti|nosql|ldap)\b/i],
  ['file', /\b(upload|path traversal|directory traversal|lfi|file inclusion)\b/i],
  ['secrets', /\b(secret|api.?key|hard.?coded|credential leak|leaked)\b/i],
  ['auth', /\b(auth|login|session|jwt|token|password|mfa|2fa|otp|logout|reset)/i],
  ['business-logic', /\b(mass.assign|business|logic|race|price|coupon|quantity|negative|replay|workflow)\b/i],
  ['config', /\b(cors|header|hsts|tls|ssl|cipher|clickjack|csp|misconfig|cookie flag|samesite|banner)\b/i],
  ['exposure', /\b(disclos|exposure|exposed|leak|verbose|stack trace|debug|internal|enumerat|pii)\b/i],
];

const CWE_CLASS = new Map<string, FindingClass>(
  (Object.entries(FINDING_CLASSES) as [FindingClass, { cwe: readonly string[] }][]).flatMap(([k, v]) => v.cwe.map((c) => [c, k] as [string, FindingClass])),
);

/** The class of a finding: from its CWE when it maps to one, else from words in its title and rationale. */
export function classifyFinding(f: { title: string; rationale?: string | null; cwe?: string | null }): FindingClass {
  if (f.cwe) {
    const hit = CWE_CLASS.get(f.cwe.toUpperCase());
    if (hit) return hit;
  }
  for (const text of [f.title, f.rationale ?? '']) {
    for (const [cls, re] of RULES) if (re.test(text)) return cls;
  }
  return 'other';
}

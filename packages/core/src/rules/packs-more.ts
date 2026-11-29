import { RuleDefinition } from './watch.ts';
import type { PackRule, RulePack } from './packs.ts';
import { CLOUD_SIGNALS } from './packs-cloud.ts';
import { KNOWN_SIGNALS } from './packs-known.ts';

/*
 * More ready-made packs: stacks and platforms seen often in bug bounty
 * (WordPress, Laravel, Next.js, Java servers, Go), infrastructure
 * (web servers, cloud storage, containers, admin tools), and themes that
 * cut across stacks (sign-in and tokens, redirects and SSRF, file upload).
 * Each match is a lead to look at by hand, never a finding.
 */

type Sev = 'info' | 'low' | 'medium' | 'high';
const r = (ref: string, name: string, severity: Sev, description: string, def: unknown): PackRule => ({ ref, name, description, severity, definition: RuleDefinition.parse(def) });
const ok = { target: 'response.status', op: 'lt', value: 300 };

export const MORE_RULE_PACKS: RulePack[] = [
  {
    // For QA as much as security: what broke, what the client sent wrong, what is about to go away.
    id: 'qa-checks',
    name: 'QA checks (broken calls, contracts, deprecations)',
    source: 'Common regressions seen in recorded traffic',
    rules: [
      r('QA', 'The app called something that is not there (404)', 'low', 'A request made by the app answered 404: a broken link, a removed API or a wrong path in a release.', { all: [{ target: 'response.status', op: 'equals', value: 404 }, { target: 'request.method', op: 'in', value: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] }] }),
      r('QA', 'Request rejected by validation (400 / 422)', 'info', 'The server refused what the client sent: the front end and the API may disagree on a field or format.', { all: [{ target: 'response.status', op: 'in', value: [400, 422] }] }),
      r('QA', 'A call from the app failed on the server (5xx)', 'low', 'The server failed while handling a request the app made: a regression to report with the request attached.', { all: [{ target: 'response.status', op: 'gt', value: 499 }] }),
      r('QA', 'Endpoint marked deprecated', 'info', 'A Deprecation or Sunset header: this endpoint is scheduled to go away; check the app no longer depends on it.', { any: [{ target: 'response.headers', header: 'deprecation', op: 'exists' }, { target: 'response.headers', header: 'sunset', op: 'exists' }] }),
      r('QA', 'Secure page loads something over plain HTTP', 'low', 'An https:// page references an http:// script, image or stylesheet: browsers block or warn (mixed content).', { all: [{ target: 'request.url', op: 'regex', value: '^https://' }, { target: 'response.headers', header: 'content-type', op: 'contains', value: 'html' }, { target: 'response.body', op: 'regex', value: '(src|href)="http://' }] }),
      r('QA', 'Redirect from HTTPS to HTTP', 'medium', 'A redirect on a secure page sends the browser to plain HTTP.', { all: [{ target: 'request.url', op: 'regex', value: '^https://' }, { target: 'response.status', op: 'in', value: [301, 302, 303, 307, 308] }, { target: 'response.headers', header: 'location', op: 'regex', value: '^http://' }] }),
      r('QA', 'Answer without a Content-Type', 'info', 'A successful answer with no Content-Type: browsers guess, and clients may parse it wrong.', { all: [ok, { target: 'response.status', op: 'not-equals', value: 204 }, { target: 'response.headers', header: 'content-type', op: 'missing' }] }),
    ],
  },
  {
    // QA beyond broken calls: slow and heavy answers, values that leaked from the code, pages left unfinished.
    id: 'qa-quality',
    name: 'QA quality (speed, data, pages)',
    source: 'Common release bugs seen in recorded traffic',
    rules: [
      r('QA', 'Slow answer (over 2 seconds)', 'low', 'The server took more than 2 seconds: users notice, and timeouts follow under load. Compare with the same call in an earlier run.', { all: [{ target: 'response.time', op: 'gt', value: 2000 }] }),
      r('QA', 'Very large answer (over 1 MB)', 'info', 'More than 1 MB in one answer: slow on phones, and often a list without paging.', { all: [{ target: 'response.size', op: 'gt', value: 1000000 }, { target: 'response.headers', header: 'content-type', op: 'regex', value: 'json|html|xml|text' }] }),
      r('QA', 'Code values shown to users (undefined, NaN, [object Object])', 'low', 'An answer carries a value that leaked from the code instead of real data, or a template placeholder that was never filled in.', { all: [ok], any: [{ target: 'response.body', op: 'regex', value: '\\[object Object\\]|"undefined"|:\\s*NaN\\b|>\\s*(undefined|NaN|null)\\s*<|\\{\\{\\s*[\\w.]+\\s*\\}\\}' }] }),
      r('QA', 'Success code with an error in the body', 'low', 'The answer says 2xx but its JSON carries an error: clients that trust the status code will miss the failure.', { all: [ok, { target: 'response.headers', header: 'content-type', op: 'contains', value: 'json' }, { target: 'response.body', op: 'regex', value: '^\\s*\\{\\s*"(error|errors)"\\s*:\\s*[\\[{"]' }] }),
      r('QA', 'An API path answered with a web page', 'low', 'A call under /api returned HTML: usually the app\'s fallback page instead of the API, so the client gets an error it cannot read.', { all: [ok, { target: 'request.path', op: 'regex', value: '^/(api|v\\d+)/' }, { target: 'response.headers', header: 'content-type', op: 'contains', value: 'html' }] }),
      r('QA', 'Rate limited (429)', 'info', 'The server refused for too many requests: check retry handling in the app, and the test pace.', { all: [{ target: 'response.status', op: 'equals', value: 429 }] }),
      r('QA', 'Placeholder text left on a page', 'info', 'Lorem ipsum, TODO or FIXME in a page the app served.', { all: [ok, { target: 'response.headers', header: 'content-type', op: 'contains', value: 'html' }, { target: 'response.body', op: 'regex', value: 'lorem ipsum|\\bTODO\\b|\\bFIXME\\b' }] }),
      r('QA', 'Page without a title', 'info', 'An HTML page with no <title>: screen readers announce nothing, and tabs and bookmarks show the address.', { all: [ok, { target: 'response.headers', header: 'content-type', op: 'contains', value: 'html' }, { target: 'response.body', op: 'regex', value: '<html' }, { target: 'response.body', op: 'not-contains', value: '<title' }] }),
      r('QA', 'Page without a language', 'info', 'The <html> tag has no lang attribute: screen readers may read the page in the wrong language.', { all: [ok, { target: 'response.headers', header: 'content-type', op: 'contains', value: 'html' }, { target: 'response.body', op: 'regex', value: '<html(?![^>]*\\blang=)[^>]*>' }] }),
    ],
  },
  {
    id: 'stack-wordpress',
    name: 'WordPress',
    source: 'Common WordPress exposures',
    rules: [
      r('WordPress', 'User list through the REST API', 'medium', '/wp-json/wp/v2/users answered: usernames for login attacks are public.', { all: [{ target: 'request.path', op: 'contains', value: '/wp-json/wp/v2/users' }, ok] }),
      r('WordPress', 'xmlrpc.php reachable', 'low', 'XML-RPC allows multicall brute force and pingback SSRF on older setups.', { all: [{ target: 'request.path', op: 'regex', value: '/xmlrpc\\.php$' }, { target: 'response.status', op: 'lt', value: 500 }] }),
      r('WordPress', 'Debug log served', 'high', 'wp-content/debug.log is readable: paths, queries and sometimes secrets.', { all: [{ target: 'request.path', op: 'contains', value: 'debug.log' }, ok] }),
      r('WordPress', 'Plugin readme with version', 'info', 'Plugin readme.txt files name exact versions: compare with known vulnerable versions.', { all: [{ target: 'request.path', op: 'regex', value: '/wp-content/plugins/[^/]+/readme\\.txt$' }, ok] }),
    ],
  },
  {
    id: 'stack-laravel',
    name: 'Laravel',
    source: 'Common Laravel exposures',
    rules: [
      r('Laravel', 'Ignition / Whoops debug page', 'high', 'Laravel debug mode shows environment, queries and code.', { any: [{ target: 'response.body', op: 'regex', value: '(Ignition|Whoops! There was an error|vendor/laravel/framework)' }] }),
      r('Laravel', 'Telescope or Horizon reachable', 'high', 'Laravel Telescope and Horizon dashboards show requests, jobs and data.', { all: [{ target: 'request.path', op: 'regex', value: '^/(telescope|horizon)(/|$)' }, ok] }),
      r('Laravel', 'Storage or log file served', 'high', 'storage/logs/laravel.log or .env reachable from the web.', { all: [{ target: 'request.path', op: 'regex', value: '/(storage/logs/|laravel\\.log)' }, ok] }),
    ],
  },
  {
    id: 'stack-nextjs',
    name: 'Next.js / React / SPA',
    source: 'Common single-page app exposures',
    rules: [
      r('SPA', 'Build manifest or route list served', 'info', '_buildManifest.js or asset-manifest.json list every route, including hidden ones.', { all: [{ target: 'request.path', op: 'regex', value: '(_buildManifest\\.js|asset-manifest\\.json|routes-manifest\\.json)$' }, ok] }),
      r('SPA', 'Server data in __NEXT_DATA__', 'low', 'Page props sent to the browser: check for data meant for other users or roles.', { any: [{ target: 'response.body', op: 'contains', value: '__NEXT_DATA__' }] }),
      r('SPA', 'Next.js middleware header in a request', 'high', 'x-middleware-subrequest sent by a client can skip middleware checks on unpatched Next.js.', { any: [{ target: 'request.headers', header: 'x-middleware-subrequest', op: 'exists' }] }),
      r('SPA', 'Environment variables bundled into the page', 'medium', 'NEXT_PUBLIC_, REACT_APP_ or VITE_ values in scripts: check none is a secret.', { all: [{ target: 'response.headers', header: 'content-type', op: 'regex', value: '(javascript|html)' }, { target: 'response.body', op: 'regex', value: '(NEXT_PUBLIC_|REACT_APP_|VITE_)[A-Z_]*(KEY|SECRET|TOKEN)' }] }),
    ],
  },
  {
    id: 'stack-java-servers',
    name: 'Java servers (Tomcat, Struts, JBoss)',
    source: 'Common Java application server exposures',
    rules: [
      r('Java', 'Tomcat manager or host-manager', 'high', 'Tomcat management pages allow deploying code if credentials are weak.', { any: [{ target: 'request.path', op: 'regex', value: '^/(manager|host-manager)/(html|text)' }] }),
      r('Java', 'Struts action or OGNL-looking input', 'medium', '.action / .do routes, or %{ … } in parameters: Struts expression injection history.', { any: [{ target: 'request.path', op: 'regex', value: '\\.(action|do)$' }, { target: 'request.url', op: 'contains', value: '%{' }] }),
      r('Java', 'Java stack trace', 'medium', 'java.lang exceptions with stack frames.', { any: [{ target: 'response.body', op: 'regex', value: 'java\\.lang\\.[A-Za-z]+Exception' }] }),
      r('Java', 'JSESSIONID in the URL', 'medium', ';jsessionid= in links leaks sessions through Referer and logs.', { any: [{ target: 'request.url', op: 'contains', value: ';jsessionid=' }, { target: 'response.body', op: 'contains', value: ';jsessionid=' }] }),
    ],
  },
  {
    id: 'stack-go',
    name: 'Go services',
    source: 'Common Go exposures',
    rules: [
      r('Go', 'pprof debug endpoints', 'high', '/debug/pprof exposes memory, goroutines and sometimes secrets.', { all: [{ target: 'request.path', op: 'contains', value: '/debug/pprof' }, ok] }),
      r('Go', 'expvar or metrics endpoint', 'medium', '/debug/vars or /metrics publish internal counters and command lines.', { all: [{ target: 'request.path', op: 'regex', value: '^/(debug/vars|metrics)$' }, ok] }),
      r('Go', 'Go panic in a response', 'medium', 'A goroutine panic trace was sent to the client.', { any: [{ target: 'response.body', op: 'regex', value: '(panic: |goroutine \\d+ \\[running\\])' }] }),
    ],
  },
  {
    id: 'web-servers',
    name: 'Web servers and proxies',
    source: 'Nginx, Apache, IIS and proxy misconfiguration',
    rules: [
      r('Server', 'Apache server-status or server-info', 'high', 'Live requests, client IPs and configuration.', { all: [{ target: 'request.path', op: 'regex', value: '^/server-(status|info)' }, ok] }),
      r('Server', 'Nginx off-by-slash candidate', 'low', 'A path like /static../ answered 2xx: alias traversal worth checking.', { all: [{ target: 'request.url', op: 'regex', value: '/[a-z]+\\.\\./' }, ok] }),
      r('Server', 'Server version in headers', 'info', 'Server or X-Powered-By names an exact version.', { any: [{ target: 'response.headers', header: 'server', op: 'regex', value: '/\\d+\\.\\d+' }, { target: 'response.headers', header: 'x-powered-by', op: 'regex', value: '\\d+\\.\\d+' }] }),
      r('Server', 'TRACE or debug method allowed', 'low', 'TRACE, TRACK or DEBUG answered 2xx.', { all: [{ target: 'request.method', op: 'in', value: ['TRACE', 'TRACK', 'DEBUG'] }, ok] }),
      r('Server', 'Host header reflected in a link', 'medium', 'Absolute links built from the Host header: password-reset poisoning candidate.', { all: [{ target: 'request.headers', header: 'x-forwarded-host', op: 'exists' }, { target: 'response.status', op: 'lt', value: 400 }] }),
    ],
  },
  {
    id: 'cloud-storage',
    name: 'Cloud storage and services',
    source: 'S3, Google Cloud Storage, Azure Blob, Firebase',
    rules: [
      r('Cloud', 'Bucket listing returned', 'high', 'An S3 / GCS listing (ListBucketResult): files may be readable by anyone.', { any: [{ target: 'response.body', op: 'contains', value: '<ListBucketResult' }, { target: 'response.body', op: 'contains', value: '<EnumerationResults' }] }),
      r('Cloud', 'Storage bucket named in a response', 'info', 'Bucket hostnames in pages or APIs: check their permissions (read only, never write).', { any: [{ target: 'response.body', op: 'regex', value: '[a-z0-9.-]+\\.(s3[.-][a-z0-9-]*\\.?amazonaws\\.com|storage\\.googleapis\\.com|blob\\.core\\.windows\\.net)' }] }),
      r('Cloud', 'Firebase database URL', 'medium', 'A firebaseio.com URL: check whether /.json is readable without a login.', { any: [{ target: 'response.body', op: 'contains', value: 'firebaseio.com' }] }),
      r('Cloud', 'Signed URL with a long lifetime', 'low', 'X-Amz-Expires over a day on a pre-signed link.', { any: [{ target: 'response.body', op: 'regex', value: 'X-Amz-Expires=\\d{6,}' }] }),
    ],
  },
  {
    id: 'admin-tools',
    name: 'Admin panels and developer tools',
    source: 'Swagger, Jenkins, Grafana, Kibana, phpMyAdmin, Kubernetes, Docker',
    rules: [
      r('Tools', 'API documentation served', 'low', 'Swagger / OpenAPI / Redoc pages list every route, often more than the app uses. Import it as a declared surface.', { all: [{ target: 'request.path', op: 'regex', value: '(swagger|openapi|api-docs|redoc)' }, ok] }),
      r('Tools', 'CI or monitoring dashboard', 'medium', 'Jenkins, Grafana, Kibana or Prometheus reachable.', { any: [{ target: 'response.body', op: 'regex', value: '<title>[^<]*(Jenkins|Grafana|Kibana|Prometheus)' }, { target: 'response.headers', header: 'x-jenkins', op: 'exists' }] }),
      r('Tools', 'Database admin page', 'high', 'phpMyAdmin, Adminer or pgAdmin reachable.', { any: [{ target: 'response.body', op: 'regex', value: '<title>[^<]*(phpMyAdmin|Adminer|pgAdmin)' }] }),
      r('Tools', 'Container or cluster API answered', 'high', 'Docker or Kubernetes API answers: unauthenticated access is critical.', { all: [{ target: 'request.path', op: 'regex', value: '^/(v1\\.\\d+/(containers|info)|api/v1/(pods|namespaces|secrets)|version)$' }, { target: 'response.headers', header: 'content-type', op: 'contains', value: 'json' }, ok] }),
    ],
  },
  {
    id: 'auth-tokens',
    name: 'Sign-in, sessions and tokens',
    source: 'JWT, OAuth / OpenID Connect and session handling',
    rules: [
      r('Auth', 'JWT signed with "none"', 'high', 'A token whose header says alg none (eyJhbGciOiJub25l…).', { any: [{ target: 'request.headers', header: 'authorization', op: 'contains', value: 'eyJhbGciOiJub25l' }, { target: 'response.body', op: 'contains', value: 'eyJhbGciOiJub25l' }] }),
      r('Auth', 'OAuth request without state', 'medium', 'An authorization request with redirect_uri but no state: login CSRF candidate.', { all: [{ target: 'request.url', op: 'contains', value: 'redirect_uri=' }, { target: 'request.url', op: 'contains', value: 'response_type=' }, { target: 'request.url', op: 'not-contains', value: 'state=' }] }),
      r('Auth', 'Implicit flow: token in the redirect', 'medium', 'response_type=token puts the access token in the URL fragment.', { any: [{ target: 'request.url', op: 'regex', value: 'response_type=(id_)?token' }] }),
      r('Auth', 'Password reset or email change', 'low', 'Account-recovery flows: check token reuse, expiry and Host header handling.', { any: [{ target: 'request.path', op: 'regex', value: '(reset|forgot|recover|change)[-_]?(password|email)' }] }),
      r('Auth', 'Session cookie without HttpOnly', 'medium', 'A session cookie that scripts can read.', { all: [{ target: 'response.headers', header: 'set-cookie', op: 'regex', value: '(sess|sid|token|auth)' }, { target: 'response.headers', header: 'set-cookie', op: 'not-contains', value: 'HttpOnly' }] }),
      r('Auth', '2FA or OTP step', 'low', 'One-time-code endpoints: check rate limits and whether the step can be skipped.', { any: [{ target: 'request.path', op: 'regex', value: '(2fa|mfa|otp|totp|verify[-_]?code)' }] }),
    ],
  },
  {
    id: 'redirect-ssrf',
    name: 'Redirects, SSRF and URL inputs',
    source: 'Open redirect and server-side request forgery signals',
    rules: [
      r('Redirect', 'Redirect target taken from a parameter', 'medium', 'A 3xx whose Location comes from next / return / redirect: open-redirect candidate.', { all: [{ target: 'response.status', op: 'in', value: [301, 302, 303, 307, 308] }, { target: 'request.url', op: 'regex', value: '[?&](next|return(_to|Url)?|redirect(_uri|Url)?|continue|dest|url)=' }] }),
      r('SSRF', 'Internal address in a parameter', 'high', 'localhost, 127.0.0.1, 169.254.169.254 or a private range in a request: check whether the server fetched it.', { any: [{ target: 'request.url', op: 'regex', value: '(localhost|127\\.0\\.0\\.1|169\\.254\\.169\\.254|10\\.\\d+\\.\\d+\\.\\d+|192\\.168\\.)' }, { target: 'request.body', op: 'regex', value: '(169\\.254\\.169\\.254|localhost|127\\.0\\.0\\.1)' }] }),
      r('SSRF', 'PDF, image or preview generator', 'low', 'Endpoints that render a URL or HTML (pdf, screenshot, preview, export): SSRF and file-read candidates.', { any: [{ target: 'request.path', op: 'regex', value: '(pdf|screenshot|preview|render|thumbnail|unfurl)' }] }),
    ],
  },
  {
    id: 'file-upload',
    name: 'File upload and download',
    source: 'Upload handling and path traversal signals',
    rules: [
      r('Files', 'Multipart upload', 'low', 'A file upload: check type checks, size limits, where it is served and with which Content-Type.', { all: [{ target: 'request.headers', header: 'content-type', op: 'contains', value: 'multipart/form-data' }] }),
      r('Files', 'File name or path in a parameter', 'medium', 'file= / path= / filename= parameters: path traversal candidates.', { any: [{ target: 'request.url', op: 'regex', value: '[?&](file|filename|path|filepath|doc|template)=' }] }),
      r('Files', 'Upload served from the app origin as HTML or SVG', 'medium', 'User files answered as text/html or image/svg+xml from the app itself: stored XSS candidate.', { all: [{ target: 'request.path', op: 'regex', value: '/(uploads?|files|media|attachments)/' }, { target: 'response.headers', header: 'content-type', op: 'regex', value: '(text/html|image/svg)' }] }),
    ],
  },
];

/** What in traffic points at a stack, and the pack it suggests. */
const SIGNALS: { pack: string; why: string; header?: [string, RegExp]; cookie?: RegExp; path?: RegExp; body?: RegExp }[] = [
  { pack: 'stack-spring', why: 'JSESSIONID cookie', cookie: /^JSESSIONID$/i },
  { pack: 'stack-java-servers', why: 'JSESSIONID cookie', cookie: /^JSESSIONID$/i },
  { pack: 'stack-java-servers', why: 'Tomcat or JBoss in Server', header: ['server', /(tomcat|jboss|wildfly|jetty)/i] },
  { pack: 'stack-php', why: 'PHPSESSID cookie', cookie: /^PHPSESSID$/i },
  { pack: 'stack-php', why: 'PHP in X-Powered-By', header: ['x-powered-by', /php/i] },
  { pack: 'stack-laravel', why: 'laravel_session cookie', cookie: /^(laravel_session|XSRF-TOKEN)$/ },
  { pack: 'stack-wordpress', why: '/wp-content or /wp-json paths', path: /^\/(wp-content|wp-json|wp-admin)\// },
  { pack: 'stack-node', why: 'Express in X-Powered-By', header: ['x-powered-by', /express/i] },
  { pack: 'stack-node', why: 'connect.sid cookie', cookie: /^connect\.sid$/ },
  { pack: 'stack-nextjs', why: 'Next.js in X-Powered-By or /_next/ paths', header: ['x-powered-by', /next\.js/i] },
  { pack: 'stack-nextjs', why: '/_next/ paths', path: /^\/_next\// },
  { pack: 'stack-python', why: 'Django csrftoken / sessionid cookies', cookie: /^(csrftoken|sessionid)$/ },
  { pack: 'stack-python', why: 'Werkzeug, gunicorn or uvicorn in Server', header: ['server', /(werkzeug|gunicorn|uvicorn|python)/i] },
  { pack: 'stack-rails', why: 'Rails session cookie', cookie: /^_[a-z0-9_]+_session$/ },
  { pack: 'stack-dotnet', why: 'ASP.NET cookie or header', cookie: /^(ASP\.NET_SessionId|\.AspNetCore\.)/ },
  { pack: 'stack-dotnet', why: 'ASP.NET in X-Powered-By', header: ['x-powered-by', /asp\.net/i] },
  { pack: 'stack-graphql', why: '/graphql endpoint', path: /\/graphql\b/ },
  { pack: 'stack-go', why: 'Go-style errors or paths', body: /goroutine \d+|go\d\.\d+/ },
  { pack: 'web-servers', why: 'Apache, Nginx or IIS in Server', header: ['server', /(apache|nginx|iis|openresty)/i] },
  { pack: 'cloud-storage', why: 'cloud storage hostnames in responses', body: /(amazonaws\.com|storage\.googleapis\.com|blob\.core\.windows\.net|firebaseio\.com)/ },
  { pack: 'auth-tokens', why: 'Bearer tokens or OAuth parameters', header: ['authorization', /^bearer /i] },
  { pack: 'redirect-ssrf', why: 'redirect or URL parameters', path: /[?&](next|redirect|return|url|callback)=/i },
  { pack: 'file-upload', why: 'multipart uploads', header: ['content-type', /multipart\/form-data/i] },
  ...KNOWN_SIGNALS,
  ...CLOUD_SIGNALS,
];

export interface TrafficSample {
  path: string;
  requestHeaders: { name: string; value: string }[];
  responseHeaders: { name: string; value: string }[];
  /** The first few KB of the response body. */
  bodyHead?: string;
}

/** Packs worth switching on for this traffic, with what pointed at each. */
export function suggestPacks(samples: TrafficSample[]): { pack: string; reasons: string[]; hits: number }[] {
  const out = new Map<string, { reasons: Set<string>; hits: number }>();
  const hit = (pack: string, why: string) => {
    const e = out.get(pack) ?? { reasons: new Set<string>(), hits: 0 };
    e.reasons.add(why);
    e.hits += 1;
    out.set(pack, e);
  };
  for (const s of samples) {
    const cookies = [
      ...s.responseHeaders.filter((h) => h.name.toLowerCase() === 'set-cookie').map((h) => h.value.split('=')[0]!.trim()),
      ...s.requestHeaders.filter((h) => h.name.toLowerCase() === 'cookie').flatMap((h) => h.value.split(';').map((c) => c.split('=')[0]!.trim())),
    ];
    const header = (name: string) => [...s.responseHeaders, ...s.requestHeaders].filter((h) => h.name.toLowerCase() === name).map((h) => h.value);
    for (const sig of SIGNALS) {
      if (sig.cookie && cookies.some((c) => sig.cookie!.test(c))) hit(sig.pack, sig.why);
      else if (sig.header && header(sig.header[0]).some((v) => sig.header![1].test(v))) hit(sig.pack, sig.why);
      else if (sig.path && sig.path.test(s.path)) hit(sig.pack, sig.why);
      else if (sig.body && s.bodyHead && sig.body.test(s.bodyHead)) hit(sig.pack, sig.why);
    }
  }
  return [...out.entries()].map(([pack, e]) => ({ pack, reasons: [...e.reasons], hits: e.hits })).sort((a, b) => b.hits - a.hits);
}

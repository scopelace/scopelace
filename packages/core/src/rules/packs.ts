import { RuleDefinition } from './watch.ts';
import { CLOUD_RULE_PACKS } from './packs-cloud.ts';
import { MORE_RULE_PACKS } from './packs-more.ts';
import { KNOWN_RULE_PACKS } from './packs-known.ts';

/**
 * Ready-made watch rules, grouped into packs a program can switch on: the
 * OWASP Top 10:2025 (web), the OWASP API Security Top 10:2023, and common
 * stacks. Each rule reads stored, redacted traffic and flags something worth
 * a manual look; a match is a lead, never a finding. Categories that traffic
 * alone cannot show (for example A09 logging) have no rule.
 */

type Sev = 'info' | 'low' | 'medium' | 'high' | 'critical';
export interface PackRule { ref: string; name: string; description: string; severity: Sev; definition: RuleDefinition }
export interface RulePack { id: string; name: string; source: string; rules: PackRule[] }

const r = (ref: string, name: string, severity: Sev, description: string, def: unknown): PackRule => ({ ref, name, description, severity, definition: RuleDefinition.parse(def) });

const ID_IN_PATH = '/(\\d{1,12}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(/|$)';
const ADMIN_PATH = '/(admin|internal|manage|management|staff|superuser|root|debug)(/|$)';

const BASE_PACKS: RulePack[] = [
  {
    id: 'owasp-web-2025',
    name: 'OWASP Top 10:2025 (web)',
    source: 'https://owasp.org/Top10/',
    rules: [
      r('A01', 'Object ID in the path answered 2xx', 'low', 'An object identifier in the URL with a successful answer: compare what other test users get for the same object (IDOR).', { all: [{ target: 'request.path', op: 'regex', value: ID_IN_PATH }, { target: 'response.status', op: 'lt', value: 300 }] }),
      r('A01', 'CORS allows credentials from a reflected origin', 'high', 'Access-Control-Allow-Credentials: true together with an allowed origin equal to the request Origin.', { all: [{ target: 'response.headers', header: 'access-control-allow-credentials', op: 'equals', value: 'true' }, { target: 'request.headers', header: 'origin', op: 'exists' }, { target: 'response.headers', header: 'access-control-allow-origin', op: 'not-equals', value: '*' }] }),
      r('A02', 'Stack trace or debug page in a response', 'medium', 'Framework errors or stack frames sent to the client.', { any: [{ target: 'response.body', op: 'regex', value: '(Traceback \\(most recent|at [\\w.$]+\\([\\w./]+:\\d+\\)|Whitelabel Error Page|DEBUG = True|Exception in thread)' }] }),
      r('A02', 'Directory listing', 'medium', 'An index page listing files.', { any: [{ target: 'response.body', op: 'regex', value: '<title>Index of /' }] }),
      r('A03', 'Script from another origin without integrity', 'low', 'A page loads a third-party script without Subresource Integrity.', { all: [{ target: 'response.headers', header: 'content-type', op: 'contains', value: 'html' }, { target: 'response.body', op: 'regex', value: '<script[^>]{0,200}src="https?://' }, { target: 'response.body', op: 'not-contains', value: 'integrity=' }] }),
      r('A04', 'Session cookie without Secure', 'medium', 'A Set-Cookie for a session or token without the Secure flag.', { all: [{ target: 'response.headers', header: 'set-cookie', op: 'regex', value: '(sess|token|auth|jwt|sid)' }, { target: 'response.headers', header: 'set-cookie', op: 'not-contains', value: 'Secure' }] }),
      r('A04', 'Password sent over plain HTTP', 'high', 'A password field in a request to an http:// URL.', { all: [{ target: 'request.url', op: 'regex', value: '^http://' }, { target: 'request.body', op: 'regex', value: '"?pass(word)?"?\\s*[:=]' }] }),
      r('A05', 'Database or query error in a response', 'high', 'SQL, NoSQL or template errors: input may reach a query unescaped.', { any: [{ target: 'response.body', op: 'regex', value: '(SQLSTATE|SQL syntax|SQLITE_ERROR|ORA-\\d{5}|PG::|MongoServerError|unterminated quoted string|TemplateSyntaxError)' }] }),
      r('A06', 'Client sends a value the server should decide', 'medium', 'Price, role, discount or balance in a request body.', { all: [{ target: 'request.body', op: 'regex', value: '"(price|amount_due|role|is_?admin|discount|balance|total)"\\s*:' }] }),
      r('A07', 'Credential in the URL', 'high', 'A token, key or password in the query string (it ends up in logs and Referer).', { any: [{ target: 'request.url', op: 'regex', value: '[?&](token|access_token|api_?key|password|passwd|secret|session)=' }] }),
      r('A08', 'Serialized object in a request or response', 'medium', 'Java or PHP serialized data: unsafe deserialization is worth a check.', { any: [{ target: 'request.body', op: 'regex', value: '(rO0AB|^O:\\d+:")' }, { target: 'response.body', op: 'regex', value: '(rO0AB|^O:\\d+:")' }] }),
      r('A10', 'Server error (5xx)', 'low', 'The server failed on this input: unexpected conditions are often mishandled.', { all: [{ target: 'response.status', op: 'gt', value: 499 }] }),
    ],
  },
  {
    id: 'owasp-api-2023',
    name: 'OWASP API Security Top 10:2023',
    source: 'https://owasp.org/API-Security/editions/2023/en/0x11-t10/',
    rules: [
      r('API1', 'Object-level access: ID in the path', 'low', 'BOLA candidates: object IDs in API paths that answered 2xx. Compare test users.', { all: [{ target: 'request.path', op: 'regex', value: ID_IN_PATH }, { target: 'response.status', op: 'lt', value: 300 }] }),
      r('API2', 'Token in the query string', 'high', 'Authentication material in the URL.', { any: [{ target: 'request.url', op: 'regex', value: '[?&](token|access_token|jwt|api_?key)=' }] }),
      r('API3', 'Mass assignment candidate', 'medium', 'Writable requests carrying role, owner or privilege fields.', { all: [{ target: 'request.method', op: 'in', value: ['POST', 'PUT', 'PATCH'] }, { target: 'request.body', op: 'regex', value: '"(role|roles|owner_?id|user_?id|is_?admin|permissions|verified)"\\s*:' }] }),
      r('API3', 'Sensitive property in a response', 'medium', 'Password hashes, secrets or internal flags returned by the API.', { any: [{ target: 'response.body', op: 'regex', value: '"(password_?hash|hashed_?password|salt|secret|api_?key|totp_?secret|internal_?notes?)"\\s*:' }] }),
      r('API4', 'Client chooses the page size', 'low', 'limit / page_size / per_page parameters: check for an upper bound.', { any: [{ target: 'request.url', op: 'regex', value: '[?&](limit|page_?size|per_?page|count|size)=\\d{3,}' }] }),
      r('API5', 'Function-level access: admin route', 'medium', 'Admin or internal API paths: call them as an ordinary user.', { any: [{ target: 'request.path', op: 'regex', value: ADMIN_PATH }] }),
      r('API6', 'Sensitive business flow', 'low', 'Checkout, transfer, redeem, invite or sign-up flows: check limits and repeat use.', { any: [{ target: 'request.path', op: 'regex', value: '/(checkout|transfer|withdraw|redeem|coupon|voucher|invite|signup|register|refund)(/|$)' }] }),
      r('API7', 'URL supplied by the client', 'medium', 'Parameters that take a URL (webhook, callback, image, import): server-side request forgery candidates.', { any: [{ target: 'request.body', op: 'regex', value: '"(url|uri|callback|webhook|image_?url|avatar_?url|feed|redirect)"\\s*:\\s*"https?://' }, { target: 'request.url', op: 'regex', value: '[?&](url|uri|callback|webhook|redirect|next|return)=https?' }] }),
      r('API8', 'Missing security headers on API responses', 'info', 'JSON answers without X-Content-Type-Options.', { all: [{ target: 'response.headers', header: 'content-type', op: 'contains', value: 'json' }, { target: 'response.headers', header: 'x-content-type-options', op: 'missing' }] }),
      r('API9', 'Older or test API version', 'low', 'v0, v1, beta, old, test or staging paths beside newer ones: old versions often lack newer checks.', { on: 'new-endpoint', any: [{ target: 'request.path', op: 'regex', value: '/(v0|v1|beta|old|legacy|test|staging|dev)(/|$)' }] }),
    ],
  },
  {
    id: 'secrets',
    name: 'Leaked secrets and keys',
    source: 'Key formats ScopeLace masks (cloud, code hosting, payments, chat, AI providers)',
    rules: [
      r('Secrets', 'Secret or API key in a response', 'high', 'A cloud, code-hosting, payment, chat or AI-provider key was sent to the client (masked before storage; the fingerprint shows where else it appears).', { any: [{ target: 'response.body', op: 'regex', value: '\\[REDACTED:(aws-key|api-key|github-token|gitlab-token|slack-token|npm-token|pypi-token|sendgrid-key|shopify-token|digitalocean-token|square-token|google-oauth)' }] }),
      r('Secrets', 'Private key in a response', 'high', 'A PEM private key was returned.', { any: [{ target: 'response.body', op: 'contains', value: '[REDACTED:private-key' }] }),
      r('Secrets', 'Webhook URL in a response', 'medium', 'Slack or Discord webhook URLs let anyone post to that channel.', { any: [{ target: 'response.body', op: 'contains', value: '[REDACTED:webhook-url' }] }),
      r('Secrets', 'Token issued to the page in HTML or JavaScript', 'medium', 'A JWT or key inside a page or script: check whether it is a public key or a real secret.', { all: [{ target: 'response.headers', header: 'content-type', op: 'regex', value: '(html|javascript)' }, { target: 'response.body', op: 'regex', value: '\\[REDACTED:(jwt|api-key|aws-key)' }] }),
      r('Secrets', 'Source map served', 'low', 'A .map file: original source, comments and sometimes keys.', { any: [{ target: 'request.path', op: 'regex', value: '\\.js\\.map$' }, { target: 'response.headers', header: 'sourcemap', op: 'exists' }] }),
      r('Secrets', 'Environment or config file served', 'high', '.env, .git, config or backup files answered 200.', { all: [{ target: 'request.path', op: 'regex', value: '/(\\.env|\\.git/|config\\.(json|ya?ml|php)|wp-config\\.php|\\.bak$|\\.old$|\\.sql$)' }, { target: 'response.status', op: 'lt', value: 300 }] }),
    ],
  },
  {
    id: 'stack-spring',
    name: 'Java / Spring',
    source: 'Common Spring Boot exposures',
    rules: [
      r('Spring', 'Actuator endpoint', 'high', 'Spring Boot Actuator paths (env, heapdump, mappings) can leak secrets.', { any: [{ target: 'request.path', op: 'regex', value: '/actuator(/|$)' }] }),
      r('Spring', 'Whitelabel error page', 'low', 'Default Spring error page: error handling not customised.', { any: [{ target: 'response.body', op: 'contains', value: 'Whitelabel Error Page' }] }),
    ],
  },
  {
    id: 'stack-php',
    name: 'PHP',
    source: 'Common PHP exposures',
    rules: [
      r('PHP', 'PHP error or warning in output', 'medium', 'Fatal error, Warning or Notice text with file paths.', { any: [{ target: 'response.body', op: 'regex', value: '<b>(Fatal error|Warning|Notice|Parse error)</b>:' }] }),
      r('PHP', 'phpinfo page', 'high', 'phpinfo() output exposes configuration and environment.', { any: [{ target: 'response.body', op: 'contains', value: 'PHP Version' }, { target: 'request.path', op: 'regex', value: 'phpinfo' }] }),
    ],
  },
  {
    id: 'stack-node',
    name: 'Node.js / Express',
    source: 'Common Express exposures',
    rules: [
      r('Node', 'Express default or stack output', 'low', 'X-Powered-By: Express or a Node stack trace.', { any: [{ target: 'response.headers', header: 'x-powered-by', op: 'contains', value: 'Express' }, { target: 'response.body', op: 'regex', value: 'at [\\w.<>]+ \\((/|node:)' }] }),
      r('Node', 'Prototype pollution key in a request', 'medium', '__proto__ or constructor.prototype in request bodies or query strings.', { any: [{ target: 'request.body', op: 'contains', value: '__proto__' }, { target: 'request.url', op: 'regex', value: '(__proto__|constructor\\[prototype\\])' }] }),
    ],
  },
  {
    id: 'stack-python',
    name: 'Python / Django / Flask',
    source: 'Common Django and Flask exposures',
    rules: [
      r('Python', 'Django debug page', 'high', 'DEBUG = True pages list settings and routes.', { any: [{ target: 'response.body', op: 'contains', value: "You're seeing this error because you have" }] }),
      r('Python', 'Werkzeug debugger', 'high', 'The Werkzeug interactive debugger allows code execution.', { any: [{ target: 'response.body', op: 'regex', value: '(Werkzeug Debugger|__debugger__)' }] }),
    ],
  },
  {
    id: 'stack-rails',
    name: 'Ruby on Rails',
    source: 'Common Rails exposures',
    rules: [r('Rails', 'Rails error page or exception', 'medium', 'ActiveRecord or ActionController errors in a response.', { any: [{ target: 'response.body', op: 'regex', value: '(ActiveRecord::|ActionController::|Rails\\.root)' }] })],
  },
  {
    id: 'stack-dotnet',
    name: 'ASP.NET',
    source: 'Common ASP.NET exposures',
    rules: [
      r('.NET', 'ASP.NET error page', 'medium', "\"Server Error in '/' Application\" or a .NET stack trace.", { any: [{ target: 'response.body', op: 'regex', value: "(Server Error in '/' Application|System\\.[A-Za-z]+Exception)" }] }),
      r('.NET', 'Framework version header', 'info', 'X-AspNet-Version or X-AspNetMvc-Version names the version.', { any: [{ target: 'response.headers', header: 'x-aspnet-version', op: 'exists' }, { target: 'response.headers', header: 'x-aspnetmvc-version', op: 'exists' }] }),
    ],
  },
  {
    id: 'stack-graphql',
    name: 'GraphQL',
    source: 'Common GraphQL exposures',
    rules: [
      r('GraphQL', 'Introspection answered', 'medium', 'The schema is readable by anyone who calls it.', { any: [{ target: 'response.body', op: 'contains', value: '"__schema"' }] }),
      r('GraphQL', 'Field suggestions in errors', 'low', '"Did you mean" hints leak field names even with introspection off.', { any: [{ target: 'response.body', op: 'contains', value: 'Did you mean' }] }),
    ],
  },
];

export const RULE_PACKS: RulePack[] = [...BASE_PACKS, ...KNOWN_RULE_PACKS, ...MORE_RULE_PACKS, ...CLOUD_RULE_PACKS];

import { RuleDefinition } from './watch.ts';
import type { PackRule, RulePack } from './packs.ts';

/*
 * Known, publicly reported weaknesses that leave a sign in ordinary
 * traffic: a vulnerable version named in a header or page, or a path that
 * belongs to a known issue answering 2xx. Rated as the public advisories
 * rate the issue (critical / high); a match still means "check the version
 * and patch level by hand", never "confirmed", and never a reason to go
 * further than the program's rules allow.
 */

type Sev = 'info' | 'low' | 'medium' | 'high' | 'critical';
const r = (ref: string, name: string, severity: Sev, description: string, def: unknown): PackRule => ({ ref, name, description, severity, definition: RuleDefinition.parse(def) });
const ok = { target: 'response.status', op: 'lt', value: 300 };
const answered = { target: 'response.status', op: 'lt', value: 500 };
const path = (re: string) => ({ target: 'request.path', op: 'regex', value: re });
const url = (re: string) => ({ target: 'request.url', op: 'regex', value: re });
const body = (re: string) => ({ target: 'response.body', op: 'regex', value: re });
const header = (h: string, re: string) => ({ target: 'response.headers', header: h, op: 'regex', value: re });

export const KNOWN_RULE_PACKS: RulePack[] = [
  {
    id: 'known-devops',
    name: 'Known issues: Atlassian, GitLab, Jenkins, Grafana',
    source: 'Public advisories (NVD, CISA KEV, vendor bulletins)',
    rules: [
      r('CVE-2021-43798', 'Grafana plugin path traversal answered', 'critical', 'A /public/plugins/<id>/../ path answered 2xx: Grafana 8.0–8.3 arbitrary file read. Check the Grafana version.', { all: [url('/public/plugins/[^/]+/(\\.\\.|%2e%2e)'), ok] }),
      r('Jenkins', 'Jenkins script console reachable', 'critical', '/script or /scriptText answered 2xx: Groovy runs on the controller. Check whether it needs a login.', { all: [path('^/(manage/)?script(Text)?$'), ok, header('x-jenkins', '.')] }),
      r('Jenkins', 'Jenkins user list without login', 'medium', '/asynchPeople/ or /people/ answered 2xx with no credentials sent.', { all: [path('^/(asynchPeople|people)/?$'), ok, { target: 'request.headers', header: 'cookie', op: 'missing' }, { target: 'request.headers', header: 'authorization', op: 'missing' }] }),
      r('CVE-2022-26134', 'Confluence version exposed', 'high', 'The page names a Confluence version: compare with CVE-2022-26134 (OGNL, before 7.4.17 / 7.13.7 / 7.14.3 / 7.15.2 / 7.16.4 / 7.17.4 / 7.18.1) and CVE-2023-22515/22518.', { any: [body('ajs-version-number" content="[0-9.]+'), header('x-confluence-request-time', '.')] }),
      r('CVE-2020-14179', 'Jira QueryComponent answered', 'medium', '/secure/QueryComponent!Default.jspa answered 2xx without a login: custom field names leak (Jira before 8.5.8).', { all: [path('/secure/QueryComponent!Default\\.jspa'), ok] }),
      r('Jira', 'Jira user picker without login', 'medium', '/rest/api/2/user/picker answered 2xx with no credentials: user enumeration.', { all: [path('/rest/api/(2|latest)/user/picker'), ok, { target: 'request.headers', header: 'cookie', op: 'missing' }] }),
      r('GitLab', 'GitLab API lists users or projects without login', 'medium', '/api/v4/users or /api/v4/projects answered 2xx with no token or cookie.', { all: [path('^/api/v4/(users|projects)/?$'), ok, { target: 'request.headers', header: 'private-token', op: 'missing' }, { target: 'request.headers', header: 'cookie', op: 'missing' }] }),
      r('GitLab', 'GitLab version exposed', 'info', 'A GitLab version string: compare with recent critical advisories (for example CVE-2023-7028 account takeover, before 16.7.2).', { any: [body('"version"\\s*:\\s*"1[0-9]\\.\\d+\\.\\d+[^"]*"[^}]{0,80}"revision"')] }),
    ],
  },
  {
    id: 'known-edge',
    name: 'Known issues: VPNs, gateways and edge devices',
    source: 'Public advisories (CISA KEV): Citrix, F5, Fortinet, Pulse/Ivanti, Exchange, MOVEit',
    rules: [
      r('CVE-2022-1388', 'F5 BIG-IP iControl REST answered', 'critical', '/mgmt/tm/ answered 2xx: BIG-IP management API reachable (authentication bypass on unpatched 13.x–16.x).', { all: [path('^/mgmt/tm/'), ok] }),
      r('CVE-2019-19781', 'Citrix ADC traversal path answered', 'critical', 'A /vpn/../vpns/ path answered 2xx: Citrix ADC / Gateway directory traversal.', { all: [url('/vpn/(\\.\\.|%2e%2e)'), ok] }),
      r('Citrix', 'NetScaler / Citrix Gateway in front', 'info', 'NSC_ cookies or a Citrix Gateway page: check the build against CVE-2023-4966 (Citrix Bleed) and CVE-2023-3519.', { any: [header('set-cookie', '^NSC_'), body('<title>(Citrix Gateway|NetScaler)')] }),
      r('CVE-2018-13379', 'FortiOS SSL VPN language-file traversal', 'critical', '/remote/fgt_lang with ../ answered 2xx: credential file read on unpatched FortiOS.', { all: [url('/remote/fgt_lang\\?lang=.*(\\.\\.|%2e%2e)'), ok] }),
      r('Fortinet', 'FortiGate SSL VPN in front', 'info', 'A FortiGate SSL VPN login: check the FortiOS version against CVE-2024-21762 and CVE-2023-27997.', { any: [path('^/remote/login'), header('set-cookie', '^SVPNCOOKIE')] }),
      r('CVE-2019-11510', 'Pulse Secure traversal path answered', 'critical', 'A /dana-na/../ path answered 2xx: Pulse Connect Secure arbitrary file read.', { all: [url('/dana-na/(\\.\\.|%2e%2e)'), ok] }),
      r('CVE-2023-35078', 'Ivanti EPMM API answered without login', 'critical', '/mifs/aad/api/v2/ answered 2xx: Ivanti Endpoint Manager Mobile authentication bypass.', { all: [path('/mifs/aad/api/v2/'), ok] }),
      r('Exchange', 'Exchange autodiscover with @ in the path', 'high', 'autodiscover.json?@ style paths are the ProxyShell pattern (CVE-2021-34473); check the Exchange build.', { any: [url('/autodiscover/autodiscover\\.json\\?.*@')] }),
      r('Exchange', 'Exchange version header', 'info', 'X-OWA-Version names the build: compare with ProxyShell / ProxyNotShell fixes.', { any: [header('x-owa-version', '\\d+\\.\\d+')] }),
      r('CVE-2023-34362', 'MOVEit Transfer in front', 'high', 'MOVEit Transfer paths: check the version against CVE-2023-34362 (SQL injection, mass-exploited 2023).', { all: [path('/(moveitisapi/|human\\.aspx|guestaccess\\.aspx)'), answered] }),
    ],
  },
  {
    id: 'known-php-cms',
    name: 'Known issues: PHP, Drupal, WordPress, Laravel, Apache',
    source: 'Public advisories (NVD, CISA KEV, WPScan)',
    rules: [
      r('CVE-2021-41773', 'Apache httpd 2.4.49 or 2.4.50', 'critical', 'Server names Apache/2.4.49 or 2.4.50: path traversal and RCE (CVE-2021-41773 / CVE-2021-42013).', { any: [header('server', 'Apache/2\\.4\\.(49|50)\\b')] }),
      r('CVE-2021-3129', 'Laravel Ignition solution endpoint answered', 'critical', '/_ignition/execute-solution answered: Laravel debug mode with Ignition before 2.5.2 allows RCE.', { all: [path('/_ignition/execute-solution'), answered, { target: 'response.status', op: 'not-equals', value: 404 }] }),
      r('CVE-2017-9841', 'PHPUnit eval-stdin.php reachable', 'critical', 'vendor/phpunit/…/eval-stdin.php answered 2xx: remote code execution.', { all: [path('/vendor/phpunit/phpunit/src/Util/PHP/eval-stdin\\.php'), ok] }),
      r('CVE-2020-25213', 'WordPress File Manager connector reachable', 'critical', 'The wp-file-manager connector answered 2xx: unauthenticated upload in plugin versions before 6.9.', { all: [path('/wp-content/plugins/wp-file-manager/lib/php/connector\\.minimal\\.php'), ok] }),
      r('WordPress', 'Old WordPress core version', 'high', 'The generator tag names WordPress 4.x or 5.0–5.7: many core issues fixed since. Check the exact version.', { any: [body('content="WordPress (4\\.|5\\.[0-7]\\b)')] }),
      r('CVE-2018-7600', 'Drupal 7 or 8.5 and older', 'high', 'X-Generator / generator meta names Drupal 7 or 8: check against Drupalgeddon 2 (CVE-2018-7600) and SA-CORE advisories.', { any: [header('x-generator', 'Drupal [78]\\b'), body('content="Drupal [78]\\b')] }),
      r('Drupal', 'Drupal CHANGELOG.txt served', 'medium', 'CHANGELOG.txt names the exact Drupal version.', { all: [path('/CHANGELOG\\.txt$'), ok, body('Drupal \\d')] }),
      r('PHP', 'End-of-life PHP version', 'medium', 'X-Powered-By names PHP 5.x, 7.x or 8.0: no more security fixes.', { any: [header('x-powered-by', 'PHP/(5|7|8\\.0)\\.')] }),
      r('CVE-2024-4577', 'PHP on Windows (CGI argument injection)', 'high', 'PHP on a Windows server: check against CVE-2024-4577 (fixed in 8.1.29, 8.2.20, 8.3.8).', { all: [header('x-powered-by', 'PHP/8\\.[123]\\.'), { target: 'response.headers', header: 'server', op: 'regex', value: '(Win|IIS)' }] }),
    ],
  },
  {
    id: 'known-java-dotnet',
    name: 'Known issues: Java, Spring, SAP, Telerik',
    source: 'Public advisories (NVD, CISA KEV)',
    rules: [
      r('Spring', 'Actuator heapdump or env answered', 'critical', '/actuator/heapdump or /actuator/env answered 2xx: memory and environment (passwords, keys) are readable.', { all: [path('/actuator/(heapdump|env|configprops|threaddump)$'), ok] }),
      r('Spring', 'Actuator gateway routes answered', 'critical', '/actuator/gateway/routes answered 2xx: Spring Cloud Gateway route injection (CVE-2022-22947) on unpatched versions.', { all: [path('/actuator/gateway/routes'), ok] }),
      r('CVE-2025-31324', 'SAP NetWeaver metadata uploader answered', 'critical', '/developmentserver/metadatauploader answered: SAP Visual Composer unauthenticated upload.', { all: [path('/developmentserver/metadatauploader'), answered, { target: 'response.status', op: 'not-equals', value: 404 }] }),
      r('CVE-2019-18935', 'Telerik RadAsyncUpload handler', 'high', 'Telerik.Web.UI.WebResource.axd?type=rau answered: check the Telerik UI version (deserialization RCE before 2020.1.114).', { all: [url('Telerik\\.Web\\.UI\\.WebResource\\.axd\\?type=rau'), ok] }),
      r('Log4j', 'JNDI lookup string reflected in a response', 'critical', '${jndi: came back in a response: input reaches a logger or template unfiltered; check for Log4Shell (CVE-2021-44228).', { any: [body('\\$\\{jndi:')] }),
      r('Tomcat', 'Tomcat example applications', 'low', '/examples/servlets or /examples/jsp answered 2xx: sample apps left on a production server.', { all: [path('^/examples/(servlets|jsp)'), ok] }),
      r('Java', 'Old Tomcat or Jetty version', 'medium', 'Server or error page names Tomcat 7/8.0 or Jetty 9.2 and older (end of life).', { any: [body('Apache Tomcat/(7|8\\.0)\\.'), header('server', 'Jetty\\(9\\.[0-2]\\.')] }),
    ],
  },
  {
    id: 'known-exposures',
    name: 'Known issues: exposed data stores and source',
    source: 'Common critical exposures',
    rules: [
      r('Git', 'Git repository exposed', 'critical', '/.git/HEAD or /.git/config answered with git content: the source code can be rebuilt.', { all: [path('/\\.git/(HEAD|config)$'), ok, body('(ref: refs/|\\[core\\])')] }),
      r('Env', '.env file with secrets', 'critical', 'A .env file answered with keys such as APP_KEY, DB_PASSWORD or AWS_ (values are masked in ScopeLace).', { all: [path('/\\.env(\\.local|\\.prod|\\.production|\\.dev|\\.backup|\\.bak)?$'), ok, body('(APP_KEY|DB_PASSWORD|AWS_|SECRET|DATABASE_URL)\\s*=')] }),
      r('Elasticsearch', 'Elasticsearch answered without login', 'high', '/_cat/indices, /_search or /_cluster answered 2xx: data readable without credentials.', { all: [path('/(_cat/indices|_search|_cluster/health|_nodes)'), ok, { target: 'request.headers', header: 'authorization', op: 'missing' }] }),
      r('Solr', 'Solr admin API answered', 'high', '/solr/admin/ answered 2xx: core admin without login (and Velocity template RCE, CVE-2019-17558, on old versions).', { all: [path('/solr/admin/(cores|info)'), ok] }),
      r('Registry', 'Docker registry catalog answered', 'high', '/v2/_catalog answered 2xx: image names, and images may be pullable.', { all: [path('^/v2/_catalog$'), ok] }),
      r('Kubernetes', 'Kubernetes secrets or kubelet answered', 'critical', '/api/v1/secrets or kubelet /pods answered 2xx without credentials.', { all: [path('^/(api/v1/secrets|api/v1/namespaces/[^/]{1,80}/secrets|pods|runningpods)/?$'), ok, { target: 'request.headers', header: 'authorization', op: 'missing' }] }),
      r('Backup', 'Backup or dump file served', 'high', 'A .sql, .zip, .tar.gz or .bak file answered 2xx.', { all: [path('\\.(sql|sql\\.gz|zip|tar|tar\\.gz|tgz|bak|7z)$'), ok, { target: 'response.headers', header: 'content-type', op: 'not-contains', value: 'html' }] }),
    ],
  },
];

/** Traffic signals that point at the products above. */
export const KNOWN_SIGNALS: { pack: string; why: string; header?: [string, RegExp]; cookie?: RegExp; path?: RegExp; body?: RegExp }[] = [
  { pack: 'known-devops', why: 'Jenkins header', header: ['x-jenkins', /./] },
  { pack: 'known-devops', why: 'Grafana session cookie', cookie: /^grafana_session$/ },
  { pack: 'known-devops', why: 'GitLab session cookie', cookie: /^_gitlab_session$/ },
  { pack: 'known-devops', why: 'Atlassian headers', header: ['x-arequestid', /./] },
  { pack: 'known-edge', why: 'Citrix NSC_ cookie', cookie: /^NSC_/ },
  { pack: 'known-edge', why: 'F5 BIGipServer cookie', cookie: /^BIGipServer/ },
  { pack: 'known-edge', why: 'FortiGate SSL VPN cookie', cookie: /^SVPNCOOKIE$/ },
  { pack: 'known-edge', why: 'Exchange OWA header', header: ['x-owa-version', /./] },
  { pack: 'known-php-cms', why: 'Apache, PHP, Drupal or WordPress signs', header: ['x-powered-by', /php/i] },
  { pack: 'known-php-cms', why: 'Drupal headers', header: ['x-drupal-cache', /./] },
  { pack: 'known-php-cms', why: 'WordPress paths', path: /^\/wp-(content|json|admin)\// },
  { pack: 'known-php-cms', why: 'Apache in Server', header: ['server', /apache/i] },
  { pack: 'known-java-dotnet', why: 'Java session cookie', cookie: /^JSESSIONID$/i },
  { pack: 'known-java-dotnet', why: 'ASP.NET signs', header: ['x-aspnet-version', /./] },
  { pack: 'known-java-dotnet', why: 'Spring Actuator paths', path: /\/actuator(\/|$)/ },
  { pack: 'known-exposures', why: 'Elasticsearch header', header: ['x-elastic-product', /./] },
];

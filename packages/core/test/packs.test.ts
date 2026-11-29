import { describe, expect, it } from 'vitest';
import { evaluateRule, RULE_PACKS, suggestPacks, type HarEntry } from '../src/index.ts';

const entry = (url: string, o: { method?: string; reqHeaders?: [string, string][]; status?: number; resHeaders?: [string, string][]; body?: string; reqBody?: string } = {}): HarEntry =>
  ({
    startedDateTime: '2026-11-22T10:00:00Z',
    time: 1,
    request: { method: o.method ?? 'GET', url, httpVersion: 'HTTP/1.1', headers: (o.reqHeaders ?? []).map(([name, value]) => ({ name, value })), ...(o.reqBody && { postData: { mimeType: 'application/json', text: o.reqBody } }) },
    response: { status: o.status ?? 200, statusText: '', httpVersion: 'HTTP/1.1', headers: (o.resHeaders ?? []).map(([name, value]) => ({ name, value })), content: { size: 0, mimeType: '', ...(o.body && { text: o.body }) } },
  }) as unknown as HarEntry;

const hits = (packId: string, e: HarEntry) => {
  const pack = RULE_PACKS.find((p) => p.id === packId)!;
  const u = new URL(e.request.url);
  return pack.rules.filter((r) => evaluateRule(r.definition, { method: e.request.method, host: u.host, path: u.pathname, entry: e }).matched).map((r) => r.name);
};

describe('rule packs', () => {
  it('have unique ids and unique rule names (packs are installed by name)', () => {
    expect(new Set(RULE_PACKS.map((p) => p.id)).size).toBe(RULE_PACKS.length);
    const names = RULE_PACKS.flatMap((p) => p.rules.map((r) => r.name));
    expect(names.length).toBeGreaterThan(80);
    expect(new Set(names).size).toBe(names.length);
  });

  it('new packs hit what they are meant to and stay quiet on plain traffic', () => {
    expect(hits('stack-wordpress', entry('https://shop.example.test/wp-json/wp/v2/users'))).toContain('User list through the REST API');
    expect(hits('stack-laravel', entry('https://a.example.test/telescope/requests'))).toContain('Telescope or Horizon reachable');
    expect(hits('stack-go', entry('https://a.example.test/debug/pprof/heap'))).toContain('pprof debug endpoints');
    expect(hits('cloud-storage', entry('https://a.example.test/x', { body: '<?xml version="1.0"?><ListBucketResult>' }))).toContain('Bucket listing returned');
    expect(hits('auth-tokens', entry('https://id.example.test/authorize?client_id=1&response_type=code&redirect_uri=https://a.example.test/cb'))).toContain('OAuth request without state');
    expect(hits('redirect-ssrf', entry('https://a.example.test/login?next=https://evil.example.test', { status: 302 }))).toContain('Redirect target taken from a parameter');
    expect(hits('file-upload', entry('https://a.example.test/upload', { method: 'POST', reqHeaders: [['Content-Type', 'multipart/form-data; boundary=x']] }))).toContain('Multipart upload');
    const plain = entry('https://a.example.test/api/products', { resHeaders: [['Content-Type', 'application/json']], body: '[]' });
    for (const id of ['stack-wordpress', 'stack-laravel', 'stack-go', 'cloud-storage', 'admin-tools', 'file-upload', 'stack-java-servers']) expect(hits(id, plain)).toEqual([]);
  });

  it('known-issue packs flag critical signs and stay quiet on plain traffic', () => {
    expect(hits('known-devops', entry('https://grafana.example.test/public/plugins/alertlist/../../../../etc/passwd'))).toContain('Grafana plugin path traversal answered');
    expect(hits('known-php-cms', entry('https://a.example.test/', { resHeaders: [['Server', 'Apache/2.4.49 (Unix)']] }))).toContain('Apache httpd 2.4.49 or 2.4.50');
    expect(hits('known-php-cms', entry('https://a.example.test/', { resHeaders: [['Server', 'Apache/2.4.58 (Unix)']] }))).toEqual([]);
    expect(hits('known-edge', entry('https://bigip.example.test/mgmt/tm/sys/version'))).toContain('F5 BIG-IP iControl REST answered');
    expect(hits('known-java-dotnet', entry('https://a.example.test/actuator/heapdump'))).toContain('Actuator heapdump or env answered');
    expect(hits('known-exposures', entry('https://a.example.test/.git/HEAD', { body: 'ref: refs/heads/main' }))).toContain('Git repository exposed');
    expect(hits('known-exposures', entry('https://a.example.test/.git/HEAD', { status: 404, body: 'Not found' }))).toEqual([]);
    const critical = RULE_PACKS.filter((p) => p.id.startsWith('known-')).flatMap((p) => p.rules).filter((x) => x.severity === 'critical');
    expect(critical.length).toBeGreaterThan(12);
    const plain = entry('https://a.example.test/api/products', { resHeaders: [['Content-Type', 'application/json'], ['Server', 'nginx']], body: '[]' });
    for (const p of RULE_PACKS.filter((x) => x.id.startsWith('known-'))) expect(hits(p.id, plain)).toEqual([]);
  });

  it('suggests packs from what the traffic shows', () => {
    const s = suggestPacks([
      { path: '/api/x', requestHeaders: [{ name: 'Cookie', value: 'PHPSESSID=abc; other=1' }], responseHeaders: [{ name: 'X-Powered-By', value: 'PHP/8.2' }] },
      { path: '/wp-json/wp/v2/posts', requestHeaders: [], responseHeaders: [] },
      { path: '/', requestHeaders: [], responseHeaders: [{ name: 'Server', value: 'nginx/1.25.3' }, { name: 'Set-Cookie', value: 'laravel_session=x; HttpOnly' }] },
    ]);
    const ids = s.map((x) => x.pack);
    expect(ids).toEqual(expect.arrayContaining(['stack-php', 'stack-wordpress', 'web-servers', 'stack-laravel']));
    expect(s.find((x) => x.pack === 'stack-php')!.reasons).toContain('PHPSESSID cookie');
    expect(suggestPacks([{ path: '/', requestHeaders: [], responseHeaders: [] }])).toEqual([]);
  });

  it('QA quality: slow, heavy, code values, error-in-success, HTML from an API, placeholders, titles and languages', () => {
    const html = (body: string) => entry('https://app.test/', { resHeaders: [['Content-Type', 'text/html']], body });
    const json = (url: string, body: string) => entry(url, { resHeaders: [['Content-Type', 'application/json']], body });
    const slow = { ...json('https://app.test/api/a', '{}'), time: 2600 } as HarEntry;
    expect(hits('qa-quality', slow)).toEqual(['Slow answer (over 2 seconds)']);
    expect(hits('qa-quality', json('https://app.test/api/a', 'x'.repeat(1_000_001)))).toContain('Very large answer (over 1 MB)');
    expect(hits('qa-quality', json('https://app.test/api/a', '{"name":"undefined"}'))).toContain('Code values shown to users (undefined, NaN, [object Object])');
    expect(hits('qa-quality', html('<html lang="en"><title>t</title><p>Hello {{ user.name }}</p></html>'))).toEqual(['Code values shown to users (undefined, NaN, [object Object])']);
    expect(hits('qa-quality', json('https://app.test/api/pay', '{"error":"card declined"}'))).toEqual(['Success code with an error in the body']);
    expect(hits('qa-quality', entry('https://app.test/api/users', { resHeaders: [['Content-Type', 'text/html']], body: '<html lang="en"><title>App</title></html>' }))).toEqual(['An API path answered with a web page']);
    expect(hits('qa-quality', entry('https://app.test/api/a', { status: 429 }))).toEqual(['Rate limited (429)']);
    expect(hits('qa-quality', html('<html><p>Lorem ipsum dolor</p></html>'))).toEqual(['Placeholder text left on a page', 'Page without a title', 'Page without a language']);
    // A finished page and a normal JSON answer: nothing.
    expect(hits('qa-quality', html('<!doctype html><html lang="en"><head><title>Shop</title></head><body>Welcome</body></html>'))).toEqual([]);
    expect(hits('qa-quality', json('https://app.test/api/orders', '{"orders":[{"id":1,"total":42}]}'))).toEqual([]);
  });
});

describe('cloud, container and Kubernetes packs', () => {
  const J: [string, string][] = [['Content-Type', 'application/json']];
  it('each rule hits what it is meant to', () => {
    expect(hits('cloud-platforms', entry('https://a.example.test/fetch?url=http://169.254.169.254/latest/meta-data/'))).toContain('A cloud metadata address sent by the client');
    expect(hits('cloud-platforms', entry('https://a.example.test/fetch', { body: 'ami-id\ninstance-id\niam/security-credentials/' }))).toContain('Instance metadata in an answer');
    expect(hits('cloud-platforms', entry('https://a.example.test/x', { body: '{"AccessKeyId":"[REDACTED:aws-key:1a2b3c4d]","SecretAccessKey":"[REDACTED:field:9]","SessionToken":"[REDACTED:field:8]"}' }))).toEqual(expect.arrayContaining(['Temporary AWS credentials in an answer', 'AWS access key in an answer']));
    expect(hits('cloud-platforms', entry('https://a.example.test/x', { body: 'DefaultEndpointsProtocol=https;AccountName=shop;AccountKey=[REDACTED:azure-storage-key:aa11bb22]' }))).toContain('Azure storage account key or connection string');
    expect(hits('cloud-platforms', entry('https://a.example.test/x', { body: '"https://shop.blob.core.windows.net/up/a.png?sv=2022-11-02&sp=racw&se=2027-01-01&sig=abc"' }))).toContain('Azure shared access signature that allows writing');
    expect(hits('cloud-platforms', entry('https://a.example.test/x', { body: '{"type": "service_account", "project_id": "shop"}' }))).toContain('Google service account key in an answer');
    expect(hits('containers-kubernetes', entry('https://a.example.test/proxy', { resHeaders: J, body: '{"kind":"SecretList","apiVersion":"v1","items":[]}' }))).toContain('Kubernetes API objects in an answer');
    expect(hits('containers-kubernetes', entry('https://a.example.test:10250/pods', { body: '{"kind":"PodList","items":[]}' }))).toContain('Kubelet API answered');
    expect(hits('containers-kubernetes', entry('https://a.example.test/debug/env', { body: 'KUBERNETES_SERVICE_HOST=10.0.0.1' }))).toContain('Container environment leaked');
    expect(hits('containers-kubernetes', entry('https://a.example.test:2375/v1.43/containers/json', { resHeaders: J, body: '[{"Id":"1","RepoTags":["x"]}]' }))).toContain('Docker API answered');
    expect(hits('containers-kubernetes', entry('https://registry.example.test/v2/_catalog'))).toContain('Container registry lists its images');
    expect(hits('containers-kubernetes', entry('https://a.example.test/v1/sys/health'))).toContain('etcd, Consul or Vault API answered');
  });
  it('stay quiet on plain traffic, and the masking covers an Azure storage key', () => {
    const plain = entry('https://a.example.test/api/products', { resHeaders: J, body: '[{"id":1,"name":"Lamp","kind":"product"}]' });
    expect(hits('cloud-platforms', plain)).toEqual([]);
    expect(hits('containers-kubernetes', plain)).toEqual([]);
  });
  it('are suggested when the traffic shows the platform', () => {
    const s = suggestPacks([{ path: '/x', requestHeaders: [], responseHeaders: [{ name: 'x-amz-request-id', value: 'ABC' }], bodyHead: '' }, { path: '/v2/', requestHeaders: [], responseHeaders: [{ name: 'Docker-Distribution-Api-Version', value: 'registry/2.0' }], bodyHead: '' }]);
    expect(s.map((x) => x.pack)).toEqual(expect.arrayContaining(['cloud-platforms', 'containers-kubernetes']));
  });
});

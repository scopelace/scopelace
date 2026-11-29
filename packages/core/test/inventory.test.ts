import { describe, expect, it } from 'vitest';
import { endpointOf, paramNames, templatePath, type HarEntry } from '../src/index.ts';

describe('templatePath', () => {
  it.each([
    ['/', '/'],
    ['/api/orders/1001', '/api/orders/{id}'],
    ['/api/orders/1001/items/7', '/api/orders/{id}/items/{id}'],
    ['/files/42.json', '/files/{id}.json'],
    ['/u/3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90', '/u/{uuid}'],
    ['/reports/2026-11-19', '/reports/{date}'],
    ['/objects/5f4dcc3b5aa765d61d8327deb882cf99', '/objects/{hex}'],
    ['/reset/aB3dE5fG7hJ9kL1mN3pQ5', '/reset/{token}'],
    ['/reset/[REDACTED:jwt:ab12cd34]', '/reset/{redacted}'],
    ['/api/products', '/api/products'],
    ['/api/v2/users/', '/api/v2/users/'],
    ['/blog/my-first-post-about-security', '/blog/my-first-post-about-security'],
    ['/api/users/u-201', '/api/users/{id}'],
    ['/v1/customers/cus_9s6XKzkNRiz8i3', '/v1/customers/{id}'],
    ['/api/workspaces/ws-101/tasks/5001', '/api/workspaces/{id}/tasks/{id}'],
    ['/api-v2/status', '/api-v2/status'],
    ['/docs/how-to', '/docs/how-to'],
    ['/app/sso_login', '/app/sso_login'],
  ])('%s -> %s', (path, expected) => {
    expect(templatePath(path)).toBe(expected);
  });
});

describe('endpointOf', () => {
  it('groups two orders into one endpoint and keeps a non-default port', () => {
    expect(endpointOf('get', 'https://api.shoplab.test/api/orders/1001')).toEqual({
      method: 'GET',
      host: 'api.shoplab.test',
      pathTemplate: '/api/orders/{id}',
    });
    expect(endpointOf('GET', 'https://api.shoplab.test:8443/x').host).toBe('api.shoplab.test:8443');
  });
});

describe('paramNames', () => {
  const entry = (url: string, postData?: { mimeType: string; text: string }) =>
    ({ request: { method: 'POST', url, headers: [], ...(postData && { postData }) } }) as unknown as HarEntry;

  it('lists query and nested JSON body names', () => {
    expect(
      paramNames(
        entry('https://a.test/x?page=1&sort=asc&page=2', {
          mimeType: 'application/json',
          text: '{"user":{"id":1,"roles":[{"name":"a"}]},"code":"X"}',
        }),
      ),
    ).toEqual({ query: ['page', 'sort'], body: ['code', 'user', 'user.id', 'user.roles', 'user.roles[].name'] });
  });

  it('lists form field names', () => {
    expect(
      paramNames(entry('https://a.test/login', { mimeType: 'application/x-www-form-urlencoded', text: 'u=a&p=b' })).body,
    ).toEqual(['p', 'u']);
  });
});

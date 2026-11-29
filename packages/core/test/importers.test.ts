import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { UnsafeXmlError, parseBurpXml, parseCurl, parseOpenApi, parsePostman, surfaceKey } from '../src/index.ts';

const b64 = (s: string) => Buffer.from(s).toString('base64');
const burp = `<?xml version="1.0"?>
<items burpVersion="2026.1" exportTime="Thu Nov 20 10:00:00 UTC 2026">
  <item>
    <time>Thu Nov 20 10:00:00 UTC 2026</time>
    <url><![CDATA[https://api.shoplab.test/api/orders/1001]]></url>
    <host ip="">api.shoplab.test</host><port>443</port><protocol>https</protocol><method><![CDATA[GET]]></method>
    <path><![CDATA[/api/orders/1001]]></path>
    <request base64="true"><![CDATA[${b64('GET /api/orders/1001 HTTP/1.1\r\nHost: api.shoplab.test\r\n\r\n')}]]></request>
    <status>200</status>
    <response base64="true"><![CDATA[${b64('HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{"id":1001}')}]]></response>
  </item>
</items>`;

describe('Burp XML', () => {
  it('reads items into HAR entries', () => {
    const [e] = parseBurpXml(burp);
    expect(e!.request.url).toBe('https://api.shoplab.test/api/orders/1001');
    expect(e!.response.content.text).toBe('{"id":1001}');
  });

  it('refuses XXE payloads before reading anything', () => {
    const xxe = `<?xml version="1.0"?><!DOCTYPE items [<!ENTITY x SYSTEM "file:///etc/passwd">]>${burp.split('?>')[1]}`;
    expect(() => parseBurpXml(xxe)).toThrow(UnsafeXmlError);
  });
});

describe('declared surface', () => {
  it('reads OpenAPI YAML with servers and path parameters', () => {
    const d = parseOpenApi(readFileSync(new URL('../../../examples/declared/shoplab-openapi.yaml', import.meta.url), 'utf8'));
    expect(d.map((x) => `${x.method} ${x.host}${x.pathTemplate}`)).toContain('GET api.shoplab.test/api/orders/{orderId}');
    expect(d).toHaveLength(5);
  });

  it('reads Swagger 2 JSON with basePath', () => {
    const d = parseOpenApi(JSON.stringify({ swagger: '2.0', host: 'api.shoplab.test', basePath: '/v1', paths: { '/users/{id}': { delete: {} } } }));
    expect(d[0]).toMatchObject({ method: 'DELETE', host: 'api.shoplab.test', pathTemplate: '/v1/users/{id}' });
  });

  it('reads nested Postman folders and variables', () => {
    const pm = { info: { _postman_id: 'x', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' }, item: [{ name: 'Orders', item: [{ name: 'Get order', request: { method: 'GET', url: { raw: '{{baseUrl}}/api/orders/:id', path: ['api', 'orders', ':id'] } } }] }] };
    const [d] = parsePostman(JSON.stringify(pm));
    expect(d).toMatchObject({ method: 'GET', host: null, pathTemplate: '/api/orders/:id', summary: 'Get order' });
  });

  it('reads copied curl commands', () => {
    const d = parseCurl(`curl 'https://api.shoplab.test/api/cart/coupon' \\\n  -H 'Authorization: Bearer FAKE' \\\n  --data-raw '{"code":"WELCOME10"}'\ncurl -X DELETE "https://api.shoplab.test/api/cart"`);
    expect(d.map((x) => `${x.method} ${x.pathTemplate}`)).toEqual(['POST /api/cart/coupon', 'DELETE /api/cart']);
  });

  it('compares templates from different sources', () => {
    expect(surfaceKey('get', '/api/orders/{orderId}')).toBe(surfaceKey('GET', '/api/orders/{id}'));
    expect(surfaceKey('GET', '/api/orders/:id')).toBe(surfaceKey('GET', '/api/orders/{{id}}'));
    expect(surfaceKey('GET', '/api/')).toBe('GET /api');
  });
});

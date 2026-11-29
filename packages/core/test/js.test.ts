import { describe, expect, it } from 'vitest';
import { analyzeJs, bundleName, isJavaScript, routeChanges } from '../src/index.ts';

const bundle = `
  const api = "https://api.example.test/v2";
  axios.post("/api/orders/" + id, body);
  fetch(\`/api/users/\${user.id}/invoices?page=2\`);
  http.delete('/api/admin/users/:userId');
  fetch("/internal/flags", { headers: h, method: "PUT" });
  const logo = "/static/logo.png"; const page = "/about"; const x = "//cdn.example.test/a.js";
  const k = "[REDACTED:api-key:1a2b3c4d]";
  if (user.isAdmin) showDebug();
  //# source${'MappingURL'}=main.3f2a.js.map
`;

describe('analyzeJs', () => {
  it('finds API paths with their method, other hosts, masked secrets, source map and keywords', () => {
    const r = analyzeJs(bundle);
    const ep = (p: string) => r.endpoints.find((e) => e.path === p);
    expect(ep('/api/orders/')?.method).toBe('POST');
    expect(ep('/api/users/{id}/invoices')).toMatchObject({ method: 'GET', host: null });
    expect(ep('/api/admin/users/{userId}')?.method).toBe('DELETE');
    expect(ep('/internal/flags')?.method).toBe('PUT');
    expect(ep('/v2')).toMatchObject({ host: 'api.example.test' });
    expect(r.endpoints.some((e) => e.path.includes('logo') || e.path === '/about')).toBe(false);
    expect(r.hosts).toContain('api.example.test');
    expect(r.secrets).toEqual(['[REDACTED:api-key:1a2b3c4d]']);
    expect(r.sourceMap).toBe('main.3f2a.js.map');
    expect(r.keywords).toEqual(expect.arrayContaining(['admin', 'isadmin', 'internal']));
  });

  it('knows JavaScript by type or name', () => {
    expect(isJavaScript('https://a.test/app.js?v=1', '')).toBe(true);
    expect(isJavaScript('https://a.test/x', 'application/javascript; charset=utf-8')).toBe(true);
    expect(isJavaScript('https://a.test/x.json', 'application/json')).toBe(false);
  });
});

describe('WebSocket frames', () => {
  const base = { startedDateTime: '2026-01-01T00:00:00Z', time: 0, request: { method: 'GET', url: 'wss://a.example.test/ws', headers: [] }, response: { status: 101, headers: [], content: {} } };
  it('normalises, caps and keeps binary frames as a size', async () => {
    const { capWebSocket, isWebSocket, wsMessages, WS_MAX_MESSAGES } = await import('../src/index.ts');
    const many = Array.from({ length: WS_MAX_MESSAGES + 5 }, (_, i) => ({ type: i % 2 ? 'receive' : 'send', time: i, opcode: 1, data: `m${i}` }));
    const e = capWebSocket({ ...base, _webSocketMessages: [{ type: 'send', time: 1, opcode: 2, data: 'AAAA' }, { type: 'x', time: 'bad', data: 'y'.repeat(70_000) }, ...many] } as never);
    const m = wsMessages(e);
    expect(m).toHaveLength(WS_MAX_MESSAGES);
    expect(m[0]).toMatchObject({ type: 'send', opcode: 2, data: '[binary frame, 3 bytes]' });
    expect(m[1]!.type).toBe('receive');
    expect(m[1]!.data.endsWith('…[truncated]')).toBe(true);
    expect((e as { _webSocketDropped?: number })._webSocketDropped).toBe(7);
    expect(isWebSocket(e)).toBe(true);
    expect(isWebSocket({ ...base, request: { ...base.request, url: 'https://a.example.test/' }, response: { ...base.response, status: 200 } } as never)).toBe(false);
  });
});

describe('script versions', () => {
  it('gives every build of one bundle the same name, and keeps different scripts apart', () => {
    expect(bundleName('https://a.test/static/js/main.3f9a1c2b.js')).toBe(bundleName('https://a.test/static/js/main.8b2d4e11.js'));
    expect(bundleName('https://a.test/assets/app-BkX9z1Qe.js')).toBe(bundleName('https://a.test/assets/app-Cq7Lm2Pw.js'));
    expect(bundleName('https://a.test/js/vendor.js?v=12')).toBe('a.test/js/vendor.js');
    expect(bundleName('https://a.test/_next/static/abcdef0123456789/pages/index.js')).toBe('a.test/_next/static/*/pages/index.js');
    // Plain words are not hashes.
    expect(bundleName('https://a.test/js/settings-panel.js')).toBe('a.test/js/settings-panel.js');
    expect(bundleName('https://a.test/js/jquery-min.js')).not.toBe(bundleName('https://a.test/js/jquery-max.js'));
    expect(bundleName('https://a.test/js/main.js')).not.toBe(bundleName('https://b.test/js/main.js'));
  });

  it('lists the routes a new version added and dropped', () => {
    const before = [{ method: 'GET', path: '/api/me', host: null }, { method: 'POST', path: '/api/old', host: null }];
    const after = [{ method: 'GET', path: '/api/me', host: null }, { method: 'DELETE', path: '/api/admin/users/{id}', host: null }];
    const c = routeChanges(before, after);
    expect(c.added.map((e) => e.path)).toEqual(['/api/admin/users/{id}']);
    expect(c.removed.map((e) => e.path)).toEqual(['/api/old']);
  });
});

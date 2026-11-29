import assert from 'node:assert/strict';
import { test } from 'node:test';
import { harOf, inScope, parsePatterns } from '../scope.js';

test('sends only listed hosts, minus exclusions, never ScopeLace itself', () => {
  const inc = parsePatterns('shop.example.com, *.api.example.com 127.0.0.1:4200');
  const exc = parsePatterns('shop.example.com/payments/');
  assert.equal(inScope('https://shop.example.com/cart', inc, exc), true);
  assert.equal(inScope('https://shop.example.com/payments/charge', inc, exc), false);
  assert.equal(inScope('https://v2.api.example.com/x', inc), true);
  assert.equal(inScope('https://api.example.com/x', inc), true);
  assert.equal(inScope('https://evil-api.example.com/x', inc), false);
  assert.equal(inScope('https://ads.tracker.net/p', inc), false);
  assert.equal(inScope('http://127.0.0.1:4200/api/me', inc), true);
  assert.equal(inScope('http://127.0.0.1:4300/api/me', inc), false);
  assert.equal(inScope('http://127.0.0.1:8765/api/health', parsePatterns('127.0.0.1:8765'), [], 'http://127.0.0.1:8765'), false);
  assert.equal(inScope('chrome-extension://abc/panel.html', parsePatterns('abc')), false);
  assert.equal(inScope('not a url', inc), false);
});

test('builds a HAR batch', () => {
  assert.deepEqual(harOf([{ a: 1 }], '1.0').log.creator, { name: 'ScopeLace Recorder', version: '1.0' });
});

test('the manifest is a valid MV3 DevTools extension for Chrome and Firefox', async () => {
  const { readFileSync, existsSync } = await import('node:fs');
  const dir = new URL('..', import.meta.url);
  const m = JSON.parse(readFileSync(new URL('manifest.json', dir), 'utf8'));
  assert.equal(m.manifest_version, 3);
  assert.equal(m.devtools_page, 'devtools.html');
  assert.deepEqual(m.host_permissions, ['http://127.0.0.1/*', 'http://localhost/*']);
  assert.deepEqual(m.permissions, ['storage']);
  assert.ok(m.browser_specific_settings.gecko.id);
  for (const f of ['devtools.html', 'devtools.js', 'panel.html', 'panel.js', 'scope.js', ...Object.values(m.icons)]) assert.ok(existsSync(new URL(f, dir)), f);
});

test('noise kinds: static files, telemetry and preflights, never scripts or pages', async () => {
  const { noiseKind } = await import('../scope.js');
  const e = (url, method = 'GET', mime = '', reqHeaders = []) => ({ request: { url, method, headers: reqHeaders }, response: { headers: [], content: { mimeType: mime } } });
  assert.equal(noiseKind(e('https://shop.example.com/logo.png')), 'static');
  assert.equal(noiseKind(e('https://shop.example.com/x', 'GET', 'font/woff2')), 'static');
  assert.equal(noiseKind(e('https://shop.example.com/app.js', 'GET', 'application/javascript')), null);
  assert.equal(noiseKind(e('https://shop.example.com/img.png', 'GET', 'application/json')), null);
  assert.equal(noiseKind(e('https://shop.example.com/avatar.png', 'POST')), null);
  assert.equal(noiseKind(e('https://www.google-analytics.com/g/collect', 'POST')), 'telemetry');
  assert.equal(noiseKind(e('https://shop.example.com/cdn-cgi/rum', 'POST')), 'telemetry');
  assert.equal(noiseKind(e('https://shop.example.com/api/cart', 'OPTIONS', '', [{ name: 'Access-Control-Request-Method', value: 'POST' }])), 'preflight');
  assert.equal(noiseKind(e('https://shop.example.com/api/cart', 'OPTIONS')), null);
});

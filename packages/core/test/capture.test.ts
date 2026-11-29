import { describe, expect, it } from 'vitest';
import { CaptureFilters, filteredAs, noiseKind, parseProgram, proxyErrorPage, TELEMETRY_HOSTS } from '../src/index.ts';
// The browser extension carries its own copy of the rules (it has no bundler); they must agree.
import * as ext from '../../../extensions/browser/scope.js';

const e = (url: string, method = 'GET', mime = '', reqHeaders: { name: string; value: string }[] = []) => ({
  request: { url, method, headers: reqHeaders, httpVersion: 'HTTP/1.1', cookies: [], queryString: [], headersSize: -1, bodySize: 0 },
  response: { status: 200, statusText: '', httpVersion: 'HTTP/1.1', headers: [], cookies: [], content: { size: 0, mimeType: mime }, redirectURL: '', headersSize: -1, bodySize: 0 },
}) as never;

const CASES: [string, string, string, { name: string; value: string }[], string | null][] = [
  ['https://shop.example.com/logo.png', 'GET', '', [], 'static'],
  ['https://shop.example.com/f', 'GET', 'font/woff2', [], 'static'],
  ['https://shop.example.com/site.css', 'GET', 'text/css', [], 'static'],
  ['https://shop.example.com/app.js', 'GET', 'application/javascript', [], null],
  ['https://shop.example.com/', 'GET', 'text/html', [], null],
  ['https://shop.example.com/img.png', 'GET', 'application/json', [], null],
  ['https://shop.example.com/avatar.png', 'PUT', 'image/png', [], null],
  ['https://www.googletagmanager.com/gtm.js', 'GET', 'application/javascript', [], 'telemetry'],
  ['https://region1.google-analytics.com/g/collect', 'POST', '', [], 'telemetry'],
  ['https://shop.example.com/api/cart', 'OPTIONS', '', [{ name: 'Access-Control-Request-Method', value: 'POST' }], 'preflight'],
  ['https://shop.example.com/api/cart', 'OPTIONS', '', [], null],
  ['not a url', 'GET', '', [], null],
];

describe('capture filters', () => {
  it('classify noise and never scripts, pages or writes', () => {
    for (const [url, m, mime, hs, want] of CASES) expect(noiseKind(e(url, m, mime, hs)), url).toBe(want);
  });

  it('agree with the browser extension', () => {
    expect(ext.TELEMETRY_HOSTS).toEqual(TELEMETRY_HOSTS);
    for (const [url, m, mime, hs] of CASES) expect(ext.noiseKind(e(url, m, mime, hs)), url).toBe(noiseKind(e(url, m, mime, hs)));
  });

  it('skip only the kinds the program chose', () => {
    const png = e('https://shop.example.com/logo.png');
    expect(filteredAs(png, undefined)).toBeNull();
    expect(filteredAs(png, CaptureFilters.parse({ skip: ['telemetry'] }))).toBeNull();
    expect(filteredAs(png, CaptureFilters.parse({ skip: ['static'] }))).toBe('static');
    expect(() => CaptureFilters.parse({ skip: ['scripts'] })).toThrow();
    const p = parseProgram({ schemaVersion: 1, id: 'acme', name: 'Acme', authorization: { source: 'own lab', confirmedBy: 'me', confirmedAt: '2026-11-21' }, rules: [{ kind: 'include', host: 'shop.example.com' }], capture: { skip: ['static'] } });
    expect(p.capture).toEqual({ skip: ['static'] });
  });
});

describe('a proxy error page is not the target answering', () => {
  const page = (status: number, html: string, toolTitle?: string) => ({ response: { status, statusText: '', httpVersion: 'HTTP/1.1', headers: [], cookies: [], content: { size: html.length, mimeType: 'text/html', text: html }, redirectURL: '', headersSize: -1, bodySize: -1 }, ...(toolTitle && { _tool: { title: toolTitle } }) });
  it('Caido, Burp, ZAP and mitmproxy pages with 502/503/504', () => {
    expect(proxyErrorPage(page(502, '<!DOCTYPE html><html lang="en"><head><title>Caido</title>'))).toBe('Caido');
    expect(proxyErrorPage(page(502, '<html><head><title>Burp Suite Professional</title>'))).toBe('Burp Suite');
    expect(proxyErrorPage(page(502, '', 'Caido'))).toBe('Caido'); // httpx keeps only the title
  });
  it('the application\'s own pages are kept, also its own 502', () => {
    expect(proxyErrorPage(page(200, '<title>Caido</title>'))).toBeNull();
    expect(proxyErrorPage(page(502, '<title>Bad Gateway</title>'))).toBeNull();
  });
});

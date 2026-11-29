import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HarEntry } from '../src/har/schema.ts';
import { looksLikeFfuf, looksLikeHttpx, looksLikeNuclei, parseFeroxbuster, parseFfuf, parseHttpx, parseKatana, parseNuclei, parseZap } from '../src/adapters/tools.ts';
import { TOOL_READERS } from '../src/adapters/tool-readers.ts';

const dir = join(import.meta.dirname, '..', '..', '..', 'examples', 'tool-results');
const read = (f: string) => readFileSync(join(dir, f), 'utf8');

describe('tool result readers', () => {
  it('detects each format, and only that format', () => {
    const files = {
      nuclei: read('shoplab-nuclei.jsonl'),
      httpx: read('shoplab-httpx.jsonl'),
      ffuf: read('shoplab-ffuf.json'),
      katana: read('shoplab-katana.jsonl'),
      feroxbuster: read('shoplab-feroxbuster.jsonl'),
      zap: read('shoplab-zap.json'),
    };
    for (const [tool, text] of Object.entries(files)) {
      expect(TOOL_READERS.filter((r) => r.detect(text)).map((r) => r.id)).toEqual([tool]);
    }
    expect(looksLikeNuclei('{"log":{"entries":[]}}')).toBe(false);
    expect(looksLikeHttpx('not json')).toBe(false);
    expect(looksLikeFfuf('[]')).toBe(false);
  });

  it('reads nuclei: the raw exchange when present, and one finding per match', () => {
    const r = parseNuclei(read('shoplab-nuclei.jsonl'));
    expect(r.entries).toHaveLength(3);
    for (const e of r.entries) expect(() => HarEntry.parse(e)).not.toThrow();
    expect(r.entries[0]!.request.url).toBe('https://api.shoplab.test/api/products?category=books');
    expect(r.entries[0]!.response.status).toBe(200);
    expect(r.findings.map((f) => [f.ruleId, f.severity])).toEqual([
      ['cors-wildcard-origin', 'low'],
      ['http-missing-security-headers', 'info'],
      ['exposed-admin-login', 'info'],
    ]);
    expect(r.findings[0]!.evidence).toContain('matcher: wildcard');
  });

  it('never keeps the tool command line or config, which can hold tokens', () => {
    const all = JSON.stringify([parseNuclei(read('shoplab-nuclei.jsonl')).findings, parseFfuf(read('shoplab-ffuf.json')), parseHttpx(read('shoplab-httpx.jsonl'))]);
    expect(all).not.toContain('FAKE-EXAMPLE-FFUF-TOKEN');
    expect(all).not.toContain('curl -H');
    expect(all).not.toContain('commandline');
  });

  it('reads httpx and ffuf as observed URLs with their status', () => {
    const h = parseHttpx(read('shoplab-httpx.jsonl'));
    expect(h.entries.map((e) => [e.request.url, e.response.status])).toEqual([
      ['https://shop.shoplab.test/', 200],
      ['https://api.shoplab.test/api/health', 200],
      ['https://cdn.thirdparty.test/', 403],
    ]);
    const f = parseFfuf(read('shoplab-ffuf.json'));
    expect(f.entries.map((e) => `${e.request.method} ${e.request.url} ${e.response.status}`)).toEqual([
      'GET https://api.shoplab.test/api/orders 401',
      'GET https://api.shoplab.test/api/cart 401',
      'GET https://api.shoplab.test/api/payments/ 404',
    ]);
    for (const e of [...h.entries, ...f.entries]) expect(() => HarEntry.parse(e)).not.toThrow();
  });

  it('skips lines that are not http(s) URLs and rejects broken JSON lines', () => {
    expect(parseHttpx('{"url":"javascript:alert(1)","status_code":200}\n{"url":"file:///etc/passwd","status_code":200}').entries).toHaveLength(0);
    expect(() => parseHttpx('{"url":"https://a.test","status_code":200}\n{oops')).toThrow(/line 2/);
  });

  it('reads katana crawls, using the raw exchange when katana kept it', () => {
    const k = parseKatana(read('shoplab-katana.jsonl'));
    expect(k.entries.map((e) => [e.request.url, e.response.status])).toEqual([
      ['https://shop.shoplab.test/app.js', 200],
      ['https://api.shoplab.test/api/products?page=2', 200],
    ]);
    expect(k.entries[1]!.request.headers.some((h) => h.name === 'Cookie')).toBe(true);
    for (const e of k.entries) expect(() => HarEntry.parse(e)).not.toThrow();
  });

  it('reads feroxbuster responses and skips its configuration and statistics lines', () => {
    const f = parseFeroxbuster(read('shoplab-feroxbuster.jsonl'));
    expect(f.entries.map((e) => `${e.response.status} ${e.request.url}`)).toEqual(['401 https://api.shoplab.test/api/orders', '200 https://api.shoplab.test/api/coupons']);
    expect(JSON.stringify(f)).not.toContain('FAKE-EXAMPLE-FEROX-TOKEN');
  });

  it('reads ZAP alerts as findings with ZAP risk mapped to severity', () => {
    const z = parseZap(read('shoplab-zap.json'));
    expect(z.findings.map((f) => [f.ruleId, f.severity, f.url])).toEqual([
      ['10021', 'low', 'https://api.shoplab.test/api/products?category=books'],
      ['40012', 'high', 'https://api.shoplab.test/api/search?q=test'],
    ]);
    expect(z.findings[0]!.description).toBe('The Anti-MIME-Sniffing header was not set. Synthetic example.');
    expect(z.findings[1]!.evidence).toEqual(['parameter: q', 'evidence: <b>test</b>', 'CWE-79']);
    expect(z.entries).toHaveLength(2);
  });
});

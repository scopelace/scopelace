import { describe, expect, it } from 'vitest';
import { compareEvidence, type HarEntry, pocBlock, pocMarkdown } from '../src/index.ts';

const entry = (o: { url: string; method?: string; auth?: string; status: number; body: string; reqBody?: string }): HarEntry => ({
  startedDateTime: '2026-11-21T10:00:00Z',
  time: 3,
  request: {
    method: o.method ?? 'GET', url: o.url, httpVersion: 'HTTP/1.1', cookies: [], queryString: [], headersSize: -1, bodySize: 0,
    headers: [{ name: ':authority', value: 'x' }, { name: 'Host', value: 'ignored' }, { name: 'Accept', value: 'application/json' }, ...(o.auth ? [{ name: 'Authorization', value: o.auth }] : []), { name: 'sec-ch-ua', value: 'noise' }],
    ...(o.reqBody && { postData: { mimeType: 'application/json', text: o.reqBody } }),
  },
  response: { status: o.status, statusText: o.status === 200 ? 'OK' : 'Forbidden', httpVersion: 'HTTP/1.1', cookies: [], redirectURL: '', headersSize: -1, bodySize: 0, headers: [{ name: 'Content-Type', value: 'application/json' }, { name: 'Date', value: 'today' }], content: { size: o.body.length, mimeType: 'application/json', text: o.body } },
}) as unknown as HarEntry;

const baseline = entry({ url: 'https://api.lab.test/api/orders/1001', auth: 'Bearer [REDACTED:jwt:aaaa1111]', status: 200, body: '{"id":1001,"owner":"alice","total":12}' });
const proof = entry({ url: 'https://api.lab.test/api/orders/1001', auth: 'Bearer [REDACTED:jwt:bbbb2222]', status: 200, body: '{"id":1001,"owner":"alice","total":12}' });

describe('proof of concept', () => {
  it('renders the request as raw HTTP without pseudo, hop-by-hop or browser noise headers', () => {
    const b = pocBlock({ role: 'proof', caption: 'B reads A', identity: 'User B', entry: proof });
    expect(b.request.split('\n')).toEqual(['GET /api/orders/1001 HTTP/1.1', 'Host: api.lab.test', 'Accept: application/json', 'Authorization: Bearer [REDACTED:jwt:bbbb2222]']);
    expect(b.response).toContain('HTTP/1.1 200 OK\nContent-Type: application/json\n\n{\n  "id": 1001');
    expect(b.response).not.toContain('Date');
    expect(b.curl).toBe("curl -i -X GET 'https://api.lab.test/api/orders/1001' \\\n  -H 'Accept: application/json' \\\n  -H 'Authorization: Bearer [REDACTED:jwt:bbbb2222]'");
  });

  it('quotes single quotes in curl and trims long bodies', () => {
    const e = entry({ url: "https://api.lab.test/api/x?q=it's", method: 'POST', status: 200, body: 'x'.repeat(5000), reqBody: '{"name":"O\'Brien"}' });
    const b = pocBlock({ role: 'proof', caption: null, identity: null, entry: e });
    expect(b.curl).toContain("'https://api.lab.test/api/x?q=it'\\''s'");
    expect(b.curl).toContain(`--data-raw '{"name":"O'\\''Brien"}'`);
    expect(b.response).toContain('(2000 more characters)');
  });

  it('compares baseline and proof by status, size and top-level fields', () => {
    expect(compareEvidence(baseline, proof)).toEqual(['Both answered 200.', 'Same body size (38 characters).', 'Same value in both: id, owner, total.']);
    const denied = entry({ url: 'https://api.lab.test/api/orders/1001', status: 403, body: '{"error":"forbidden"}' });
    expect(compareEvidence(denied, proof)).toEqual([
      'Status: 403 for the baseline, 200 for the proof.',
      'Body size: 21 → 38 characters.',
      'Only in the baseline: error.',
      'Only in the proof: id, owner, total.',
    ]);
  });

  it('writes Markdown with both requests, the comparison and a curl to reproduce the proof', () => {
    const blocks = [pocBlock({ role: 'baseline', caption: null, identity: 'User A', entry: baseline }), pocBlock({ role: 'proof', caption: 'B reads A', identity: 'User B', entry: proof })];
    const md = pocMarkdown(blocks, compareEvidence(baseline, proof)).join('\n');
    expect(md).toContain('*1. Baseline as User A*');
    expect(md).toContain('*2. Proof as User B*: B reads A');
    expect(md).toContain('- Same value in both: id, owner, total.');
    expect(md).toContain("```sh\ncurl -i -X GET 'https://api.lab.test/api/orders/1001'");
    expect(md).toContain('bbbb2222');
    expect(pocMarkdown([], [])).toEqual([]);
  });
});

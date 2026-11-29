import { describe, expect, it } from 'vitest';
import { diffLines, foldSame, proofComparison, proofSvg, sharedFields, xml, type HarEntry } from '../src/index.ts';

const entry = (o: { url?: string; cookie?: string; status?: number; body?: unknown; method?: string }): HarEntry => ({
  startedDateTime: '2026-11-19T10:00:00.000Z',
  time: 5,
  request: {
    method: o.method ?? 'GET',
    url: o.url ?? 'https://api.shoplab.test/api/orders/1002',
    httpVersion: 'HTTP/1.1',
    headers: [{ name: 'Cookie', value: o.cookie ?? 'session=[REDACTED:cookie:aaaa1111]' }, { name: 'Accept', value: 'application/json' }],
    queryString: [],
  },
  response: {
    status: o.status ?? 200,
    statusText: 'OK',
    httpVersion: 'HTTP/1.1',
    headers: [{ name: 'Content-Type', value: 'application/json' }],
    content: { size: 0, mimeType: 'application/json', text: JSON.stringify(o.body ?? { id: 1002, owner: 'alice', email: '[REDACTED:email:bbbb2222]', total: 42 }) },
  },
} as HarEntry);

describe('proof view: line diff', () => {
  it('marks same, changed, removed and added lines', () => {
    const rows = diffLines(['a', 'b', 'c', 'd'], ['a', 'B', 'c', 'e', 'f']);
    expect(rows.map((r) => r.kind)).toEqual(['same', 'changed', 'same', 'changed', 'added']);
    expect(rows[1]).toEqual({ kind: 'changed', left: 'b', right: 'B' });
    expect(rows[4]).toEqual({ kind: 'added', left: null, right: 'f' });
  });

  it('folds long identical runs but keeps the first line and context around changes', () => {
    const a = Array.from({ length: 20 }, (_, i) => `line ${i}`);
    const b = [...a];
    b[15] = 'changed';
    const rows = foldSame(diffLines(a, b));
    expect(rows[0]).toMatchObject({ kind: 'same', left: 'line 0' });
    expect(rows[1]).toMatchObject({ kind: 'skipped', count: 12 });
    expect(rows.find((r) => r.kind === 'changed')).toMatchObject({ left: 'line 15', right: 'changed' });
    expect(rows.at(-1)).toMatchObject({ kind: 'skipped' });
  });
});

describe('proof view: comparison', () => {
  const baseline = { identity: 'alice', caption: 'her own order', entry: entry({}) };
  const proof = { identity: 'bob', caption: null, entry: entry({ cookie: 'session=[REDACTED:cookie:cccc3333]' }) };

  it('says what the captures show, with the shared fields, in one sentence', () => {
    const c = proofComparison(baseline, proof);
    expect(c.summary).toBe("bob's request got 200 with the same id, owner, email, total as alice's.");
    expect(c.changes.map((x) => x.kind)).toEqual(['auth']);
    expect(c.request.some((r) => r.kind === 'changed' && r.right?.includes('cccc3333'))).toBe(true);
    expect(c.response.every((r) => r.kind === 'same' || r.kind === 'skipped')).toBe(true);
    expect(c.baseline).toMatchObject({ identity: 'alice', status: 200, caption: 'her own order' });
    expect(c.steps).toEqual([
      'Signed in as alice, send GET /api/orders/1002. The server answers 200 (her own order).',
      'Signed in as bob, send the same request with one change: cookie: session=[REDACTED:cookie:aaaa1111] → session=[REDACTED:cookie:cccc3333]. The server answers 200.',
      "Compare the two responses: bob's request got 200 with the same id, owner, email, total as alice's.",
    ]);
  });

  it('writes the steps for one user changing an ID in the path', () => {
    const c = proofComparison(
      { identity: 'alice', caption: null, entry: entry({ url: 'https://api.shoplab.test/api/orders/1001' }) },
      { identity: 'alice', caption: null, entry: entry({ url: 'https://api.shoplab.test/api/orders/1002', body: { id: 1002, owner: 'bob' } }) },
    );
    expect(c.steps[0]).toBe('Signed in as alice, send GET /api/orders/1001. The server answers 200.');
    expect(c.steps[1]).toBe('Send the same request with one change: Path segment 1001 → 1002. The server answers 200.');
  });

  it('describes a refused proof plainly, without claiming a finding', () => {
    const c = proofComparison(baseline, { identity: 'bob', caption: null, entry: entry({ status: 403, body: { error: 'forbidden' } }) });
    expect(c.summary).toBe("bob's request got 403; alice's baseline got 200.");
    expect(c.facts[0]).toBe('Status: 200 for the baseline, 403 for the proof.');
  });

  it('ignores empty values and arrays when looking for shared fields', () => {
    expect(sharedFields(entry({ body: { a: '', b: null, c: 1 } }), entry({ body: { a: '', b: null, c: 1 } }))).toEqual(['c']);
    expect(sharedFields(entry({ body: [1] }), entry({ body: [1] }))).toEqual([]);
  });
});

describe('proof view: image', () => {
  it('is a self-contained SVG that keeps captured text as text', () => {
    const evil = entry({ body: { note: '</text><script>alert(1)</script><image href="https://evil.test/x.png"/>' } });
    const c = proofComparison({ identity: 'alice<b>', caption: null, entry: entry({}) }, { identity: 'bob', caption: null, entry: evil });
    const svg = proofSvg(c, 'IDOR <on> orders & "invoices"');
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    // Only the elements the image draws itself; anything captured is escaped text.
    expect(new Set([...svg.matchAll(/<\/?([A-Za-z][\w:-]*)/g)].map((m) => m[1]))).toEqual(new Set(['svg', 'rect', 'line', 'text']));
    expect(svg).not.toMatch(/ (href|xlink:href|on\w+)="/i);
    expect(svg).toContain('&lt;/text&gt;&lt;script&gt;');
    expect(svg).toContain('IDOR &lt;on&gt; orders &amp; &quot;invoices&quot;');
    expect(svg).toContain('as alice&lt;b&gt;');
    expect(svg).toContain('[REDACTED:email:bbbb2222]'); // masked values stay masked
  });

  it('drops control characters an XML parser would reject', () => {
    expect(xml('a\u0000b\u001bc\td')).toBe('abc\td');
  });
});

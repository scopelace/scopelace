import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { looksLikeInteractsh, oastPayloads, oastTag, parseInteractsh, tagOf } from '../src/index.ts';

describe('out-of-band callbacks', () => {
  it('makes short stable tags that callbacks carry back', () => {
    const t = oastTag('p1', 'ep1', 'query url');
    expect(t).toMatch(/^sl[a-z2-7]{6}$/);
    expect(oastTag('p1', 'ep1', 'query url')).toBe(t);
    expect(oastTag('p1', 'ep1', 'query next')).not.toBe(t);
    expect(tagOf(`${t}.cnq2v0aexample0000000000000000000`)).toBe(t);
    expect(tagOf('cnq2v0aexample0000000000000000000')).toBeNull();
    expect(oastPayloads(t, 'https://abc.oast.example/')[0]!.value).toBe(`${t}.abc.oast.example`);
  });

  it('reads the interactsh sample: DNS medium, HTTP high, no target host', () => {
    const text = readFileSync(new URL('../../../examples/tool-results/shoplab-interactsh.jsonl', import.meta.url), 'utf8');
    expect(looksLikeInteractsh(text)).toBe(true);
    const r = parseInteractsh(text);
    expect(r.leads!.map((l) => `${l.ruleId} ${l.severity}`)).toEqual(['oast-dns medium', 'oast-http high']);
    expect(r.leads![1]!).toMatchObject({ kind: 'callback', target: null, location: 'slabcdef.cnq2v0aexample0000000000000000000' });
  });
});

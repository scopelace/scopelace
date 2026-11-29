import { describe, expect, it } from 'vitest';
import type { HostRow } from '../src/lib/api';
import { buildHostTree, hostsUnder } from '../src/lib/host-tree';

const h = (host: string, domain: string): HostRow => ({ host, domain, inScope: true, endpoints: 0, requests: 0, ports: [], stack: [], tls: [], sources: [], leads: 0, alive: 'http' });

describe('buildHostTree', () => {
  it('nests subdomains under their parent and folds empty steps', () => {
    const [g] = buildHostTree([
      h('shop.test', 'shop.test'),
      h('api.shop.test', 'shop.test'),
      h('eu.shop.test', 'shop.test'),
      h('api.eu.shop.test', 'shop.test'),
      h('cdn.eu.shop.test', 'shop.test'),
      h('a.b.c.shop.test', 'shop.test'),
    ]);
    expect(g!.root.host?.host).toBe('shop.test');
    expect(g!.root.count).toBe(6);
    expect(g!.root.children.map((c) => c.label)).toEqual(['a.b.c', 'api', 'eu']);
    const eu = g!.root.children.find((c) => c.label === 'eu')!;
    expect(eu.host?.host).toBe('eu.shop.test');
    expect(eu.children.map((c) => c.name)).toEqual(['api.eu.shop.test', 'cdn.eu.shop.test']);
    expect(hostsUnder(eu)).toHaveLength(3);
  });

  it('keeps a group that is not a host when it holds several', () => {
    const [g] = buildHostTree([h('a.dev.shop.test', 'shop.test'), h('b.dev.shop.test', 'shop.test')]);
    const dev = g!.root.children[0]!;
    expect(dev.name).toBe('dev.shop.test');
    expect(dev.host).toBeUndefined();
    expect(dev.count).toBe(2);
    expect(g!.root.host).toBeUndefined();
  });

  it('one group per root domain', () => {
    expect(buildHostTree([h('a.x.test', 'x.test'), h('y.test', 'y.test')]).map((g) => g.domain)).toEqual(['x.test', 'y.test']);
  });
});

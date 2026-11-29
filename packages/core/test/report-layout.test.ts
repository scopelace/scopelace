import { describe, expect, it } from 'vitest';
import { parseBurpXml, pocBlock, pocMarkdown, reportHtml } from '../src/index.ts';

describe('report layout', () => {
  it('adds a cover, contents with links, page breaks and a footer that cannot break out of CSS', () => {
    const html = reportHtml('# T\n\n## One\n\ntext\n\n## Two\n', { title: 'T', generatedBy: 'x', figures: [], layout: { cover: { title: 'Report <b>', lines: ['Shop'] }, contents: true, pageBreaks: true, footer: 'Shop"}</style><script>x\\' } });
    expect(html).toContain('<section class="cover"><h1>Report &lt;b&gt;</h1><p>Shop</p></section>');
    expect(html).toContain('<li><a href="#s1">One</a></li><li><a href="#s2">Two</a></li>');
    expect(html).toContain('<h2 id="s2">Two</h2>');
    expect(html).not.toContain('</style><script>');
    expect(html).toMatch(/@bottom-left\{content:"Shop\\22 \}\\3c \/style\\3e \\3c script\\3e x\\5c "/);
    expect(reportHtml('## A', { title: 'T', generatedBy: 'x', figures: [] })).not.toContain('class="cover"');
  });

  it('carries the note written on a Burp item into the proof of concept', () => {
    const xml = `<items burpVersion="2025.1"><item><time>Tue Nov 25 10:00:00 UTC 2026</time><host>shop.shoplab.test</host><port>443</port><protocol>https</protocol><request base64="false"><![CDATA[GET /api/orders/2 HTTP/1.1\r\nHost: shop.shoplab.test\r\n\r\n]]></request><response base64="false"><![CDATA[HTTP/1.1 200 OK\r\n\r\n{}]]></response><comment>Bob reads Alice's order</comment></item></items>`;
    const [entry] = parseBurpXml(xml);
    expect(entry!['comment']).toBe("Bob reads Alice's order");
    const b = pocBlock({ role: 'proof', caption: null, identity: 'bob', entry: entry! });
    expect(b.note).toBe("Bob reads Alice's order");
    expect(pocMarkdown([b], [])).toContain("Proxy note: Bob reads Alice's order");
  });
});

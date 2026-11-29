import { describe, expect, it } from 'vitest';
import { markdownToHtml, reportHtml } from '../src/index.ts';

describe('HTML report', () => {
  it('renders the report Markdown: headings, lists, code, tables, inline marks', () => {
    const html = markdownToHtml('# Title\n\nSome **bold** and `code` and _soft_.\n\n1. one\n2. two\n\n```http\nGET / HTTP/1.1\n```\n\n| Phase | Item |\n| --- | --- |\n| Recon | Hosts \\| ports |');
    expect(html).toContain('<h1>Title</h1>');
    expect(html).toContain('<p>Some <strong>bold</strong> and <code>code</code> and <em>soft</em>.</p>');
    expect(html).toContain('<ol><li>one</li><li>two</li></ol>');
    expect(html).toContain('<pre><code>GET / HTTP/1.1</code></pre>');
    expect(html).toContain('<td>Hosts | ports</td>');
  });

  it('keeps captured text as text: no markup, scripts or links get through', () => {
    const html = reportHtml('## <img src=x onerror=alert(1)>\n\n`<script>alert(2)</script>`\n\n```\n</code></pre><script>alert(3)</script>\n```', { title: '<b>t</b>', generatedBy: 'x', figures: [{ finding: '<i>f</i>', name: '"><script>', mime: 'image/png', base64: 'iVBORw0KGgo=' }] });
    const body = html.slice(html.indexOf('<body>'));
    // Only the tags the converter writes; captured text is escaped.
    const tags = new Set([...body.matchAll(/<\/?([a-z][a-z0-9]*)/g)].map((m) => m[1]));
    expect([...tags].every((t) => ['html', 'body', 'main', 'h2', 'h3', 'p', 'code', 'pre', 'figure', 'img', 'figcaption'].includes(t!))).toBe(true);
    expect(body).not.toMatch(/<script|<img src=x/);
    expect(body).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(body).toContain('<img src="data:image/png;base64,iVBORw0KGgo=" alt="&quot;&gt;&lt;script&gt;">');
    expect(html).toContain("default-src 'none'; img-src data:");
    expect(html).toContain('<title>&lt;b&gt;t&lt;/b&gt;</title>');
  });

  it('embeds only real images, grouped by finding', () => {
    const html = reportHtml('# R', { title: 'R', generatedBy: 'x', figures: [
      { finding: 'IDOR', name: 'proof.png', mime: 'image/png', base64: 'AAAA' },
      { finding: 'IDOR', name: 'notes.txt', mime: 'text/plain', base64: 'AAAA' },
      { finding: 'XSS', name: 'evil.svg', mime: 'image/svg+xml', base64: 'AAAA' },
      { finding: 'XSS', name: 'bad.png', mime: 'image/png', base64: 'AA"><script>' },
    ] });
    expect(html.match(/<figure>/g)).toHaveLength(1);
    expect(html).toContain('<h2 id="s1">Figures</h2>\n<h3>IDOR</h3>');
    expect(html).not.toContain('evil.svg');
  });
});

/*
 * The report as one self-contained HTML file, for readers who do not run
 * ScopeLace (managers, the developers fixing it). Built from the report's
 * Markdown (your edited version when there is one) with every character
 * escaped: no scripts, no external requests, images embedded, a content
 * security policy that forbids anything else.
 */

export interface ReportFigure {
  /** The finding the image belongs to. */
  finding: string;
  name: string;
  mime: string;
  base64: string;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const IMAGE = /^image\/(png|jpeg|webp|gif)$/;

/** Inline Markdown: `code`, **bold**, _italic_ / *italic*. Escapes first, so captured text stays text. */
function inline(s: string): string {
  let out = '';
  let last = 0;
  for (const m of s.matchAll(/(`[^`]+`|\*\*[^*]+\*\*|_[^_\s][^_]*_|\*[^*\s][^*]*\*)/g)) {
    out += esc(s.slice(last, m.index));
    const t = m[0];
    if (t.startsWith('`')) out += `<code>${esc(t.slice(1, -1))}</code>`;
    else if (t.startsWith('**')) out += `<strong>${inline(t.slice(2, -2))}</strong>`;
    else out += `<em>${inline(t.slice(1, -1))}</em>`;
    last = m.index! + t.length;
  }
  return out + esc(s.slice(last));
}

const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));

export function markdownToHtml(md: string): string {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.startsWith('```')) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.startsWith('```')) code.push(lines[i++]!);
      i++;
      out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      out.push(`<h${h[1]!.length}>${inline(h[2]!)}</h${h[1]!.length}>`);
      i++;
      continue;
    }
    if (/^\s*\|/.test(line) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1]!)) {
      const head = cells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|/.test(lines[i]!)) rows.push(cells(lines[i++]!));
      out.push(`<table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i]!)) items.push(lines[i++]!.replace(/^\s*([-*]|\d+\.)\s+/, ''));
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}>${items.map((x) => `<li>${inline(x)}</li>`).join('')}</${tag}>`);
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !/^(#{1,4}\s|```|\s*([-*]|\d+\.)\s|\s*\|)/.test(lines[i]!)) para.push(lines[i++]!);
    out.push(`<p>${para.map(inline).join('<br>')}</p>`);
  }
  return out.join('\n');
}

const CSS = `
:root{color-scheme:light;--ink:#111827;--dim:#4b5563;--line:#e5e7eb;--raised:#f3f4f6;--accent:#4f46e5}
*{box-sizing:border-box}body{margin:0;background:#fff;color:var(--ink);font:15px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:56rem;margin:0 auto;padding:2.5rem 1.25rem 4rem}
h1{font-size:1.8rem;line-height:1.25;margin:0 0 .5rem}h2{font-size:1.3rem;margin:2.2rem 0 .6rem;padding-top:1rem;border-top:1px solid var(--line)}h3{font-size:1.1rem;margin:1.6rem 0 .4rem}h4{font-size:1rem;margin:1.2rem 0 .3rem}
p,li{color:var(--ink)}code{font:13px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:var(--raised);padding:.05rem .3rem;border-radius:4px}
pre{background:var(--raised);border:1px solid var(--line);border-radius:8px;padding:.8rem;overflow:auto;white-space:pre-wrap;word-break:break-all}pre code{background:none;padding:0;font-size:12px}
table{border-collapse:collapse;width:100%;font-size:13px;margin:.6rem 0}th,td{border:1px solid var(--line);padding:.35rem .5rem;text-align:left;vertical-align:top}th{background:var(--raised)}
figure{margin:1rem 0;break-inside:avoid}figure img{max-width:100%;border:1px solid var(--line);border-radius:6px}figcaption{color:var(--dim);font-size:12px}
.meta{color:var(--dim);font-size:13px}
.cover{min-height:70vh;display:flex;flex-direction:column;justify-content:center;border-bottom:1px solid var(--line);margin-bottom:2rem}.cover h1{font-size:2.2rem}.cover p{color:var(--dim);margin:.2rem 0}
.toc{margin:0 0 2rem}.toc ol{padding-left:1.4rem}.toc a{color:var(--accent);text-decoration:none}.toc-title{border-top:0;padding-top:0}
@media screen{.paged h2:not(.toc-title)::before{content:"New page when printed";display:block;margin:0 0 1rem;padding-top:.3rem;border-top:2px dashed #c7d2fe;color:#6366f1;font:500 11px system-ui,sans-serif;letter-spacing:.04em;text-transform:uppercase}.paged h2{border-top:0}.cover{border-bottom:2px dashed #c7d2fe}}
@media print{main{padding:0;max-width:none}h2{break-before:auto;break-after:avoid}h3{break-after:avoid}pre,figure,tr{break-inside:avoid}.cover{min-height:auto;height:240mm;border:0;break-after:page;margin:0}.toc{break-after:page}.paged h2:not(.toc-title){break-before:page;border-top:0;padding-top:0}a{color:inherit}}
`;

export interface ReportLayout {
  /** A first page with the title, the lines below it (program, version, date) and nothing else. */
  cover?: { title: string; lines: string[] };
  /** A table of contents from the main sections, with links. */
  contents?: boolean;
  /** Each main section starts on a new page when printed; shown as a marker on screen. */
  pageBreaks?: boolean;
  /** Printed at the bottom of every page, next to the page number. */
  footer?: string;
}

/** A CSS string literal: no quote, backslash or markup can break out of it. */
const cssString = (s: string) => `"${s.slice(0, 200).replace(/[\\"\n\r<>]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `)}"`;

/** One self-contained page: the report, then a figures appendix with the images embedded. */
export function reportHtml(md: string, opts: { title: string; generatedBy: string; figures: ReportFigure[]; layout?: ReportLayout }): string {
  const figs = opts.figures.filter((f) => IMAGE.test(f.mime) && /^[A-Za-z0-9+/=]+$/.test(f.base64));
  const byFinding = new Map<string, ReportFigure[]>();
  for (const f of figs) byFinding.set(f.finding, [...(byFinding.get(f.finding) ?? []), f]);
  const appendix = figs.length
    ? `<h2>Figures</h2>\n${[...byFinding].map(([finding, list]) => `<h3>${esc(finding)}</h3>\n${list.map((f) => `<figure><img src="data:${f.mime};base64,${f.base64}" alt="${esc(f.name)}"><figcaption>${esc(f.name)}</figcaption></figure>`).join('\n')}`).join('\n')}`
    : '';
  const layout = opts.layout ?? {};
  // Number the main sections so the contents can link to them.
  const heads: string[] = [];
  const body = `${markdownToHtml(md)}\n${appendix}`.replace(/<h2>([\s\S]*?)<\/h2>/g, (_, inner: string) => {
    heads.push(inner);
    return `<h2 id="s${heads.length}">${inner}</h2>`;
  });
  const cover = layout.cover ? `<section class="cover"><h1>${esc(layout.cover.title)}</h1>${layout.cover.lines.map((l) => `<p>${esc(l)}</p>`).join('')}</section>` : '';
  const contents = layout.contents && heads.length ? `<nav class="toc"><h2 class="toc-title">Contents</h2><ol>${heads.map((h, i) => `<li><a href="#s${i + 1}">${h}</a></li>`).join('')}</ol></nav>` : '';
  const page = `@page{size:A4;margin:18mm 16mm 20mm;@bottom-right{content:"Page " counter(page) " of " counter(pages);font:9pt system-ui,sans-serif;color:#6b7280}${layout.footer ? `@bottom-left{content:${cssString(layout.footer)};font:9pt system-ui,sans-serif;color:#6b7280}` : ''}}${layout.cover ? '@page:first{@bottom-right{content:none}@bottom-left{content:none}}' : ''}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<meta name="referrer" content="no-referrer">
<title>${esc(opts.title)}</title>
<style>${CSS}${page}</style>
</head>
<body>
<main class="${layout.pageBreaks ? 'paged' : ''}">
${cover}
${contents}
${body}
<p class="meta">${esc(opts.generatedBy)}</p>
</main>
</body>
</html>
`;
}

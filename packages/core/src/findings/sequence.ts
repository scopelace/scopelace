import type { PocBlock } from './poc.ts';

/*
 * Who asked for what and what came back, one line per captured request of a
 * finding's proof. Plain text, so it reads the same in Markdown, HTML and PDF.
 * Built only from the captured blocks: no line without a request behind it.
 */
export function sequenceMarkdown(blocks: PocBlock[]): string[] {
  if (!blocks.length) return [];
  const rows = blocks.map((b) => {
    const [method = '', target = ''] = (b.request.split('\n', 1)[0] ?? '').split(' ');
    return { who: `${b.identity ?? 'no named user'} (${b.role})`, what: `${method} ${target.replace(/^https?:\/\/[^/]+/, '')}`.replace(/`/g, "'"), status: b.status || 'no response' };
  });
  const width = (k: 'who' | 'what') => Math.max(...rows.map((r) => r[k].length));
  const [a, b] = [width('who'), width('what')];
  return ['**Sequence** (from the captured requests)', '', '```text', ...rows.map((r) => `${r.who.padEnd(a)}  --  ${r.what.padEnd(b)}  -->  ${r.status}`), '```', ''];
}

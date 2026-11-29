import { Fragment, type ReactNode } from 'react';
import { RedactedText } from './redacted-text';

/*
 * A small Markdown preview for reports: headings, paragraphs, lists, code
 * blocks, inline code, bold and italics. It builds React elements only (no
 * HTML string is ever inserted), so pasted text cannot inject markup.
 */

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`]+`|\*\*[^*]+\*\*|_[^_]+_|\*[^*]+\*)/g;
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push(<RedactedText key={`${key}-t${i++}`} text={text.slice(last, m.index)} />);
    const t = m[0];
    if (t.startsWith('`')) out.push(<code key={`${key}-c${i++}`} className="rounded bg-raised px-1 font-mono text-[0.9em] text-ink"><RedactedText text={t.slice(1, -1)} /></code>);
    else if (t.startsWith('**')) out.push(<strong key={`${key}-b${i++}`} className="text-ink">{inline(t.slice(2, -2), `${key}-b${i}`)}</strong>);
    else out.push(<em key={`${key}-i${i++}`}>{inline(t.slice(1, -1), `${key}-i${i}`)}</em>);
    last = m.index! + t.length;
  }
  if (last < text.length) out.push(<RedactedText key={`${key}-t${i}`} text={text.slice(last)} />);
  return out;
}

export function MarkdownView({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let k = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.startsWith('```')) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.startsWith('```')) code.push(lines[i++]!);
      i++;
      blocks.push(<pre key={k++} className="my-2 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-line bg-raised p-2.5 font-mono text-[11px] text-dim"><RedactedText text={code.join('\n')} /></pre>);
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      const size = ['text-lg', 'text-base', 'text-sm', 'text-sm'][h[1]!.length - 1];
      blocks.push(<div key={k++} className={`mt-3 mb-1 font-semibold text-ink ${size}`}>{inline(h[2]!, `h${k}`)}</div>);
      i++;
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i]!)) items.push(lines[i++]!.replace(/^\s*([-*]|\d+\.)\s+/, ''));
      const List = ordered ? 'ol' : 'ul';
      blocks.push(<List key={k++} className={`my-1 ml-5 space-y-0.5 ${ordered ? 'list-decimal' : 'list-disc'}`}>{items.map((it, j) => <li key={j}>{inline(it, `l${k}-${j}`)}</li>)}</List>);
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !/^(#{1,4}\s|```|\s*([-*]|\d+\.)\s)/.test(lines[i]!)) para.push(lines[i++]!);
    blocks.push(<p key={k++} className="my-1.5">{para.map((p, j) => <Fragment key={j}>{j > 0 && <br />}{inline(p, `p${k}-${j}`)}</Fragment>)}</p>);
  }
  return <div className="text-sm leading-relaxed text-dim">{blocks}</div>;
}

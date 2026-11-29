/*
 * Markdown editing on a plain text area: each function takes the text and
 * the selection and returns the new text and selection. No DOM here, so
 * every behaviour is tested on its own.
 */

export interface Edit {
  text: string;
  start: number;
  end: number;
}

const lineStart = (t: string, i: number) => t.lastIndexOf('\n', i - 1) + 1;
const lineEnd = (t: string, i: number) => {
  const n = t.indexOf('\n', i);
  return n === -1 ? t.length : n;
};

/** Bold, italic, inline code: wraps the selection, or unwraps it when already wrapped. */
export function wrap(e: Edit, mark: string, placeholder = 'text'): Edit {
  const { text, start, end } = e;
  const before = text.slice(start - mark.length, start);
  const after = text.slice(end, end + mark.length);
  if (before === mark && after === mark) {
    return { text: text.slice(0, start - mark.length) + text.slice(start, end) + text.slice(end + mark.length), start: start - mark.length, end: end - mark.length };
  }
  const inner = text.slice(start, end) || placeholder;
  const out = text.slice(0, start) + mark + inner + mark + text.slice(end);
  return { text: out, start: start + mark.length, end: start + mark.length + inner.length };
}

const LIST = /^(\s*)([-*]|\d+\.)\s+/;

/**
 * Puts a prefix on every selected line ("- ", "1. ", "> ", "## "), or takes it
 * off when every line already has it. Numbered lists count up.
 */
export function prefixLines(e: Edit, kind: 'bullet' | 'number' | 'quote' | 'h2' | 'h3'): Edit {
  const { text } = e;
  const s = lineStart(text, e.start);
  const en = lineEnd(text, e.end);
  const lines = text.slice(s, en).split('\n');
  const want = (i: number) => ({ bullet: '- ', number: `${i + 1}. `, quote: '> ', h2: '## ', h3: '### ' })[kind];
  const has = (l: string) => (kind === 'bullet' ? /^\s*[-*]\s/.test(l) : kind === 'number' ? /^\s*\d+\.\s/.test(l) : kind === 'quote' ? l.startsWith('> ') : kind === 'h2' ? l.startsWith('## ') : l.startsWith('### '));
  const all = lines.every((l) => !l.trim() || has(l));
  const strip = (l: string) => l.replace(/^(\s*)([-*]|\d+\.)\s+/, '$1').replace(/^(> |#{1,6} )/, '');
  const next = lines.map((l, i) => (!l.trim() && lines.length > 1 ? l : all ? strip(l) : want(i) + strip(l)));
  const block = next.join('\n');
  return { text: text.slice(0, s) + block + text.slice(en), start: s, end: s + block.length };
}

/** Puts a block on its own lines at the cursor (a table, a code block, a finding section). */
export function insertBlock(e: Edit, block: string): Edit {
  const { text, end } = e;
  const before = text.slice(0, end);
  const after = text.slice(end);
  const lead = !before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const trail = !after || after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  const out = before + lead + block + trail + after;
  const at = before.length + lead.length + block.length;
  return { text: out, start: at, end: at };
}

/** A link around the selection: [text](url), with the url selected to type over. */
export function link(e: Edit): Edit {
  const label = e.text.slice(e.start, e.end) || 'link text';
  const url = 'https://';
  const out = `${e.text.slice(0, e.start)}[${label}](${url})${e.text.slice(e.end)}`;
  const at = e.start + label.length + 3;
  return { text: out, start: at, end: at + url.length };
}

/**
 * Enter inside a list: the next line gets the next marker. Enter on an empty
 * item ends the list. null when the cursor is not in a list item.
 */
export function continueList(e: Edit): Edit | null {
  if (e.start !== e.end) return null;
  const { text, start } = e;
  const s = lineStart(text, start);
  const line = text.slice(s, lineEnd(text, start));
  const m = LIST.exec(line);
  if (!m) return null;
  if (line.slice(m[0].length).trim() === '') {
    // An empty item: end the list.
    const out = text.slice(0, s) + text.slice(s + line.length);
    return { text: out, start: s, end: s };
  }
  const num = /^\d+/.exec(m[2]!);
  const marker = num ? `${Number(num[0]) + 1}.` : m[2]!;
  const insert = `\n${m[1]}${marker} `;
  const out = text.slice(0, start) + insert + text.slice(start);
  return { text: out, start: start + insert.length, end: start + insert.length };
}

/** Tab / Shift+Tab on list lines: indent or outdent by two spaces. null outside lists. */
export function indent(e: Edit, out: boolean): Edit | null {
  const { text } = e;
  const s = lineStart(text, e.start);
  const en = lineEnd(text, e.end);
  const lines = text.slice(s, en).split('\n');
  if (!lines.every((l) => LIST.test(l) || !l.trim())) return null;
  const next = lines.map((l) => (out ? l.replace(/^ {1,2}/, '') : l.trim() ? `  ${l}` : l));
  const block = next.join('\n');
  const delta = next[0]!.length - lines[0]!.length;
  return { text: text.slice(0, s) + block + text.slice(en), start: Math.max(s, e.start + delta), end: s + block.length - (en - e.end) };
}

export interface Heading {
  level: number;
  title: string;
  /** Character offset of the heading line. */
  at: number;
}

/** The headings of a Markdown text (outside code blocks). */
export function outline(text: string): Heading[] {
  const out: Heading[] = [];
  let inCode = false;
  let at = 0;
  for (const line of text.split('\n')) {
    if (line.startsWith('```')) inCode = !inCode;
    const h = !inCode && /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) out.push({ level: h[1]!.length, title: h[2]!.trim(), at });
    at += line.length + 1;
  }
  return out;
}

/**
 * Moves the section starting at heading `index` (down to the next heading of
 * the same or a higher level) up or down past its neighbour of the same level.
 */
export function moveSection(text: string, index: number, dir: -1 | 1): string {
  const hs = outline(text);
  const h = hs[index];
  if (!h) return text;
  const endOf = (i: number) => {
    const lvl = hs[i]!.level;
    const nxt = hs.slice(i + 1).find((x) => x.level <= lvl);
    return nxt ? nxt.at : text.length;
  };
  const sibling = (from: number, step: number) => {
    for (let i = from + step; i >= 0 && i < hs.length; i += step) {
      if (hs[i]!.level < h.level) return -1;
      if (hs[i]!.level === h.level) return i;
    }
    return -1;
  };
  const other = sibling(index, dir);
  if (other === -1) return text;
  const [a, b] = dir === -1 ? [other, index] : [index, other];
  let first = text.slice(hs[a]!.at, hs[b]!.at);
  let second = text.slice(hs[b]!.at, endOf(b));
  // The last section may lack a final newline: swap it with the other one's.
  if (!second.endsWith('\n')) {
    second += '\n';
    first = first.replace(/\n$/, '');
  }
  return text.slice(0, hs[a]!.at) + second + first + text.slice(endOf(b));
}

/** Line diff for the history view: same, added (only in the newer) or removed. */
export function lineDiff(older: string, newer: string): { kind: 'same' | 'added' | 'removed'; text: string }[] {
  const a = older.split('\n').slice(0, 2000);
  const b = newer.split('\n').slice(0, 2000);
  const n = a.length;
  const m = b.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const out: { kind: 'same' | 'added' | 'removed'; text: string }[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      out.push({ kind: 'same', text: a[i]! });
      i++;
      j++;
    } else if (j < m && (i >= n || lcs[i]![j + 1]! >= lcs[i + 1]![j]!)) out.push({ kind: 'added', text: b[j++]! });
    else out.push({ kind: 'removed', text: a[i++]! });
  }
  return out;
}

export const TABLE_TEMPLATE = '| Column | Column |\n| --- | --- |\n| Value | Value |';
export const IMPACT_TEMPLATE = '## Impact\n\n- **Who is affected:** \n- **What an attacker can do:** \n- **Data or money at risk:** \n- **Scale:** ';

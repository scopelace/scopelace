import { describe, expect, it } from 'vitest';
import { continueList, indent, insertBlock, lineDiff, link, moveSection, outline, prefixLines, wrap } from '../src/lib/md-edit';

const at = (text: string, start: number, end = start) => ({ text, start, end });

describe('markdown editing', () => {
  it('wraps and unwraps bold, with a placeholder when nothing is selected', () => {
    expect(wrap(at('make this bold', 5, 9), '**')).toEqual({ text: 'make **this** bold', start: 7, end: 11 });
    expect(wrap(at('make **this** bold', 7, 11), '**')).toEqual({ text: 'make this bold', start: 5, end: 9 });
    expect(wrap(at('x ', 2), '_')).toEqual({ text: 'x _text_', start: 3, end: 7 });
  });

  it('turns lines into bullets and numbered lists, and back', () => {
    expect(prefixLines(at('one\ntwo', 0, 7), 'bullet').text).toBe('- one\n- two');
    expect(prefixLines(at('- one\n- two', 0, 11), 'bullet').text).toBe('one\ntwo');
    expect(prefixLines(at('one\ntwo\nthree', 0, 13), 'number').text).toBe('1. one\n2. two\n3. three');
    expect(prefixLines(at('- one', 0, 5), 'number').text).toBe('1. one');
    expect(prefixLines(at('Title', 2), 'h2').text).toBe('## Title');
  });

  it('continues a list on Enter, and ends it on an empty item', () => {
    expect(continueList(at('- first', 7))).toEqual({ text: '- first\n- ', start: 10, end: 10 });
    expect(continueList(at('1. first', 8))?.text).toBe('1. first\n2. ');
    expect(continueList(at('  - nested', 10))?.text).toBe('  - nested\n  - ');
    expect(continueList(at('- first\n- ', 10))).toEqual({ text: '- first\n', start: 8, end: 8 });
    expect(continueList(at('plain text', 10))).toBeNull();
  });

  it('indents and outdents list lines only', () => {
    expect(indent(at('- a\n- b', 4, 7), false)?.text).toBe('- a\n  - b');
    expect(indent(at('- a\n  - b', 4, 9), true)?.text).toBe('- a\n- b');
    expect(indent(at('text', 0, 4), false)).toBeNull();
  });

  it('inserts blocks on their own lines, and links with the url selected', () => {
    expect(insertBlock(at('text', 4), '| a |').text).toBe('text\n\n| a |');
    expect(insertBlock(at('a\n\nb', 1), 'X').text).toBe('a\n\nX\n\nb');
    const l = link(at('see docs', 4, 8));
    expect(l.text).toBe('see [docs](https://)');
    expect(l.text.slice(l.start, l.end)).toBe('https://');
  });

  it('outlines headings outside code, and moves sections', () => {
    const md = '# R\n\n## A\nalpha\n\n## B\nbeta\n```\n## not a heading\n```\n\n## C\ngamma';
    expect(outline(md).map((h) => `${h.level} ${h.title}`)).toEqual(['1 R', '2 A', '2 B', '2 C']);
    const down = moveSection(md, 1, 1);
    expect(outline(down).map((h) => h.title)).toEqual(['R', 'B', 'A', 'C']);
    expect(down).toContain('## A\nalpha\n\n## C');
    const lastUp = moveSection(md, 3, -1);
    expect(outline(lastUp).map((h) => h.title)).toEqual(['R', 'A', 'C', 'B']);
    expect(lastUp.length).toBe(md.length);
    expect(moveSection(md, 1, -1)).toBe(md); // no sibling above
  });

  it('diffs two versions line by line', () => {
    expect(lineDiff('a\nb\nc', 'a\nB\nc\nd').map((x) => `${x.kind[0]}${x.text}`)).toEqual(['sa', 'aB', 'rb', 'sc', 'ad']);
  });
});

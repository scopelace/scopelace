import { describe, expect, it } from 'vitest';
import { surfaceKey } from '../src/adapters/declared.ts';
import { declaresEntities, elements, replaceBetween, stripTags } from '../src/adapters/xml-text.ts';
import { graphqlOperation } from '../src/index.ts';
import type { HarEntry } from '../src/index.ts';

const query = (text: string) => ({ request: { method: 'POST', url: 'http://127.0.0.1:4300/graphql', headers: [], postData: { mimeType: 'application/json', text: JSON.stringify({ query: text }) } } }) as unknown as HarEntry;
const quickly = (work: () => void) => {
  const start = performance.now();
  work();
  expect(performance.now() - start).toBeLessThan(2000);
};

describe('input made to stall a reader', () => {
  it('reads a GraphQL query padded with blanks at once', () => {
    quickly(() => expect(graphqlOperation(query(`${' '.repeat(50_000)}!`))).toBeNull());
    expect(graphqlOperation(query('  query  Orders ($id: ID!)  { order(id: $id) { total } }'))?.name).toBe('Orders');
    expect(graphqlOperation(query('{ me { id } }'))).not.toBeNull();
  });

  it('gets through tags and braces that are never closed', () => {
    quickly(() => expect(elements('<item>'.repeat(100_000), /<item>/g, '</item>')).toEqual([]));
    quickly(() => expect(declaresEntities('<!DOCTYPE'.repeat(100_000))).toBe(false));
    quickly(() => surfaceKey('get', '{{'.repeat(100_000)));
  });

  it('still finds elements and entity declarations', () => {
    expect(elements('<a><item>1</item> <item>2</item></a>', /<item>/g, '</item>')).toEqual(['<item>1</item>', '<item>2</item>']);
    expect(declaresEntities('<!DOCTYPE nmaprun>\n<nmaprun a="[">')).toBe(false);
    expect(declaresEntities('<!DOCTYPE x [ ]>')).toBe(true);
    expect(declaresEntities('<!entity x "y">')).toBe(true);
  });

  it('unwraps and strips markup without rereading it', () => {
    quickly(() => replaceBetween('<think>'.repeat(100_000), '<think>', '</think>', () => ''));
    expect(replaceBetween('a<think>x</think>b<think>open', '<think>', '</think>', () => '')).toBe('ab<think>open');
    expect(stripTags('<<b>script>alert')).not.toContain('<script');
  });
});

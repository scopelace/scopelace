import type { HarEntry } from '../har/schema.ts';
import { rawToHarEntry } from './raw-http.ts';
import { elements } from './xml-text.ts';

/**
 * Burp Suite "Save items" XML. Read with a narrow extractor instead of an XML
 * parser, and any file declaring a DOCTYPE or ENTITY is refused outright:
 * that removes XML external entity (XXE) attacks by construction.
 */

export class UnsafeXmlError extends Error {}

const field = (item: string, tag: string) => {
  const m = new RegExp(`<${tag}(\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(item);
  if (!m) return { attrs: '', value: '' };
  const raw = m[2]!.trim();
  const cdata = /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(raw);
  return { attrs: m[1] ?? '', value: cdata ? cdata[1]! : raw };
};
const body = (item: string, tag: string) => {
  const f = field(item, tag);
  if (!f.value) return null;
  return /base64="true"/.test(f.attrs) ? Buffer.from(f.value, 'base64') : Buffer.from(f.value, 'latin1');
};

export function looksLikeBurpXml(text: string): boolean {
  return /<items\b[^>]*burpVersion/i.test(text.slice(0, 2000));
}

export function parseBurpXml(text: string): HarEntry[] {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new UnsafeXmlError('XML with DOCTYPE or ENTITY declarations is refused');
  const items = elements(text, /<item>/g, '</item>');
  return items.map((item) => {
    const request = body(item, 'request');
    if (!request) throw new Error('A Burp item has no request');
    const protocol = field(item, 'protocol').value.toLowerCase();
    const time = Date.parse(field(item, 'time').value);
    // The note written on the item in Burp, carried into the report's proof.
    const comment = field(item, 'comment').value.trim().slice(0, 1000);
    const entry = rawToHarEntry({
      request,
      response: body(item, 'response'),
      isTls: protocol === 'https',
      host: field(item, 'host').value,
      port: Number(field(item, 'port').value) || (protocol === 'https' ? 443 : 80),
      startedAt: Number.isFinite(time) ? new Date(time) : new Date(0),
    });
    return comment ? { ...entry, comment } : entry;
  });
}

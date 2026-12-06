/*
 * Small linear scans for the XML readers. A lazy pattern such as
 * <item>[\s\S]*?</item> rereads the rest of the file for every tag that is
 * never closed, so a damaged or hostile export could stall an import.
 */

/** Every element from an opening match to the next closing tag, in order. `open` must be global. */
export function elements(xml: string, open: RegExp, close: string): string[] {
  const out: string[] = [];
  let end = 0;
  for (const m of xml.matchAll(open)) {
    if (m.index < end) continue;
    const at = xml.indexOf(close, m.index + m[0].length);
    if (at === -1) break;
    end = at + close.length;
    out.push(xml.slice(m.index, end));
  }
  return out;
}

/** An ENTITY declaration, or a DOCTYPE with an internal subset. */
export function declaresEntities(text: string): boolean {
  if (/<!ENTITY/i.test(text)) return true;
  let inDoctype = false;
  for (const [token] of text.matchAll(/<!DOCTYPE|\[|>/gi)) {
    if (token === '>') inDoctype = false;
    else if (token !== '[') inDoctype = true;
    else if (inDoctype) return true;
  }
  return false;
}

/** Replaces each part from `open` to the next `close` with what `with_` makes of its inside; an unclosed one stays. */
export function replaceBetween(text: string, open: string, close: string, with_: (inside: string) => string): string {
  let out = '';
  let from = 0;
  for (;;) {
    const at = text.indexOf(open, from);
    const end = at === -1 ? -1 : text.indexOf(close, at + open.length);
    if (end === -1) return out + text.slice(from);
    out += text.slice(from, at) + with_(text.slice(at + open.length, end));
    from = end + close.length;
  }
}

/** Removes markup tags until none is left, so removing one cannot join the pieces into another. */
export function stripTags(text: string): string {
  let out = text;
  for (;;) {
    const next = out.replace(/<[^<>]*>/g, '');
    if (next === out) return out;
    out = next;
  }
}

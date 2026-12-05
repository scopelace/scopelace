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

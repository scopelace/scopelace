import { createHash } from 'node:crypto';
import { firstJson, isObj, records, str } from './tool-helpers.ts';
import type { ToolLead, ToolResults } from './tools.ts';

/*
 * Out-of-band callbacks (OAST). Blind SSRF, XXE, injection and similar bugs
 * show only as the target reaching out to a server you control. You put a
 * tagged callback host into a request (from ScopeLace's payload builder),
 * your interactsh client records what calls it, and ScopeLace reads that log
 * (interactsh-client -json -o callbacks.json) and links each callback back
 * to the endpoint and parameter by its tag, or to the stored request that
 * carried the identifier. Nothing is sent from here.
 */

/** Short, stable tag for one endpoint and parameter: the same inputs always give the same tag. */
export function oastTag(programId: string, endpointId: string, param: string): string {
  const h = createHash('sha256').update(`${programId}\0${endpointId}\0${param}`).digest();
  // Lowercase letters and digits only: valid in a DNS label, and unlikely to look like a word.
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
  let out = 'sl';
  for (let i = 0; i < 6; i++) out += alphabet[h[i]! % 32];
  return out;
}

/** The forms a tagged callback is usually pasted as. */
export function oastPayloads(tag: string, domain: string): { label: string; value: string }[] {
  const host = `${tag}.${domain.replace(/^\.+|(?<!\/)\/+$/g, '').replace(/^https?:\/\//, '')}`;
  return [
    { label: 'Host name', value: host },
    { label: 'HTTP URL', value: `http://${host}/` },
    { label: 'HTTPS URL', value: `https://${host}/` },
    { label: 'Email address', value: `x@${host}` },
  ];
}

export const looksLikeInteractsh = (text: string) => {
  const o = firstJson(text);
  return Boolean(o && 'unique-id' in o && 'protocol' in o && ('full-id' in o || 'remote-address' in o));
};

/** interactsh-client JSON (one object per line, or a list): each callback becomes a lead to review. */
export function parseInteractsh(text: string): ToolResults {
  const leads: ToolLead[] = [];
  for (const r of records(text)) {
    if (!isObj(r)) continue;
    const protocol = (str(r['protocol'], 20) ?? 'unknown').toLowerCase();
    const fullId = str(r['full-id'], 300) ?? str(r['unique-id'], 100);
    if (!fullId) continue;
    const from = str(r['remote-address'], 100) ?? 'unknown address';
    const when = str(r['timestamp'], 60);
    const raw = str(r['raw-request'], 4000);
    // HTTP and SMTP callbacks show the target fetched or sent something; DNS alone can be a resolver lookup.
    const severity = protocol === 'dns' ? 'medium' : 'high';
    leads.push({
      tool: 'interactsh',
      kind: 'callback',
      ruleId: `oast-${protocol}`,
      title: `${protocol.toUpperCase()} callback to ${fullId.split('.')[0]} from ${from}`,
      severity,
      target: null,
      location: fullId,
      detail: `${protocol.toUpperCase()} interaction${when ? ` at ${when}` : ''} from ${from}${str(r['q-type'], 10) ? ` (DNS ${str(r['q-type'], 10)})` : ''}. Find which request carried this identifier, then confirm the server itself made the call (not a browser, a preview bot or a mail scanner).`,
      evidence: [`protocol: ${protocol}`, `from: ${from}`, ...(when ? [`at: ${when}`] : []), `id: ${fullId}`, ...(raw ? [`request: ${raw.split('\n').slice(0, 6).join(' | ').slice(0, 300)}`] : [])],
    });
  }
  return { tool: 'interactsh', entries: [], findings: [], leads };
}

/** The tag inside a callback identifier, if it carries one of ours (slxxxxxx as the first label). */
export function tagOf(fullId: string): string | null {
  const first = fullId.toLowerCase().split('.')[0] ?? '';
  return /^sl[a-z2-7]{6}$/.test(first) ? first : null;
}

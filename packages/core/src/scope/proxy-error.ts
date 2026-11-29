import type { HarEntry } from '../har/schema.ts';

/**
 * A proxy's own error page recorded as if the target had answered: a tool
 * sent through Caido, Burp, ZAP or mitmproxy got the proxy's "502 Bad
 * Gateway" page (target down, wrong scheme). Storing it would put the
 * proxy's page in the map as the application's answer, so it is left out
 * and counted. Returns the proxy's name, or null.
 */
const PROXIES: [RegExp, string][] = [
  [/^caido$/i, 'Caido'],
  [/^burp suite/i, 'Burp Suite'],
  [/^(owasp )?zap( error)?$|^zed attack proxy/i, 'ZAP'],
  [/^mitmproxy/i, 'mitmproxy'],
];

export function proxyErrorPage(e: Pick<HarEntry, 'response'> & { _tool?: { title?: string } }): string | null {
  const status = e.response.status;
  if (status !== 502 && status !== 503 && status !== 504) return null;
  const text = e.response.content.encoding === 'base64' ? '' : (e.response.content.text ?? '');
  const title = (/<title[^>]*>([^<]{1,80})<\/title>/i.exec(text.slice(0, 4000))?.[1] ?? e._tool?.title ?? '').trim();
  if (!title) return null;
  for (const [re, name] of PROXIES) if (re.test(title)) return name;
  return null;
}

import { BadRequestException } from '@nestjs/common';

/**
 * ntfy push delivery (https://ntfy.sh or a self-hosted server).
 *
 * This is the only place ScopeLace sends anything off the machine, so it is
 * deliberately narrow: opt-in, one URL the user typed, HTTPS (plain HTTP only
 * to loopback), no credentials in the URL, no redirects, a short timeout, and
 * a body that is already reduced to an event label and counts.
 */

const LOOPBACK = new Set(['127.0.0.1', '::1', '[::1]', 'localhost']);

export function validateNtfyUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new BadRequestException('The ntfy URL is not a valid URL');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK.has(url.hostname))) {
    throw new BadRequestException('The ntfy URL must use https (plain http is allowed only for a server on this machine)');
  }
  if (url.username || url.password) throw new BadRequestException('Put the access token in the token field, not in the URL');
  if (url.search || url.hash) throw new BadRequestException('The ntfy URL takes no query or fragment');
  const topic = url.pathname.replace(/^\/+|\/+$/g, '');
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(topic)) {
    throw new BadRequestException('The ntfy URL must be a server plus one topic, e.g. https://ntfy.sh/my-private-topic');
  }
  return `${url.origin}/${topic}`;
}

const PRIORITY: Record<string, string> = { info: '2', success: '3', warning: '4', error: '5' };
const TAGS: Record<string, string> = { info: 'information_source', success: 'white_check_mark', warning: 'warning', error: 'rotating_light' };

export async function sendNtfy(
  url: string,
  message: { text: string; level: string },
  token: string | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const res = await fetchImpl(url, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(5_000),
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      Title: 'ScopeLace',
      Priority: PRIORITY[message.level] ?? '3',
      Tags: TAGS[message.level] ?? 'bell',
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: message.text.slice(0, 300),
  });
  if (!res.ok) throw new Error(`ntfy answered ${res.status}`);
}

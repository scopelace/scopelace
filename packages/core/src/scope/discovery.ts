import { TELEMETRY_HOSTS } from './capture.ts';

/*
 * Discovery: before the scope is decided, the hosts your proxy sees are
 * listed by name with a count (their traffic is not stored), grouped by the
 * domain they belong to, with well-known third parties set apart.
 */

/** The registrable domain of a host, close enough for grouping: api.shop.co.uk → shop.co.uk. */
export function rootDomain(host: string): string {
  const h = host.toLowerCase().replace(/:\d+$/, '');
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h) || h === 'localhost' || !h.includes('.')) return h;
  const parts = h.split('.');
  const two = parts.slice(-2).join('.');
  return /^(co|com|org|net|gov|ac|edu)\.[a-z]{2}$/.test(two) && parts.length > 2 ? parts.slice(-3).join('.') : two;
}

/** Services almost every site talks to: rarely part of a program, listed last. */
const THIRD_PARTY = [
  ...TELEMETRY_HOSTS,
  'googleapis.com', 'gstatic.com', 'google.com', 'googleusercontent.com', 'googlesyndication.com', 'doubleclick.net', 'youtube.com', 'ytimg.com',
  'facebook.com', 'facebook.net', 'fbcdn.net', 'twitter.com', 'x.com', 'twimg.com', 'linkedin.com', 'licdn.com',
  'cloudflare.com', 'cloudflareinsights.com', 'jsdelivr.net', 'unpkg.com', 'cdnjs.cloudflare.com', 'jquery.com', 'bootstrapcdn.com', 'fontawesome.com', 'typekit.net',
  'gravatar.com', 'wp.com', 'stripe.com', 'stripe.network', 'paypal.com', 'recaptcha.net', 'hcaptcha.com', 'intercom.io', 'intercomcdn.com', 'zendesk.com',
  'mozilla.com', 'mozilla.org', 'firefox.com', 'apple.com', 'icloud.com', 'microsoft.com', 'msftconnecttest.com', 'live.com', 'office.com', 'windowsupdate.com',
  'digicert.com', 'letsencrypt.org', 'ocsp.pki.goog', 'pki.goog', 'amazontrust.com',
];

export function isThirdParty(host: string): boolean {
  const h = host.toLowerCase().replace(/:\d+$/, '');
  return THIRD_PARTY.some((t) => h === t || h.endsWith(`.${t}`));
}
